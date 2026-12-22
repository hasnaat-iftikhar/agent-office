import type { HookSignal, MetaSignal, Place, ProjectRef, RosterSignal, Signal, Todo } from './signals';

export type Status = 'needs-you' | 'failed' | 'working' | 'finished' | 'idle';
export type Activity = 'thinking' | 'tool' | 'searching';

export const MAIN = 'main';

export const TIMING = {
  showSessionAfter: 3_000,
  agentLeavesAfter: 5_000,
  sessionLeavesAfter: 10_000,
  dimAfter: 10 * 60_000,
  officeLeavesAfter: 30 * 60_000,
  silentSessionLeavesAfter: 30 * 60_000,
  /** The roster can lag behind a hook by this much before it is believed over it. */
  rosterLag: 2_000,
} as const;

export const CAPACITY = { building: 6, office: 6, room: 6 } as const;

/** One tool call, running or done. */
export interface Call {
  tool: string;
  target?: string;
  /** When it started. */
  at: number;
  failed?: boolean;
}

export type FileUse = 'read' | 'changed';

export interface Agent {
  id: string;
  type: string;
  description?: string;
  name?: string;
  parentId?: string;
  /** The Agent tool call that started it. Confirmed by the meta file or by PostToolUse. */
  spawnId?: string;
  spawnConfirmed: boolean;
  /** Its SubagentStart has arrived. */
  started?: boolean;
  status: Status;
  activity: Activity;
  tool?: string;
  runningTools: Map<string, Call>;
  todos: Todo[];
  /** The last few finished calls, oldest first. */
  steps: Call[];
  /** File names it has touched. */
  files: Map<string, FileUse>;
  /** When the status last changed. */
  since: number;
  /** When it last did anything. */
  activeAt: number;
  waitingFor?: string;
  waitingSince?: number;
  leftAt?: number;
}

export interface Spawn {
  toolUseId: string;
  parentId: string;
  type?: string;
  description?: string;
  name?: string;
}

/** Something that passed from one agent to another, to be acted out once. */
export interface Moment {
  id: number;
  at: number;
  sessionId: string;
  kind: 'task' | 'report' | 'file' | 'message';
  from: string;
  to: string;
  text?: string;
}

export interface Session {
  id: string;
  projectKey: string;
  place: Place;
  title?: string;
  startedAt: number;
  lastAt: number;
  shown: boolean;
  endedAt?: number;
  rosterMisses?: number;
  agents: Map<string, Agent>;
  spawns: Map<string, Spawn>;
  /** Which call started each agent that has left. A finished agent can be woken up again. */
  origins: Map<string, string>;
  /** Which agent last wrote each file. */
  writers: Map<string, string>;
}

export interface Project {
  ref: ProjectRef;
  pinned: boolean;
  hidden: boolean;
  customName?: string;
  /** When its last session left. */
  darkSince?: number;
}

export interface World {
  now: number;
  projects: Map<string, Project>;
  sessions: Map<string, Session>;
  /** Stable places on screen, per level. See seats.ts. */
  seats: Map<string, Map<string, number>>;
  /** Hides session titles, branches and task descriptions, for screen sharing. */
  privateNames: boolean;
  /** Oldest first. */
  moments: Moment[];
  momentCount: number;
}

export const createWorld = (now = 0): World => ({ now, projects: new Map(), sessions: new Map(), seats: new Map(), privateNames: false, moments: [], momentCount: 0 });

const MOMENTS_KEPT = 50;
const STEPS_KEPT = 6;
const FILES_KEPT = 40;

const fileName = (path: string) => path.split(/[\\/]/).at(-1)!;

function touch(agent: Agent, path: string, tool: string | undefined): void {
  const name = fileName(path);
  const use = tool === 'Read' ? (agent.files.get(name) ?? 'read') : 'changed';
  agent.files.delete(name);
  agent.files.set(name, use);
  if (agent.files.size > FILES_KEPT) agent.files.delete(agent.files.keys().next().value!);
}

function happened(world: World, moment: Omit<Moment, 'id'>): void {
  world.moments.push({ ...moment, id: ++world.momentCount });
  if (world.moments.length > MOMENTS_KEPT) world.moments.shift();
}

const SEARCH_TOOLS = new Set(['WebSearch', 'WebFetch']);
const QUESTION_TOOLS = new Map([
  ['AskUserQuestion', 'an answer'],
  ['ExitPlanMode', 'plan approval'],
]);
const WAITING_NOTIFICATIONS = new Map([
  ['permission_prompt', 'permission'],
  ['elicitation_dialog', 'a form'],
  ['elicitation_url_dialog', 'a form'],
  ['agent_needs_input', 'input'],
]);

export function apply(world: World, signal: Signal): void {
  world.now = Math.max(world.now, signal.at);
  const before = new Map(everyone(world).map((agent) => [agent, agent.status]));
  if (signal.kind === 'hook') applyHook(world, signal);
  else if (signal.kind === 'meta') applyMeta(world, signal);
  else applyRoster(world, signal);
  for (const agent of everyone(world)) if (before.get(agent) !== agent.status) agent.since = signal.at;
}

const everyone = (world: World): Agent[] => [...world.sessions.values()].flatMap((session) => [...session.agents.values()]);

function newAgent(id: string, type: string): Agent {
  return { id, type, spawnConfirmed: false, status: 'idle', activity: 'thinking', runningTools: new Map(), todos: [], steps: [], files: new Map(), since: 0, activeAt: 0 };
}

function ensureProject(world: World, ref: ProjectRef): Project {
  let project = world.projects.get(ref.key);
  if (!project) {
    project = { ref, pinned: false, hidden: false };
    world.projects.set(ref.key, project);
  }
  delete project.darkSince;
  return project;
}

function ensureSession(world: World, id: string, place: Place, startedAt: number): Session {
  let session = world.sessions.get(id);
  if (!session) {
    ensureProject(world, place.project);
    session = {
      id,
      projectKey: place.project.key,
      place,
      startedAt,
      lastAt: startedAt,
      shown: false,
      agents: new Map([[MAIN, newAgent(MAIN, MAIN)]]),
      spawns: new Map(),
      origins: new Map(),
      writers: new Map(),
    };
    world.sessions.set(id, session);
  }
  return session;
}

export const mainAgent = (session: Session): Agent => session.agents.get(MAIN)!;

function wait(agent: Agent, reason: string, at: number): void {
  if (agent.status !== 'needs-you') agent.waitingSince = at;
  agent.status = 'needs-you';
  agent.waitingFor = reason;
}

function work(agent: Agent): void {
  agent.status = 'working';
  delete agent.waitingFor;
  delete agent.waitingSince;
  delete agent.leftAt;
  const tool = [...agent.runningTools.values()].at(-1)?.tool;
  if (tool === undefined) {
    agent.activity = 'thinking';
    delete agent.tool;
  } else {
    agent.activity = SEARCH_TOOLS.has(tool) ? 'searching' : 'tool';
    agent.tool = tool;
  }
}

function rest(agent: Agent, status: 'finished' | 'failed' | 'idle'): void {
  agent.runningTools.clear();
  work(agent);
  agent.status = status;
}

function applyHook(world: World, s: HookSignal): void {
  if (s.event === 'SessionEnd' && !world.sessions.has(s.sessionId)) return;
  const session = ensureSession(world, s.sessionId, s.place, s.at);
  session.lastAt = s.at;
  if (s.title) session.title = s.title;

  if (s.event === 'SessionEnd') {
    session.endedAt = s.at;
    for (const agent of session.agents.values()) rest(agent, 'idle');
    return;
  }
  delete session.endedAt;

  const agent = s.agentId ? ensureAgent(session, s.agentId, s.agentType) : mainAgent(session);

  agent.activeAt = s.at;

  switch (s.event) {
    case 'UserPromptSubmit':
      agent.runningTools.clear();
      work(agent);
      break;

    case 'PreToolUse': {
      const tool = s.tool ?? 'tool';
      if (s.toolUseId) agent.runningTools.set(s.toolUseId, { tool, at: s.at, ...(s.target ? { target: s.target } : {}) });
      if (s.spawn && s.toolUseId) {
        session.spawns.set(s.toolUseId, { toolUseId: s.toolUseId, parentId: agent.id, ...s.spawn });
      }
      if (s.message) {
        const to = addressee(session, s.message.to);
        if (to && to !== agent.id) {
          happened(world, { at: s.at, sessionId: session.id, kind: 'message', from: agent.id, to, ...(s.message.summary ? { text: s.message.summary } : {}) });
        }
      }
      const question = QUESTION_TOOLS.get(tool);
      if (question) wait(agent, question, s.at);
      else if (agent.status !== 'needs-you') work(agent);
      break;
    }

    case 'PostToolUse':
    case 'PostToolUseFailure': {
      const call = s.toolUseId ? agent.runningTools.get(s.toolUseId) : undefined;
      if (s.toolUseId && call) {
        agent.runningTools.delete(s.toolUseId);
        agent.steps = [...agent.steps, s.event === 'PostToolUseFailure' ? { ...call, failed: true } : call].slice(-STEPS_KEPT);
      }
      if (s.file && s.event === 'PostToolUse') touch(agent, s.file, s.tool);
      if (s.spawnedAgentId && s.toolUseId) link(session, s.spawnedAgentId, s.toolUseId);
      if (s.file && s.event === 'PostToolUse') passFile(world, session, agent.id, s);
      if (s.todos) agent.todos = s.todos;
      if (s.plan) changePlan(agent, s.plan);
      if (s.task) changeTask(session, agent, s.task);
      // A parallel tool finishing must not lower a hand raised for another one.
      const stillWaiting = agent.status === 'needs-you' && agent.tool !== undefined && agent.tool !== s.tool;
      // Claude Code can report the last tool after the agent has stopped. That must not bring it back to work.
      const late = !call && (agent.leftAt !== undefined || agent.status === 'finished' || agent.status === 'failed');
      if (!stillWaiting && !late) work(agent);
      // Its last act. Counts as the end even if the SubagentStop never arrives.
      if (s.tool === 'SubagentHandback' && agent.id !== MAIN && agent.leftAt === undefined) {
        rest(agent, 'finished');
        agent.leftAt = s.at;
      }
      break;
    }

    case 'PermissionRequest':
      wait(agent, 'permission', s.at);
      if (s.tool) agent.tool = s.tool;
      break;

    case 'PermissionDenied':
      work(agent);
      break;

    case 'Notification': {
      const reason = s.notification ? WAITING_NOTIFICATIONS.get(s.notification) : undefined;
      if (reason && !someoneWaits(session)) wait(agent, reason, s.at);
      if (s.notification === 'elicitation_complete' || s.notification === 'elicitation_response') work(agent);
      break;
    }

    case 'Interrupt':
      for (const each of session.agents.values()) {
        rest(each, 'idle');
        if (each.id !== MAIN) each.leftAt = s.at;
      }
      break;

    case 'SubagentStart':
      // A start that arrives after the stop is a delayed one, not a new job.
      if (agent.leftAt !== undefined && !agent.started) {
        agent.started = true;
        break;
      }
      agent.started = true;
      work(agent);
      if (agent.parentId) {
        happened(world, { at: s.at, sessionId: session.id, kind: 'task', from: agent.parentId, to: agent.id, ...(agent.description ? { text: agent.description } : {}) });
      }
      break;

    case 'SubagentStop':
      if (agent.parentId) {
        happened(world, { at: s.at, sessionId: session.id, kind: 'report', from: agent.id, to: agent.parentId, ...(s.result ? { text: s.result } : {}) });
      }
      rest(agent, 'finished');
      agent.leftAt = s.at;
      break;

    case 'Stop':
      rest(agent, 'finished');
      break;

    case 'StopFailure':
      rest(agent, 'failed');
      break;
  }
}

function changePlan(agent: Agent, { items, advance, done, start }: NonNullable<HookSignal['plan']>): void {
  if (items) agent.todos = items;
  const current = agent.todos.find((todo) => todo.status === 'in_progress');
  if (advance && current) current.status = 'completed';
  for (const place of done) {
    const todo = agent.todos[place - 1];
    if (todo) todo.status = 'completed';
  }
  const next = agent.todos.find((todo) => todo.status === 'pending');
  if (advance && next) next.status = 'in_progress';
  const started = start === undefined ? undefined : agent.todos[start - 1];
  if (started) started.status = 'in_progress';
}

/** A team shares one task list, so a change can land on an item another agent created. */
function changeTask(session: Session, agent: Agent, { id, text, status }: NonNullable<HookSignal['task']>): void {
  const owner = [...session.agents.values()].find((each) => each.todos.some((todo) => todo.id === id)) ?? agent;
  const todo = owner.todos.find((each) => each.id === id);
  if (status === 'deleted') owner.todos = owner.todos.filter((each) => each !== todo);
  else if (todo) Object.assign(todo, text ? { text } : {}, status ? { status } : {});
  else if (text) owner.todos.push({ id, text, status: status ?? 'pending' });
}

/** Agents do not hand files to each other. Reading what another one wrote is the closest real thing. */
function passFile(world: World, session: Session, agentId: string, s: HookSignal): void {
  const path = s.file!;
  if (s.tool !== 'Read') {
    session.writers.set(path, agentId);
    return;
  }
  const writer = session.writers.get(path);
  if (!writer || writer === agentId) return;
  happened(world, { at: s.at, sessionId: session.id, kind: 'file', from: writer, to: agentId, text: fileName(path) });
}

function addressee(session: Session, to: string): string | undefined {
  if (to === MAIN || to === 'team-lead') return MAIN;
  return [...session.agents.values()].find((agent) => agent.id === to || agent.name === to)?.id;
}

function someoneWaits(session: Session): boolean {
  for (const agent of session.agents.values()) if (agent.status === 'needs-you') return true;
  return false;
}

function ensureAgent(session: Session, id: string, type = 'agent'): Agent {
  let agent = session.agents.get(id);
  if (!agent) {
    agent = newAgent(id, type);
    session.agents.set(id, agent);
    const origin = session.spawns.get(session.origins.get(id) ?? '');
    if (origin) attach(agent, origin);
    else guessParent(session, agent);
  }
  return agent;
}

/** SubagentStart does not name the parent, so take the oldest open spawn of the same type until told better. */
function guessParent(session: Session, agent: Agent): void {
  const taken = new Set(session.origins.values());
  for (const other of session.agents.values()) if (other !== agent && other.spawnId) taken.add(other.spawnId);
  const open = [...session.spawns.values()].filter((spawn) => !taken.has(spawn.toolUseId));
  const spawn = open.find((each) => each.type === agent.type) ?? open.find((each) => each.type === undefined);
  delete agent.spawnId;
  agent.parentId = MAIN;
  if (spawn) attach(agent, spawn);
}

function attach(agent: Agent, spawn: Spawn): void {
  agent.spawnId = spawn.toolUseId;
  agent.parentId = spawn.parentId;
  if (spawn.description) agent.description = spawn.description;
  if (spawn.name) agent.name = spawn.name;
}

function link(session: Session, agentId: string, toolUseId: string): void {
  const agent = session.agents.get(agentId);
  const spawn = session.spawns.get(toolUseId);
  if (!agent || agent.spawnConfirmed || !spawn || spawn.parentId === agentId) return;
  const displaced = [...session.agents.values()].find((other) => other !== agent && other.spawnId === toolUseId);
  attach(agent, spawn);
  agent.spawnConfirmed = true;
  if (displaced && !displaced.spawnConfirmed) guessParent(session, displaced);
}

function applyMeta(world: World, s: MetaSignal): void {
  const session = world.sessions.get(s.sessionId);
  if (!session) return;
  link(session, s.agentId, s.toolUseId);
  const agent = session.agents.get(s.agentId);
  if (agent && s.description) agent.description = s.description;
}

function applyRoster(world: World, s: RosterSignal): void {
  const listed = new Set<string>();
  for (const entry of s.sessions) {
    listed.add(entry.sessionId);
    const known = world.sessions.get(entry.sessionId);
    // A session can stay listed for a moment after its SessionEnd hook.
    if (known?.endedAt !== undefined) continue;
    const session = known ?? ensureSession(world, entry.sessionId, entry.place, Math.min(entry.startedAt, s.at));
    session.rosterMisses = 0;
    if (entry.name) session.title = entry.name;
    if (entry.place.branch) session.place = { ...session.place, branch: entry.place.branch };
    reconcile(session, entry.status, entry.waitingFor, s.at);
  }
  for (const session of world.sessions.values()) {
    if (listed.has(session.id) || session.rosterMisses === undefined || session.endedAt !== undefined) continue;
    session.rosterMisses += 1;
    if (session.rosterMisses >= 2) {
      session.endedAt = s.at;
      for (const agent of session.agents.values()) rest(agent, 'idle');
    }
  }
}

function reconcile(session: Session, status: string | undefined, waitingFor: string | undefined, at: number): void {
  const main = mainAgent(session);
  if (status === 'waiting') {
    if (!someoneWaits(session)) wait(main, waitingFor ?? 'input', at);
    return;
  }
  if (status === undefined) return;
  for (const agent of session.agents.values()) {
    if (agent.status === 'needs-you' && at - (agent.waitingSince ?? at) >= TIMING.rosterLag) work(agent);
  }
  const quiet = at - session.lastAt >= TIMING.rosterLag;
  if (status === 'busy' && main.status === 'idle' && quiet) work(main);
  if (status === 'idle' && main.status === 'working' && quiet) rest(main, 'finished');
}

/** Moves time forward. Everything that appears or leaves by the clock happens here. */
export function advance(world: World, now: number): void {
  world.now = Math.max(world.now, now);
  for (const session of world.sessions.values()) {
    if (!session.shown && session.endedAt === undefined) {
      session.shown = world.now - session.startedAt >= TIMING.showSessionAfter || someoneWaits(session);
    }
    sweepAgents(session, world.now);
    const gone =
      session.endedAt !== undefined
        ? !session.shown || world.now - session.endedAt >= TIMING.sessionLeavesAfter
        : session.rosterMisses === undefined && world.now - session.lastAt >= TIMING.silentSessionLeavesAfter;
    if (gone) world.sessions.delete(session.id);
  }

  const occupied = new Set([...world.sessions.values()].filter((s) => s.shown).map((s) => s.projectKey));
  const known = new Set([...world.sessions.values()].map((s) => s.projectKey));
  for (const [key, project] of world.projects) {
    if (occupied.has(key)) delete project.darkSince;
    else project.darkSince ??= world.now;
    const settings = project.pinned || project.hidden || project.customName !== undefined;
    const expired = project.darkSince !== undefined && world.now - project.darkSince >= TIMING.officeLeavesAfter;
    if (expired && !known.has(key) && !settings) world.projects.delete(key);
  }
}

function sweepAgents(session: Session, now: number): void {
  const parents = new Set([...session.agents.values()].map((agent) => agent.parentId));
  for (const agent of session.agents.values()) {
    if (agent.leftAt === undefined || now - agent.leftAt < TIMING.agentLeavesAfter || parents.has(agent.id)) continue;
    session.agents.delete(agent.id);
    if (agent.spawnId) session.origins.set(agent.id, agent.spawnId);
  }
}

/** Looking at a finished or failed session clears its flag. */
export function markSeen(world: World, sessionId: string): void {
  const session = world.sessions.get(sessionId);
  if (!session) return;
  const main = mainAgent(session);
  if (main.status === 'finished' || main.status === 'failed') main.status = 'idle';
}
