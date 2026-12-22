import type { Call } from '../core/world';
import type { Todo } from '../core/signals';
import type { DeskMember, DeskView } from '../core/view';
import { el } from './dom';

/** Tools from connected servers are called mcp__server__tool_name. Only the last part means something here. */
export const toolLabel = (tool: string): string => tool.replace(/^mcp__.*?__/, '').replaceAll('_', ' ');

export type Tab = 'todo' | 'work' | 'files' | 'status';

export const TABS: Record<Tab, string> = { todo: 'To-do', work: 'Work', files: 'Files', status: 'Status' };

export interface CardInput {
  tab: Tab;
  desk: DeskView;
  /** They left while the card was open. This is what was last seen. */
  gone: boolean;
  now: number;
  privateNames: boolean;
  conversation: string;
  history: string[];
  openTeam: (memberId: string) => void;
  openMember: ((memberId: string) => void) | undefined;
  close: () => void;
}

const TODO_GROUPS: [Todo['status'], string][] = [['in_progress', 'In progress'], ['pending', 'Next'], ['completed', 'Done']];
const STATE: Record<DeskMember['status'], string> = { 'needs-you': 'Needs you', failed: 'Failed', working: 'Working', finished: 'Finished', idle: 'Idle' };

export function ago(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  return seconds < 3600 ? `${Math.floor(seconds / 60)} min` : `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
}

const note = (words: string) => el('p', { class: 'tip' }, words);
const heading = (words: string) => el('h3', {}, words);
const fact = (label: string, value: string | undefined) => (value ? [el('div', { class: 'fact' }, el('small', {}, label), el('span', {}, value))] : []);

/** Whose it is, only when several share the desk. */
function perMember(input: CardInput, body: (member: DeskMember) => Node[]): Node[] {
  return input.desk.members.flatMap((member) => {
    const nodes = body(member);
    if (nodes.length === 0 || input.desk.members.length === 1) return nodes;
    const open = input.openMember;
    return [el('button', { class: 'who', onClick: () => open?.(member.id) }, member.label), ...nodes];
  });
}

function todoTab(input: CardInput): Node[] {
  const all = input.desk.todos;
  if (all.length === 0) return [note('No to-do list here yet. This agent has not made one since the office started watching.')];
  const done = all.filter((todo) => todo.status === 'completed').length;
  return [
    el('p', {}, `${done} of ${all.length} done`),
    el('div', { class: 'meter' }, ...all.map((_, i) => el('i', { class: i < done ? 'on' : '' }))),
    ...TODO_GROUPS.flatMap(([status, title]) => {
      const items = perMember(input, (member) => {
        const mine = member.todos.filter((todo) => todo.status === status);
        return mine.length > 0 ? [el('ul', { class: 'todos' }, ...mine.map((todo, i) => el('li', { class: status }, el('i'), todo.text || `Ticket ${i + 1}`)))] : [];
      });
      return items.length > 0 ? [heading(title), ...items] : [];
    }),
  ];
}

function callRow(call: Call, right: string): HTMLElement {
  return el('li', { class: call.failed ? 'call failed' : 'call' }, el('b', {}, toolLabel(call.tool)), el('span', {}, call.target ?? ''), el('small', {}, right));
}

function workTab(input: CardInput): Node[] {
  const running = perMember(input, (member) => (member.calls.length > 0 ? [el('ul', {}, ...member.calls.map((call) => callRow(call, ago(input.now - call.at))))] : []));
  const steps = perMember(input, (member) =>
    member.steps.length > 0 ? [el('ul', {}, ...[...member.steps].reverse().map((call) => callRow(call, call.failed ? 'failed' : 'done')))] : [],
  );
  const count = input.desk.members.reduce((sum, member) => sum + member.calls.length, 0);
  return [
    heading(count > 1 ? `Running now, ${count} in parallel` : 'Running now'),
    ...(running.length > 0 ? running : [note(input.desk.status === 'working' ? 'Thinking. No tool is running.' : 'Nothing is running.')]),
    ...(steps.length > 0 ? [heading('Last steps'), ...steps] : []),
  ];
}

function filesTab(input: CardInput): Node[] {
  const files = perMember(input, (member) =>
    member.files.length > 0 ? [el('ul', {}, ...member.files.map(([name, use]) => el('li', { class: 'call' }, el('span', {}, name), el('small', {}, use))))] : [],
  );
  return files.length > 0 ? files : [note('No files read or changed yet.')];
}

function statusTab(input: CardInput): Node[] {
  return [
    ...perMember(input, (member) => [
      ...fact('Right now', member.status === 'working' ? (member.tool === 'Agent' ? 'Waiting on their team' : member.tool ? `Using ${toolLabel(member.tool)}` : 'Thinking') : STATE[member.status]),
      ...fact('Asking for', member.status === 'needs-you' && member.waitingFor ? (member.tool ? `${member.waitingFor} to use ${toolLabel(member.tool)}` : member.waitingFor) : undefined),
      ...fact(member.status === 'needs-you' ? 'Waiting for you' : 'For', member.since > 0 ? ago(input.now - member.since) : undefined),
      ...fact('Assigned task', member.description),
      ...(member.team > 0 ? [el('button', { class: 'primary', onClick: () => input.openTeam(member.id) }, `Open their team (${member.team})`)] : []),
    ]),
    ...(input.history.length > 0 ? [heading('Recently'), el('ul', { class: 'history' }, ...input.history.map((line) => el('li', {}, line)))] : []),
    ...fact('Conversation', input.conversation),
  ];
}

const BODY: Record<Tab, (input: CardInput) => Node[]> = { todo: todoTab, work: workTab, files: filesTab, status: statusTab };

export function deskCard(input: CardInput): Node[] {
  const { desk } = input;
  const name = desk.members.length === 1 ? desk.members[0]!.label : `${desk.type}, ${desk.members.length} at the desk`;
  return [
    el('header', {}, el('h2', {}, name), el('button', { title: 'Close', onClick: input.close }, '×')),
    ...(input.gone ? [el('p', { class: 'left' }, 'Left the office. This is what was last seen.')] : []),
    ...(desk.status === 'needs-you' ? [el('p', { class: 'ask' }, 'Answer in the Claude Code window. Agent Office only shows the request.')] : []),
    el('h3', { class: 'title' }, TABS[input.tab]),
    ...BODY[input.tab](input),
    ...(input.privateNames ? [note('Private names are on.')] : []),
  ];
}
