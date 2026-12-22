import { seat, type Seating } from './seats';
import type { Todo } from './signals';
import { CAPACITY, MAIN, TIMING, mainAgent, type Activity, type Agent, type Call, type FileUse, type Moment, type Session, type Status, type World } from './world';

const PRIORITY: readonly Status[] = ['needs-you', 'failed', 'working', 'finished', 'idle'];

export function highest(statuses: Iterable<Status>): Status {
  let best = PRIORITY.length - 1;
  for (const status of statuses) best = Math.min(best, PRIORITY.indexOf(status));
  return PRIORITY[best]!;
}

export interface OfficeView {
  key: string;
  label: string;
  /** Hue in degrees. */
  tint: number;
  status: Status;
  dark: boolean;
  pinned: boolean;
  sessions: SessionView[];
}

export interface SessionView {
  id: string;
  title: string;
  detail: string;
  status: Status;
  dim: boolean;
  /** The main agent first, then the ones most worth seeing. */
  agents: { type: string; status: Status; activity: Activity }[];
  /** The main agent's to-do list. */
  todos: Todo[];
  /** Tools the main agent is running right now. */
  calls: Call[];
  files: number;
  activeAt: number;
}

export interface DeskView {
  key: string;
  type: string;
  status: Status;
  activity: Activity;
  tool?: string;
  members: DeskMember[];
  /** Every member's to-do list, in one. The words are empty when names are private. */
  todos: Todo[];
}

export interface DeskMember {
  id: string;
  /** "Explore", or "Explore 2" when several share a desk. */
  label: string;
  description?: string;
  status: Status;
  activity: Activity;
  team: number;
  tool?: string;
  waitingFor?: string;
  since: number;
  activeAt: number;
  todos: Todo[];
  calls: Call[];
  steps: Call[];
  files: [name: string, use: FileUse][];
}

export interface WaitingView {
  projectKey: string;
  sessionId: string;
  agentId: string;
  /** Rooms to open, from the session room down to the one the agent sits in. */
  path: string[];
  project: string;
  session: string;
  agent: string;
  reason: string;
  since: number;
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

const visibleSessions = (world: World): Session[] =>
  [...world.sessions.values()].filter((s) => s.shown && !world.projects.get(s.projectKey)?.hidden);

const sessionStatus = (session: Session): Status => highest([...session.agents.values()].map((agent) => agent.status));

export function projectLabel(world: World, key: string): string {
  const project = world.projects.get(key);
  if (!project) return '';
  if (project.customName) return project.customName;
  const { name, parent } = project.ref;
  const twin = [...world.projects.values()].some((other) => other !== project && !other.customName && other.ref.name === name);
  return twin && parent ? `${name} (${parent})` : name;
}

const HUES = 12;

/** A color step per project, from its name, moved along when another project already has it. */
export function projectTint(world: World, key: string): number {
  const taken = new Set<number>();
  for (const [other, { ref }] of world.projects) {
    let step = 0;
    for (const char of ref.name) step = (step * 31 + char.codePointAt(0)!) % 9973;
    step %= HUES;
    while (taken.has(step) && taken.size < HUES) step = (step + 5) % HUES;
    if (other === key) return step * (360 / HUES);
    taken.add(step);
  }
  return 0;
}

export function sessionTitle(world: World, session: Session): string {
  if (session.title && !world.privateNames) return session.title;
  const time = new Date(session.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return session.place.branch && !world.privateNames ? `${session.place.branch}, ${time}` : `Started ${time}`;
}

const visibleTodos = (world: World, todos: Todo[]): Todo[] => (world.privateNames ? todos.map((todo) => ({ ...todo, text: '' })) : todos);

const visibleCalls = (world: World, calls: Iterable<Call>): Call[] => [...calls].map(({ target, ...call }) => (target && !world.privateNames ? { ...call, target } : call));

/** Helpers can run in the background after their parent's turn has ended. The parent is then waiting on them, not resting. */
function present(session: Session, agent: Agent): Agent {
  const resting = agent.status === 'idle' || agent.status === 'finished';
  const busy = resting && descendants(session, agent.id).some((each) => each.status === 'working' || each.status === 'needs-you');
  return busy ? { ...agent, status: 'working', activity: 'thinking', tool: 'Agent' } : agent;
}

function toMember(world: World, session: Session, agent: Agent, label: string): DeskMember {
  const team = descendants(session, agent.id);
  return {
    id: agent.id,
    label,
    status: highest([agent.status, ...team.map((each) => each.status)]),
    activity: agent.activity,
    team: team.length,
    ...(agent.description && !world.privateNames ? { description: agent.description } : {}),
    ...(agent.tool ? { tool: agent.tool } : {}),
    ...(agent.waitingFor ? { waitingFor: agent.waitingFor } : {}),
    since: agent.since,
    activeAt: agent.activeAt,
    todos: visibleTodos(world, agent.todos),
    calls: visibleCalls(world, agent.runningTools.values()),
    steps: visibleCalls(world, agent.steps),
    files: [...agent.files].reverse().map(([name, use], i) => [world.privateNames ? `File ${i + 1}` : name, use]),
  };
}

const toSessionView = (world: World, session: Session): SessionView => {
  const status = sessionStatus(session);
  return {
    id: session.id,
    title: sessionTitle(world, session),
    detail: world.privateNames ? '' : [session.place.sub, session.place.branch].filter(Boolean).join(' · '),
    status,
    dim: session.endedAt !== undefined || (status === 'idle' && world.now - session.lastAt >= TIMING.dimAfter),
    agents: [...session.agents.values()]
      .map((agent) => present(session, agent))
      .sort((a, b) => Number(b.id === MAIN) - Number(a.id === MAIN) || PRIORITY.indexOf(a.status) - PRIORITY.indexOf(b.status))
      .map(({ type, status: each, activity }) => ({ type, status: each, activity })),
    todos: visibleTodos(world, mainAgent(session).todos),
    calls: visibleCalls(world, mainAgent(session).runningTools.values()),
    files: mainAgent(session).files.size,
    activeAt: mainAgent(session).activeAt,
  };
};

export function building(world: World): Seating<OfficeView> {
  const sessions = groupBy(visibleSessions(world), (session) => session.projectKey);
  const offices: OfficeView[] = [];
  for (const [key, project] of world.projects) {
    if (project.hidden) continue;
    const mine = sessions.get(key) ?? [];
    // A project whose only session is still too young to show has no office yet.
    if (mine.length === 0 && !project.pinned && [...world.sessions.values()].some((s) => s.projectKey === key)) continue;
    offices.push({
      key,
      label: projectLabel(world, key),
      tint: projectTint(world, key),
      status: highest(mine.map(sessionStatus)),
      dark: mine.length === 0,
      pinned: project.pinned,
      sessions: mine.map((session) => toSessionView(world, session)),
    });
  }
  return seat(world, 'building', offices, CAPACITY.building, (o) => o.key, (o) => o.dark && !o.pinned);
}

export function office(world: World, key: string): Seating<SessionView> {
  const views = visibleSessions(world)
    .filter((session) => session.projectKey === key)
    .map((session) => toSessionView(world, session));
  return seat(world, `office:${key}`, views, CAPACITY.office, (s) => s.id, (s) => s.dim);
}

function descendants(session: Session, agentId: string): Agent[] {
  const found: Agent[] = [];
  const queue = [agentId];
  while (queue.length > 0) {
    const parent = queue.shift();
    for (const agent of session.agents.values()) {
      if (agent.parentId === parent && agent.id !== parent && !found.includes(agent)) {
        found.push(agent);
        queue.push(agent.id);
      }
    }
  }
  return found;
}

/** The room of one agent: the desks of the agents it started. The session room also seats the main agent. */
export function room(world: World, sessionId: string, ownerId: string = MAIN): Seating<DeskView> {
  const session = world.sessions.get(sessionId);
  if (!session) return { seated: [], overflow: [] };
  const children = [...session.agents.values()].filter((agent) => agent.parentId === ownerId);
  const byType = groupBy(children, (agent) => agent.type);
  const desks: DeskView[] = [...byType].map(([type, agents]) => toDesk(world, session, type, agents));
  if (ownerId === MAIN) {
    const main = present(session, mainAgent(session));
    desks.unshift({
      key: MAIN,
      type: 'Main agent',
      status: main.status,
      activity: main.activity,
      ...(main.tool ? { tool: main.tool } : {}),
      members: [{ ...toMember(world, session, main, 'Main agent'), status: main.status, team: 0 }],
      todos: visibleTodos(world, main.todos),
    });
  }
  return seat(world, `room:${sessionId}:${ownerId}`, desks, CAPACITY.room, (desk) => desk.key);
}

function toDesk(world: World, session: Session, type: string, seated: Agent[]): DeskView {
  const agents = seated.map((agent) => present(session, agent));
  const members = agents.map((agent, i) => toMember(world, session, agent, agents.length > 1 ? `${type} ${i + 1}` : type));
  const lead = agents.find((agent) => agent.status === 'needs-you') ?? agents.find((agent) => agent.status === 'working') ?? agents[0]!;
  return {
    key: type,
    type,
    status: highest(members.map((member) => member.status)),
    activity: lead.activity,
    ...(lead.tool ? { tool: lead.tool } : {}),
    members,
    todos: visibleTodos(world, agents.flatMap((agent) => agent.todos)),
  };
}

export type StripView = Record<Status, number>;

export function strip(world: World): StripView {
  const counts: StripView = { 'needs-you': 0, failed: 0, working: 0, finished: 0, idle: 0 };
  for (const session of visibleSessions(world)) if (session.endedAt === undefined) counts[sessionStatus(session)] += 1;
  return counts;
}

/** Everyone who needs the user, longest wait first. */
export function waiting(world: World): WaitingView[] {
  const found: WaitingView[] = [];
  for (const session of visibleSessions(world)) {
    for (const agent of session.agents.values()) {
      if (agent.status !== 'needs-you') continue;
      found.push({
        projectKey: session.projectKey,
        sessionId: session.id,
        agentId: agent.id,
        path: roomPath(session, agent),
        project: projectLabel(world, session.projectKey),
        session: sessionTitle(world, session),
        agent: agent.id === MAIN ? 'Main agent' : agent.type,
        reason: agent.waitingFor ?? 'input',
        since: agent.waitingSince ?? world.now,
      });
    }
  }
  return found.sort((a, b) => a.since - b.since);
}

function roomPath(session: Session, agent: Agent): string[] {
  const path: string[] = [];
  let owner = agent.parentId;
  while (owner && owner !== MAIN && !path.includes(owner)) {
    path.unshift(owner);
    owner = session.agents.get(owner)?.parentId;
  }
  return [MAIN, ...path];
}

/** What happened in a session after moment `after`, oldest first. Words are dropped when names are private. */
export function moments(world: World, sessionId: string, after = 0): Moment[] {
  return world.moments
    .filter((moment) => moment.sessionId === sessionId && moment.id > after)
    .map(({ text, ...moment }) => (text && !world.privateNames ? { ...moment, text } : moment));
}
