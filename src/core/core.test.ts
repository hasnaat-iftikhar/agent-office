import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { crowd, demo } from '../sim/scenarios';
import { place, Simulation } from '../sim/simulate';
import type { HookName, HookSignal, Signal } from './signals';
import { building, moments, office, room, strip, waiting } from './view';
import { advance, apply, createWorld, MAIN, markSeen, type World } from './world';

const hook = (at: number, event: HookName, extra: Partial<HookSignal> = {}): HookSignal => ({
  kind: 'hook', at, event, sessionId: 's1', place: place('app'), ...extra,
});

/** Replays signals with a 250 ms clock, like the widget does. */
function replay(signals: Signal[], until = Infinity, onTick?: (world: World) => void): World {
  const world = createWorld();
  const end = Math.min(until, signals.at(-1)?.at ?? 0);
  let i = 0;
  for (let now = 0; now <= end + 250; now += 250) {
    while (i < signals.length && signals[i]!.at <= Math.min(now, until)) apply(world, signals[i++]!);
    advance(world, now);
    onTick?.(world);
  }
  return world;
}

const running = (...extra: Signal[]) => replay([hook(0, 'UserPromptSubmit'), hook(4_000, 'PreToolUse', { tool: 'Read', toolUseId: 't0' }), hook(4_100, 'PostToolUse', { tool: 'Read', toolUseId: 't0' }), ...extra]);

describe('finding parents', () => {
  test.each([1, 2, 3, 4, 5])('every agent sits in its real parent\'s room (seed %i)', (seed) => {
    const sim = crowd({ seed });
    const born = new Map(sim.signals.flatMap((s) => (s.kind === 'meta' ? [[s.agentId, s.at] as const] : [])));
    let checked = 0;
    replay(sim.sorted(), Infinity, (world) => {
      for (const session of world.sessions.values()) {
        for (const agent of session.agents.values()) {
          if (agent.id === MAIN || world.now < born.get(agent.id)!) continue;
          expect(agent.parentId).toBe(sim.truth.parents.get(agent.id));
          checked += 1;
        }
      }
    });
    expect(sim.truth.parents.size).toBeGreaterThan(60);
    expect(checked).toBeGreaterThan(1_000);
  });

  test('without meta files, a confirmed parent is always right', () => {
    const sim = crowd({ seed: 3, meta: false });
    let right = 0;
    let total = 0;
    replay(sim.sorted(), Infinity, (world) => {
      for (const session of world.sessions.values()) {
        for (const agent of session.agents.values()) {
          if (agent.id === MAIN) continue;
          const correct = agent.parentId === sim.truth.parents.get(agent.id);
          if (agent.spawnConfirmed) expect(correct).toBe(true);
          total += 1;
          right += Number(correct);
        }
      }
    });
    expect(right / total).toBeGreaterThan(0.8);
  });

  test('a wrong guess is swapped back when the truth arrives', () => {
    const spawn = (at: number, id: string, agentId?: string) =>
      hook(at, 'PreToolUse', { tool: 'Agent', toolUseId: id, spawn: { type: 'worker' }, ...(agentId ? { agentId, agentType: 'boss' } : {}) });
    const world = createWorld();
    for (const s of [hook(0, 'UserPromptSubmit'), spawn(1, 'c1'), spawn(2, 'c2', 'boss-1'), hook(3, 'SubagentStart', { agentId: 'b', agentType: 'worker' }), hook(4, 'SubagentStart', { agentId: 'a', agentType: 'worker' })]) apply(world, s);
    const agents = world.sessions.get('s1')!.agents;
    expect([agents.get('a')!.parentId, agents.get('b')!.parentId]).toEqual(['boss-1', MAIN]);
    apply(world, { kind: 'meta', at: 5, sessionId: 's1', agentId: 'a', toolUseId: 'c1' });
    expect([agents.get('a')!.parentId, agents.get('b')!.parentId]).toEqual([MAIN, 'boss-1']);
  });
});

describe('agents that need you', () => {
  const ask = hook(5_000, 'PermissionRequest', { agentId: 'a', agentType: 'worker', tool: 'Bash' });

  test('the demo leads from the strip to the exact agent', () => {
    const world = replay(demo().sorted(), 25_000);
    expect(strip(world)['needs-you']).toBe(1);
    const [first] = waiting(world);
    expect(first).toMatchObject({ project: 'shop-app', session: 'Fix login bug', agent: 'tester', reason: 'permission' });
    expect(first!.path).toEqual([MAIN, 'demo-reviewer-0']);
    const desk = room(world, first!.sessionId, first!.path.at(-1)).seated.find((d) => d?.type === 'tester');
    expect(desk?.status).toBe('needs-you');
    expect(room(world, first!.sessionId).seated.find((d) => d?.type === 'reviewer')?.status).toBe('needs-you');
    expect(building(world).seated.find((o) => o?.label === 'shop-app')?.status).toBe('needs-you');
  });

  test('a new session is hidden for 3 seconds unless it needs you', () => {
    expect(strip(replay([hook(0, 'UserPromptSubmit'), hook(1_000, 'PreToolUse', { tool: 'Bash', toolUseId: 't' })])).working).toBe(0);
    expect(strip(replay([hook(0, 'UserPromptSubmit'), hook(1_000, 'PermissionRequest', { tool: 'Bash' })]))['needs-you']).toBe(1);
  });

  test('the hand goes down when the tool runs, not when a parallel one ends', () => {
    const reading = hook(4_500, 'PreToolUse', { agentId: 'a', agentType: 'worker', tool: 'Read', toolUseId: 'r' });
    const bash = hook(4_900, 'PreToolUse', { agentId: 'a', agentType: 'worker', tool: 'Bash', toolUseId: 'b' });
    const read = hook(6_000, 'PostToolUse', { agentId: 'a', agentType: 'worker', tool: 'Read', toolUseId: 'r' });
    expect(waiting(running(reading, bash, ask, read))).toHaveLength(1);
    expect(waiting(running(reading, bash, ask, read, hook(7_000, 'PostToolUse', { agentId: 'a', agentType: 'worker', tool: 'Bash', toolUseId: 'b' })))).toHaveLength(0);
    expect(waiting(running(bash, ask, hook(7_000, 'PermissionDenied', { agentId: 'a', agentType: 'worker', tool: 'Bash' })))).toHaveLength(0);
  });

  test('the session list lowers a hand once the session is busy again', () => {
    const entry = { sessionId: 's1', place: place('app'), startedAt: 0, status: 'busy' as const };
    expect(waiting(running(ask, { kind: 'roster', at: 5_500, sessions: [entry] }))).toHaveLength(1);
    expect(waiting(running(ask, { kind: 'roster', at: 8_000, sessions: [entry] }))).toHaveLength(0);
  });

  test('the session list raises one that hooks missed', () => {
    const world = replay([{ kind: 'roster', at: 5_000, sessions: [{ sessionId: 'old', place: place('app'), startedAt: 0, name: 'Old one', status: 'waiting', waitingFor: 'input needed' }] }]);
    expect(waiting(world)[0]).toMatchObject({ session: 'Old one', agent: 'Main agent', reason: 'input needed' });
  });
});

describe('appearing and leaving', () => {
  test('a finished session keeps its flag until it is seen', () => {
    const world = running(hook(5_000, 'Stop'));
    expect(strip(world).finished).toBe(1);
    markSeen(world, 's1');
    expect(strip(world).idle).toBe(1);
  });

  test('agents leave 5 seconds after finishing, but not before their own team', () => {
    const world = running(
      hook(5_000, 'PreToolUse', { tool: 'Agent', toolUseId: 'c1', spawn: { type: 'boss' } }),
      hook(5_010, 'SubagentStart', { agentId: 'boss', agentType: 'boss' }),
      hook(5_100, 'PreToolUse', { agentId: 'boss', agentType: 'boss', tool: 'Agent', toolUseId: 'c2', spawn: { type: 'worker' } }),
      hook(5_110, 'SubagentStart', { agentId: 'w', agentType: 'worker' }),
      hook(6_000, 'SubagentStop', { agentId: 'boss', agentType: 'boss' }),
    );
    advance(world, 20_000);
    expect(world.sessions.get('s1')!.agents.has('boss')).toBe(true);
    apply(world, hook(21_000, 'SubagentStop', { agentId: 'w', agentType: 'worker' }));
    advance(world, 26_000);
    advance(world, 26_250);
    expect([...world.sessions.get('s1')!.agents.keys()]).toEqual([MAIN]);
  });

  test('an agent woken up after it left returns to the same room', () => {
    const boss = { agentId: 'boss', agentType: 'boss' };
    const worker = { agentId: 'w', agentType: 'worker' };
    const world = running(
      hook(5_000, 'PreToolUse', { tool: 'Agent', toolUseId: 'c1', spawn: { type: 'boss' } }),
      hook(5_010, 'SubagentStart', boss),
      hook(5_100, 'PreToolUse', { ...boss, tool: 'Agent', toolUseId: 'c2', spawn: { type: 'worker' } }),
      hook(5_110, 'SubagentStart', worker),
      hook(6_000, 'SubagentStop', worker),
      hook(12_000, 'PreToolUse', { ...boss, tool: 'Read', toolUseId: 'r' }),
    );
    expect(world.sessions.get('s1')!.agents.has('w')).toBe(false);
    apply(world, hook(13_000, 'SubagentStart', worker));
    expect(world.sessions.get('s1')!.agents.get('w')!.parentId).toBe('boss');
  });

  test('a session that ends leaves in 10 seconds and its office in 30 minutes', () => {
    const world = running(hook(5_000, 'SessionEnd'));
    advance(world, 15_000);
    expect(building(world).seated[0]).toMatchObject({ label: 'app', dark: true });
    advance(world, 15_000 + 30 * 60_000);
    expect(building(world).seated[0]).toBeUndefined();
  });

  test('a crashed session is removed after two missing lists', () => {
    const list = (at: number, ids: string[]): Signal => ({ kind: 'roster', at, sessions: ids.map((sessionId) => ({ sessionId, place: place('app'), startedAt: 0 })) });
    const world = running(list(10_000, ['s1']), list(20_000, []));
    expect(world.sessions.has('s1')).toBe(true);
    apply(world, list(30_000, []));
    advance(world, 40_000);
    expect(world.sessions.has('s1')).toBe(false);
  });
});

describe('staying tidy', () => {
  test('worktrees and subfolders share an office, and twins are told apart', () => {
    const sim = new Simulation();
    sim.session(place('mono', { branch: 'main' })).turn(0, { steps: [['Bash', 9_000]] });
    sim.session(place('mono', { branch: 'feat' })).turn(0, { steps: [['Bash', 9_000]] });
    sim.session(place('mono', { sub: 'packages/ui' })).turn(0, { steps: [['Bash', 9_000]] });
    sim.session(place('app', { parent: 'client-a' })).turn(0, { steps: [['Bash', 9_000]] });
    sim.session(place('app', { parent: 'client-b' })).turn(0, { steps: [['Bash', 9_000]] });
    const world = replay(sim.sorted(), 5_000);
    const offices = building(world).seated.filter((o) => o !== undefined);
    expect(offices.map((o) => o.label).sort()).toEqual(['app (client-a)', 'app (client-b)', 'mono']);
    expect(office(world, '/code/mono/.git').seated.filter(Boolean)).toHaveLength(3);
  });

  test('10 projects, 30 sessions and 100 agents fit, and lit offices never move', () => {
    const last = new Map<string, number>();
    replay(crowd({ seed: 9 }).sorted(), Infinity, (world) => {
      const { seated, overflow } = building(world);
      expect(seated).toHaveLength(6);
      seated.forEach((o, i) => {
        if (!o) return;
        if (last.has(o.key)) expect(i).toBe(last.get(o.key));
        last.set(o.key, i);
      });
      const shown = new Set([...world.sessions.values()].filter((s) => s.shown).map((s) => s.projectKey));
      expect(seated.filter((o) => o && !o.dark).length + overflow.filter((o) => !o.dark).length).toBe(shown.size);
      for (const session of world.sessions.values()) expect(room(world, session.id).seated.length).toBe(6);
    });
    expect(last.size).toBeGreaterThanOrEqual(6);
  });

  test('a busy project takes the place of one with its lights off', () => {
    const world = createWorld();
    for (let i = 0; i < 7; i += 1) {
      const where = { sessionId: `s${i}`, place: place(`p${i}`) };
      apply(world, hook(i, 'UserPromptSubmit', where));
      advance(world, 4_000 * (i + 1));
      building(world);
      if (i === 2) {
        apply(world, hook(world.now, 'SessionEnd', where));
        advance(world, world.now + 10_000);
      }
    }
    const labels = building(world).seated.map((o) => o?.label);
    expect(labels).toEqual(['p0', 'p1', 'p6', 'p3', 'p4', 'p5']);
  });
});

describe('recorded from Claude Code 2.1.355', () => {
  const recorded = readFileSync(new URL('./fixtures/claude-code-2.1.355.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Signal);

  test('a worktree and a subfolder join the main checkout', () => {
    const world = replay(recorded, 5_000);
    expect(building(world).seated.filter(Boolean).map((o) => [o!.label, o!.sessions.length])).toEqual([['docs', 1], ['shop-app', 2]]);
    const nested = [...world.sessions.values()].flatMap((s) => [...s.agents.values()].filter((a) => a.parentId && a.parentId !== MAIN).map((a) => [a.type, s.agents.get(a.parentId!)?.type]));
    expect(nested).toEqual([['worker', 'boss'], ['worker', 'boss']]);
  });

  test('a background agent asks for permission after its parent finished', () => {
    const asked = recorded.find((s) => s.kind === 'hook' && s.event === 'PermissionRequest')!;
    expect(waiting(replay(recorded, asked.at + 5_000))[0]).toMatchObject({ project: 'shop-app', agent: 'worker', reason: 'permission' });
    expect(waiting(replay(recorded))).toEqual([]);
  });
});

describe('moments between agents', () => {
  const boss = { agentId: 'boss', agentType: 'boss' };
  const worker = { agentId: 'w', agentType: 'worker' };
  const team = () =>
    running(
      hook(5_000, 'PreToolUse', { tool: 'Agent', toolUseId: 'c1', spawn: { type: 'boss', description: 'Fix login', name: 'lead' } }),
      hook(5_010, 'SubagentStart', boss),
      hook(5_100, 'PreToolUse', { ...boss, tool: 'Agent', toolUseId: 'c2', spawn: { type: 'worker', description: 'Find the bug' } }),
      hook(5_110, 'SubagentStart', worker),
      hook(5_200, 'PostToolUse', { ...worker, tool: 'Write', toolUseId: 'w1', file: '/code/app/notes.md' }),
      hook(5_300, 'PostToolUse', { ...worker, tool: 'Read', toolUseId: 'r0', file: '/code/app/notes.md' }),
      hook(5_400, 'PostToolUse', { ...boss, tool: 'Read', toolUseId: 'r1', file: '/code/app/notes.md' }),
      hook(5_500, 'PreToolUse', { ...worker, tool: 'SendMessage', toolUseId: 'm1', message: { to: 'lead', summary: 'Found it' } }),
      hook(6_000, 'SubagentStop', { ...worker, result: 'The token expires early' }),
    );

  test('tasks, files, messages and reports go between the right agents', () => {
    expect(moments(team(), 's1').map((m) => [m.kind, m.from, m.to, m.text])).toEqual([
      ['task', MAIN, 'boss', 'Fix login'],
      ['task', 'boss', 'w', 'Find the bug'],
      ['file', 'w', 'boss', 'notes.md'],
      ['message', 'w', 'boss', 'Found it'],
      ['report', 'w', 'boss', 'The token expires early'],
    ]);
  });

  test('private names keep the handovers and drop the words', () => {
    const world = team();
    world.privateNames = true;
    expect(moments(world, 's1', 3).map((m) => [m.kind, m.text])).toEqual([['message', undefined], ['report', undefined]]);
  });
});
