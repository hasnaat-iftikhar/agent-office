/**
 * What the desktop shell sends the core. Prompts, commands and tool output never cross this line.
 * Task names, to-do items, file paths and one-line summaries do, for the bubbles and the wall.
 */

export type TodoStatus = 'pending' | 'in_progress' | 'completed';

export interface Todo {
  /** Set for items of the task list. TodoWrite items have none. */
  id?: string;
  text: string;
  status: TodoStatus;
}

export interface ProjectRef {
  /** Path that identifies the project: the git common dir, or the launch folder. */
  key: string;
  name: string;
  /** Parent folder name, used to tell apart projects with the same name. */
  parent: string;
}

export interface Place {
  project: ProjectRef;
  /** Folder inside the project where the session started, if not its root. */
  sub?: string;
  branch?: string;
}

export type HookName =
  | 'UserPromptSubmit'
  | 'PreToolUse'
  | 'PostToolUse'
  | 'PostToolUseFailure'
  | 'PermissionRequest'
  | 'PermissionDenied'
  | 'Notification'
  | 'Interrupt'
  | 'SubagentStart'
  | 'SubagentStop'
  | 'Stop'
  | 'StopFailure'
  | 'SessionEnd';

export interface HookSignal {
  kind: 'hook';
  at: number;
  event: HookName;
  sessionId: string;
  place: Place;
  title?: string;
  agentId?: string;
  agentType?: string;
  tool?: string;
  toolUseId?: string;
  /** Set on PreToolUse of the Agent tool. */
  spawn?: { type?: string; description?: string; name?: string };
  /** Set on PostToolUse of the Agent tool. */
  spawnedAgentId?: string;
  notification?: string;
  /** Set on PostToolUse of Read, Write and Edit. */
  file?: string;
  /** Set on PreToolUse: a file name, or the call's short description. Never a command or a prompt. */
  target?: string;
  /** Set on PreToolUse of SendMessage. */
  message?: { to: string; summary?: string };
  /** Set on PostToolUse of TodoWrite: the whole list. */
  todos?: Todo[];
  /** Set on PostToolUse of the desktop app's plan tool: a new list, a step forward, or items done or started, counted from 1. */
  plan?: { items?: Todo[]; advance: boolean; done: number[]; start?: number };
  /** Set on PostToolUse of TaskCreate and TaskUpdate: one change to the task list. */
  task?: { id: string; text?: string; status?: TodoStatus | 'deleted' };
  /** Set on SubagentStop: the first line of the report. */
  result?: string;
}

/** Read from the subagent's .meta.json, which is undocumented and may be absent. */
export interface MetaSignal {
  kind: 'meta';
  at: number;
  sessionId: string;
  agentId: string;
  toolUseId: string;
  description?: string;
}

export interface RosterEntry {
  sessionId: string;
  place: Place;
  startedAt: number;
  name?: string;
  status?: 'busy' | 'waiting' | 'idle';
  waitingFor?: string;
}

/** One full answer of `claude agents --json`. */
export interface RosterSignal {
  kind: 'roster';
  at: number;
  sessions: RosterEntry[];
}

export type Signal = HookSignal | MetaSignal | RosterSignal;
