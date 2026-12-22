import type { HookName, HookSignal, Place, RosterEntry, Signal } from '../core/signals';
import { MAIN } from '../core/world';

/** Small seeded generator, so every run of a scenario is identical. */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Task {
  type: string;
  description?: string;
  /** Tools it runs one after another, as [name, milliseconds]. */
  steps?: [tool: string, ms: number, target?: string][];
  /** Agents it starts together after its steps. */
  team?: Task[];
  background?: boolean;
  /** The one-line report it hands back when it stops. */
  result?: string;
}

export interface Truth {
  /** Agent id to the id of the agent that really started it. */
  parents: Map<string, string>;
}

export interface Options {
  seed?: number;
  /** Whether the undocumented meta files can be read. */
  meta?: boolean;
}

/** Writes the signals Claude Code would produce, and remembers what really happened. */
export class Simulation {
  readonly signals: Signal[] = [];
  readonly truth: Truth = { parents: new Map() };
  private readonly next: () => number;
  private readonly meta: boolean;
  private ids = 0;

  constructor({ seed = 1, meta = true }: Options = {}) {
    this.next = random(seed);
    this.meta = meta;
  }

  between(low: number, high: number): number {
    return Math.round(low + this.next() * (high - low));
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)]!;
  }

  id(prefix: string): string {
    this.ids += 1;
    return `${prefix}-${this.ids}`;
  }

  session(place: Place, title?: string, id = this.id('session')): SimSession {
    return new SimSession(this, id, place, title);
  }

  /** Runs one agent's task and returns when it ends. */
  run(session: SimSession, agentId: string, task: Task, start: number): number {
    const who = agentId === MAIN ? {} : { agentId, agentType: task.type };
    let at = start;
    for (const [tool, ms, target] of task.steps ?? []) {
      at += this.between(200, 900);
      const toolUseId = this.id('tool');
      session.hook(at, 'PreToolUse', { ...who, tool, toolUseId, ...(target ? { target } : {}) });
      at += ms;
      const file = target && (tool === 'Read' || tool === 'Edit' || tool === 'Write') ? { file: target } : {};
      session.hook(at, 'PostToolUse', { ...who, tool, toolUseId, ...file });
    }
    if (!task.team?.length) return at + this.between(200, 900);

    at += this.between(200, 900);
    const calls = task.team.map((child) => ({ child, toolUseId: this.id('tool'), childId: this.id('agent') }));
    for (const { child, toolUseId } of calls) {
      const spawn = { type: child.type, ...(child.description ? { description: child.description } : {}) };
      session.hook(at++, 'PreToolUse', { ...who, tool: 'Agent', toolUseId, spawn });
    }
    // Real sessions do not start parallel agents in the order they were requested.
    const ends = calls.map(({ child, toolUseId, childId }) => {
      const born = at + this.between(3, 40);
      this.truth.parents.set(childId, agentId);
      session.hook(born, 'SubagentStart', { agentId: childId, agentType: child.type });
      if (this.meta) {
        this.signals.push({ kind: 'meta', at: born + this.between(10, 45), sessionId: session.id, agentId: childId, toolUseId });
      }
      const end = this.run(session, childId, child, born + 50);
      session.hook(end, 'SubagentStop', { agentId: childId, agentType: child.type, ...(child.result ? { result: child.result } : {}) });
      const reported = child.background ? born + 2 : end + this.between(4, 25);
      session.hook(reported, 'PostToolUse', { ...who, tool: 'Agent', toolUseId, spawnedAgentId: childId });
      return child.background ? reported : end + 30;
    });
    return Math.max(...ends) + this.between(200, 900);
  }

  sorted(): Signal[] {
    return this.signals
      .map((signal, order) => ({ signal, order }))
      .sort((a, b) => a.signal.at - b.signal.at || a.order - b.order)
      .map(({ signal }) => signal);
  }

  roster(at: number, sessions: RosterEntry[]): void {
    this.signals.push({ kind: 'roster', at, sessions });
  }
}

export class SimSession {
  constructor(
    private readonly sim: Simulation,
    readonly id: string,
    readonly place: Place,
    readonly title?: string,
  ) {}

  hook(at: number, event: HookName, extra: Partial<HookSignal> = {}): void {
    this.sim.signals.push({
      kind: 'hook',
      at,
      event,
      sessionId: this.id,
      place: this.place,
      ...(this.title ? { title: this.title } : {}),
      ...extra,
    });
  }

  /** One full turn of the main agent. Returns when it stops. */
  turn(at: number, task: Omit<Task, 'type'>): number {
    this.hook(at, 'UserPromptSubmit');
    const end = this.sim.run(this, MAIN, { type: MAIN, ...task }, at);
    this.hook(end, 'Stop');
    return end;
  }
}

export const place = (name: string, extra: { parent?: string; sub?: string; branch?: string } = {}): Place => ({
  project: { key: `/${extra.parent ?? 'code'}/${name}/.git`, name, parent: extra.parent ?? 'code' },
  ...(extra.sub ? { sub: extra.sub } : {}),
  ...(extra.branch ? { branch: extra.branch } : {}),
});
