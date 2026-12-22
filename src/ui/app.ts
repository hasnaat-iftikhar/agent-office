import type { Shell, UiSettings } from '../shell';
import type { Signal, Todo } from '../core/signals';
import { building, moments, office, projectTint, room, strip, waiting, type DeskView, type SessionView, type WaitingView } from '../core/view';
import { advance, apply, createWorld, MAIN, markSeen, type Activity, type Status, type World } from '../core/world';
import { demo } from '../sim/scenarios';
import { el } from './dom';
import type { Pose } from './pose';
import { Scene, type Cell, type Grid } from './scene';

type Place =
  | { level: 'building' }
  | { level: 'office'; project: string }
  /** `path` starts with the main agent and ends with the owner of the open room. `desk` is the window stepped into. */
  | { level: 'room'; project: string; session: string; path: string[]; desk?: string };

type Panel = { kind: 'desk' } | { kind: 'list'; title: string; items: () => ListItem[] } | { kind: 'setup'; copied: boolean; step: Step };
/** First launch walks through these in order. `done` shows for a moment after the first real event. */
type Step = 'welcome' | 'connect' | 'waiting' | 'done';

interface ListItem {
  status: Status;
  label: string;
  detail?: string;
  open?: () => void;
}

const MARKS: Record<Status, [mark: string, words: string]> = {
  'needs-you': ['!', 'needs you'],
  failed: ['×', 'failed'],
  working: ['…', 'working'],
  finished: ['✓', 'finished'],
  idle: ['–', 'idle'],
};

const STRIP = { width: 280, height: 48 };
const NOTIFY_AFTER = 10_000;
/** So the demo opens on a busy building, not an empty one. */
const DEMO_HEAD_START = 8_000;
const TICK = 250;

const waitingKey = (view: WaitingView) => `${view.sessionId}/${view.agentId}/${view.since}`;
const icon = (status: Status) => el('span', { status }, el('i', { class: 'dot' }, MARKS[status][0]));
const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

const pose = (each: { status: Status; activity: Activity }): Pose => (each.status === 'working' ? each.activity : each.status);
const sessionPose = (view: SessionView): Pose => (view.status === 'working' ? 'tool' : view.status);

function ago(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min`;
}

export class App {
  private readonly real = createWorld();
  private world: World;
  private place: Place = { level: 'building' };
  /** The last moment shown, so each handoff plays once. */
  private shownMoment = 0;
  /** True until the user picks a place. While true, a single project skips the building. */
  private follow = true;
  private panel: Panel | undefined;
  private readonly notified = new Set<string>();
  private drawn = '';
  private readonly titles = new Map<string, string>();
  private demoSignals: Signal[] = [];
  private queued = false;

  private readonly stripView = el('div', { class: 'strip', drag: true });
  private readonly crumbs = el('nav', { class: 'crumbs', drag: true });
  private readonly tools = el('div');
  private readonly lights = el('div', { class: 'lights' });
  private readonly host = el('div', { class: 'scene' });
  private readonly empty = el('div', { class: 'empty' });
  private readonly footer = el('footer');
  private readonly panelView = el('section', { class: 'panel' });
  private readonly officeView = el('main', { class: 'office' }, el('header', { drag: true }, this.lights, this.crumbs, this.tools), this.host, this.footer, this.panelView);
  private scene!: Scene;

  constructor(
    private readonly root: HTMLElement,
    private readonly shell: Shell,
    private readonly settings: UiSettings,
  ) {
    this.world = this.real;
    this.real.privateNames = settings.privateNames;
    for (const ref of settings.known) {
      const pinned = settings.pinned.includes(ref.key);
      this.real.projects.set(ref.key, { ref, pinned, hidden: settings.hidden.includes(ref.key) });
    }
  }

  async start(script?: Signal[]): Promise<void> {
    this.root.append(this.stripView, this.officeView);
    this.host.append(this.empty);
    this.scene = await Scene.create(this.host, (cell) => this.openCell(cell));

    if (script) this.play(script);
    else if (!this.settings.setupDone) {
      this.play(demo(Date.now() - DEMO_HEAD_START).sorted());
      this.panel = { kind: 'setup', copied: false, step: 'welcome' };
      this.settings.mode = 'office';
    }

    this.setMode(this.settings.mode);
    await this.shell.listen(
      (signal) => this.receive(signal),
      (item) => {
        if (item === 'switch') this.setMode(this.settings.mode === 'strip' ? 'office' : 'strip');
        else if (item === 'private') this.togglePrivate();
        else {
          this.panel = { kind: 'setup', copied: false, step: 'connect' };
          this.setMode('office');
        }
      },
    );
    addEventListener('resize', () => this.rememberSize());
    setInterval(() => this.tick(), TICK);
    this.tick();
  }

  private play(signals: Signal[]): void {
    this.world = createWorld(Date.now());
    this.world.privateNames = this.settings.privateNames;
    this.demoSignals = signals;
  }

  private receive(signal: Signal): void {
    apply(this.real, signal);
    if (signal.kind === 'hook' && !this.settings.setupDone) {
      this.settings.setupDone = true;
      void this.shell.save(this.settings);
      this.demoSignals = [];
      this.world = this.real;
      this.panel = { kind: 'setup', copied: true, step: 'done' };
      this.follow = true;
      setTimeout(() => {
        if (this.panel?.kind !== 'setup' || this.panel.step !== 'done') return;
        this.panel = undefined;
        this.render();
      }, 3_000);
    }
    // Many signals can arrive at once. Draw once for all of them.
    if (this.queued) return;
    this.queued = true;
    setTimeout(() => {
      this.queued = false;
      this.tick();
    });
  }

  private tick(): void {
    const now = Date.now();
    advance(this.real, now);
    if (this.world !== this.real) {
      while (this.demoSignals[0] && this.demoSignals[0].at <= now) apply(this.world, this.demoSignals.shift()!);
      advance(this.world, now);
      if (this.demoSignals.length === 0 && !this.settings.setupDone) this.demoSignals = demo(now).sorted();
    }
    this.notify(now);
    this.render();
  }

  private notify(now: number): void {
    const due = waiting(this.real).filter(
      (view) => now - view.since >= NOTIFY_AFTER && !this.notified.has(waitingKey(view)) && !this.settings.muted.includes(view.projectKey),
    );
    if (due.length === 0) return;
    for (const view of due) this.notified.add(waitingKey(view));
    const [first] = due;
    if (due.length === 1) void this.shell.notify(`${first!.agent} needs you`, `${first!.project}: ${first!.session}`);
    else void this.shell.notify(`${due.length} agents need you`, [...new Set(due.map((view) => view.project))].join(', '));
  }

  // Moving around

  private setMode(mode: UiSettings['mode']): void {
    this.settings.mode = mode;
    const size = mode === 'strip' ? STRIP : this.settings.size;
    void this.shell.resize(size.width, size.height, mode === 'office').then(() => this.shell.save(this.settings));
    this.stripView.hidden = mode !== 'strip';
    this.officeView.hidden = mode !== 'office';
    if (mode === 'strip') {
      this.scene.pause();
      this.place = { level: 'building' };
      this.follow = true;
      if (this.panel?.kind !== 'setup') this.panel = undefined;
    }
    this.drawn = '';
    this.render();
  }

  private rememberSize(): void {
    if (this.settings.mode !== 'office' || innerWidth <= STRIP.width || innerHeight <= STRIP.height) return;
    this.settings.size = { width: innerWidth, height: innerHeight };
  }

  private go(place: Place): void {
    this.place = place;
    this.panel = place.level === 'room' && place.desk ? { kind: 'desk' } : undefined;
    this.follow = false;
    if (place.level === 'room') markSeen(this.world, place.session);
    this.render();
  }

  private jump(view: WaitingView): void {
    if (this.settings.mode === 'strip') this.setMode('office');
    const agent = this.world.sessions.get(view.sessionId)?.agents.get(view.agentId);
    const desk = view.agentId === MAIN ? MAIN : agent?.type;
    this.go({ level: 'room', project: view.projectKey, session: view.sessionId, path: view.path, ...(desk ? { desk } : {}) });
  }

  private openCell(cell: Cell): void {
    const { place } = this;
    if (place.level === 'building') this.go({ level: 'office', project: cell.key });
    else if (place.level === 'office') this.go({ level: 'room', project: place.project, session: cell.key, path: [MAIN] });
    else this.openDesk(place, cell.key);
  }

  /** Steps into one window. */
  private openDesk(place: Extract<Place, { level: 'room' }>, key: string): void {
    if (!this.desk(place, key)) return;
    if (place.desk === key) {
      this.panel = { kind: 'desk' };
      this.render();
    } else this.go({ ...place, desk: key });
  }

  private desk(place: Extract<Place, { level: 'room' }>, key: string): DeskView | undefined {
    const { seated, overflow } = room(this.world, place.session, place.path.at(-1));
    return [...seated, ...overflow].find((desk) => desk?.key === key);
  }

  private togglePrivate(): void {
    this.settings.privateNames = !this.settings.privateNames;
    this.real.privateNames = this.settings.privateNames;
    this.world.privateNames = this.settings.privateNames;
    void this.shell.save(this.settings);
    this.render();
  }

  private toggle(list: 'pinned' | 'hidden' | 'muted', key: string): void {
    const project = this.world.projects.get(key);
    if (!project) return;
    const on = !this.settings[list].includes(key);
    this.settings[list] = on ? [...this.settings[list], key] : this.settings[list].filter((each) => each !== key);
    if (list !== 'muted') project[list] = on;
    const kept = new Set([...this.settings.pinned, ...this.settings.hidden]);
    this.settings.known = [...this.world.projects.values()].map((each) => each.ref).filter((ref) => kept.has(ref.key));
    void this.shell.save(this.settings);
    this.render();
  }

  /** Steps back out of places that no longer exist. */
  private settle(): void {
    const { place } = this;
    if (place.level === 'room') {
      const session = this.world.sessions.get(place.session);
      if (!session) this.place = { level: 'office', project: place.project };
      else {
        const missing = place.path.findIndex((id) => !session.agents.has(id));
        if (missing > 0) this.place = { level: 'room', project: place.project, session: place.session, path: place.path.slice(0, missing) };
        else if (place.desk && !this.desk(place, place.desk)) this.place = { level: 'room', project: place.project, session: place.session, path: place.path };
      }
      if (this.panel?.kind === 'desk' && !(this.place.level === 'room' && this.place.desk)) this.panel = undefined;
    }
    if (this.place.level === 'office') {
      const project = this.world.projects.get(this.place.project);
      if (!project || project.hidden) this.place = { level: 'building' };
    }
    if (this.follow && this.world !== this.real && this.panel?.kind === 'setup') {
      // The welcome screen sits over the busiest room of the demo.
      const busiest = [...this.world.sessions.values()].sort((a, b) => b.agents.size - a.agents.size)[0];
      if (busiest) this.place = { level: 'room', project: busiest.projectKey, session: busiest.id, path: [MAIN] };
    } else if (this.follow) {
      const { seated, overflow } = building(this.world);
      const lit = [...seated, ...overflow].filter((each) => each && !each.dark);
      this.place = lit.length === 1 ? { level: 'office', project: lit[0]!.key } : { level: 'building' };
    }
  }

  // Drawing

  private render(): void {
    if (this.settings.mode === 'strip') this.renderStrip();
    else this.renderOffice();
  }

  private changed(look: unknown): boolean {
    const next = JSON.stringify(look);
    if (next === this.drawn) return false;
    this.drawn = next;
    return true;
  }

  private renderStrip(): void {
    const counts = strip(this.world);
    if (!this.changed(counts)) return;
    const count = (status: Status, i: number) => {
      const [mark, words] = MARKS[status];
      const label = status === 'needs-you' && counts[status] > 1 ? 'need you' : words;
      return el(
        'button',
        {
          class: status === 'needs-you' ? 'count needs' : 'count',
          status,
          title: `${counts[status]} ${label}`,
          onClick: () => {
            const first = status === 'needs-you' ? waiting(this.world)[0] : undefined;
            if (first) this.jump(first);
            else this.setMode('office');
          },
        },
        el('i', {}, mark),
        `${counts[status]}`,
        // The raised hand says enough, and a third word does not fit.
        status !== 'needs-you' && i < 2 && el('span', {}, capital(label)),
      );
    };
    // Three counts fit. The most important ones win.
    const shown = (['needs-you', 'failed', 'working', 'finished', 'idle'] as const).filter((status) => counts[status] > 0).slice(0, 3);
    this.stripView.replaceChildren(
      el('span', { class: 'grip', drag: true, title: 'Drag to move' }),
      ...(shown.length > 0 ? shown.map(count) : [el('button', { onClick: () => this.setMode('office') }, 'No conversations running')]),
    );
  }

  private renderOffice(): void {
    this.settle();
    const { grid, crumbs, overflow } = this.level();
    this.scene.show(grid);
    this.playMoments();

    const waits = waiting(this.world);
    const items = this.panel?.kind === 'list' ? this.panel.items() : [];
    const desk = this.panel?.kind === 'desk' && this.place.level === 'room' && this.place.desk ? this.desk(this.place, this.place.desk) : undefined;
    const project = this.place.level === 'office' ? this.place.project : undefined;
    const isEmpty = grid.cells.every((cell) => !cell);
    if (
      !this.changed([
        grid.id, crumbs.map(([label]) => label), overflow, waits.map(waitingKey), this.panel, items, isEmpty, this.settings,
        desk && [desk, this.recent(desk), waits.filter((view) => desk.members.some((member) => member.id === view.agentId)).map((view) => ago(this.world.now - view.since))],
      ])
    )
      return;

    this.crumbs.replaceChildren(
      ...crumbs.flatMap(([label, open], i) => [...(i > 0 ? [el('span', {}, '>')] : []), el('button', { title: label, onClick: open }, label)]),
    );
    this.lights.replaceChildren(
      el('button', { class: 'light close', title: 'Shrink to the strip', onClick: () => this.setMode('strip') }),
      el('button', { class: 'light shrink', title: 'Shrink to the strip', onClick: () => this.setMode('strip') }),
      el('button', { class: 'light home', title: 'Back to the building', onClick: () => this.go({ level: 'building' }) }),
    );
    this.tools.replaceChildren(
      ...(!this.settings.setupDone && this.panel?.kind !== 'setup'
        ? [el('button', { class: 'connect', onClick: () => { this.panel = { kind: 'setup', copied: false, step: 'connect' }; this.render(); } }, 'Connect Claude Code')]
        : []),
      ...(waits[0] ? [el('button', { class: 'needs', onClick: () => this.jump(waits[0]!) }, `${waits.length} ${waits.length > 1 ? 'need' : 'needs'} you`)] : []),
      el('button', { class: 'minimize', title: 'Shrink to the strip', onClick: () => this.setMode('strip') }, '–'),
    );
    this.empty.hidden = !isEmpty;
    this.empty.textContent = this.place.level === 'building' ? 'Nobody is in. Start a Claude Code conversation and its office opens here.' : 'Nobody is in this room right now.';

    const option = (list: 'pinned' | 'hidden' | 'muted', off: string, on: string) =>
      project !== undefined && el('button', { onClick: () => this.toggle(list, project) }, this.settings[list].includes(project) ? on : off);
    const extra = overflow && el('button', { class: overflow.status === 'needs-you' ? 'needs' : '', onClick: () => this.openOverflow() }, overflow.label);
    const footer = [option('pinned', 'Pin', 'Unpin'), option('muted', 'Mute', 'Unmute'), option('hidden', 'Hide', 'Show'), el('span', { class: 'space' }), extra].filter((each) => each);
    this.footer.hidden = project === undefined && !extra;
    this.footer.replaceChildren(...(footer as Node[]));

    this.renderPanel(items, desk);
  }

  private overflowItems(): ListItem[] {
    const { place } = this;
    if (place.level === 'building') {
      return building(this.world).overflow.map((each) => ({ status: each.status, label: each.label, open: () => this.go({ level: 'office', project: each.key }) }));
    }
    if (place.level === 'office') {
      return office(this.world, place.project).overflow.map((each) => ({
        status: each.status, label: each.title, detail: each.detail,
        open: () => this.go({ level: 'room', project: place.project, session: each.id, path: [MAIN] }),
      }));
    }
    return room(this.world, place.session, place.path.at(-1)).overflow.map((each) => ({ status: each.status, label: each.type, open: () => this.openDesk(place, each.key) }));
  }

  private openOverflow(): void {
    this.panel = { kind: 'list', title: 'Also here', items: () => this.overflowItems() };
    this.render();
  }

  private renderPanel(items: ListItem[], desk: DeskView | undefined): void {
    const { panel } = this;
    const close = el('button', { onClick: () => { this.panel = undefined; this.render(); } }, 'Close');
    this.panelView.hidden = !panel;
    if (panel?.kind === 'list') {
      this.panelView.replaceChildren(
        el('h2', {}, panel.title),
        el('ul', {}, ...items.map((item) => el('li', {}, el('button', item.open ? { onClick: item.open } : {}, icon(item.status), item.label, item.detail ? el('small', {}, item.detail) : undefined)))),
        el('div', { class: 'row' }, close),
      );
    } else if (panel?.kind === 'desk' && desk) {
      this.panelView.replaceChildren(...this.deskDetails(desk), el('div', { class: 'row' }, close));
    } else if (panel?.kind === 'setup') {
      this.panelView.replaceChildren(...this.onboarding(panel));
    }
    this.panelView.classList.toggle('onboard', panel?.kind === 'setup');
    this.panelView.classList.toggle('side', panel?.kind === 'desk' || panel?.kind === 'list');
    const side = (panel?.kind === 'desk' || panel?.kind === 'list') && this.host.clientWidth >= 560;
    this.scene.setInset(side ? Math.min(270, this.host.clientWidth - 20) + 10 : 0);
  }

  /** Everything known about the agents at one window. */
  private deskDetails(desk: DeskView): Node[] {
    const place = this.place as Extract<Place, { level: 'room' }>;
    const session = this.world.sessions.get(place.session)!;
    const waits = waiting(this.world).filter((view) => view.sessionId === place.session && desk.members.some((member) => member.id === view.agentId));
    const current = waits[0];
    const fact = (label: string, value: string | undefined) => value && el('div', { class: 'fact' }, el('small', {}, label), el('span', {}, value));
    const asking = current && session.agents.get(current.agentId)?.tool;
    const doing = desk.status === 'working' ? (desk.tool === 'Agent' ? 'Waiting on their team' : desk.tool ? `Using ${desk.tool}` : 'Thinking') : capital(MARKS[desk.status][1]);
    const only = desk.members.length === 1 ? desk.members[0]! : undefined;
    const team = (member: DeskView['members'][number]) => () => this.go({ level: 'room', project: place.project, session: place.session, path: [...place.path, member.id] });
    const history = this.recent(desk);
    return [
      current ? el('h2', {}, el('i', { class: 'hand' }), `${current.agent} needs you`) : el('h2', {}, icon(desk.status), desk.type),
      ...([
        current ? fact('Asking for', asking ? `${current.reason} to use ${asking}` : current.reason) : fact('Right now', doing),
        current && fact('Waiting', ago(this.world.now - current.since)),
        fact('Working on', only?.description),
      ].filter((each) => each) as Node[]),
      ...(only
        ? only.team > 0 ? [el('button', { class: 'primary', onClick: team(only) }, `Open their team (${only.team})`)] : []
        : [
            el('h3', {}, `${desk.members.length} at this desk`),
            el('ul', {}, ...desk.members.map((member) => el('li', {}, el('button', member.team > 0 ? { onClick: team(member) } : {}, icon(member.status), member.description ?? MARKS[member.status][1], member.team > 0 ? el('small', {}, `team of ${member.team}`) : undefined)))),
          ]),
      ...this.todoList(desk.todos),
      ...(history.length > 0 ? [el('h3', {}, 'Recently'), el('ul', { class: 'history' }, ...history.map((line) => el('li', {}, line)))] : []),
      ...([fact('Conversation', [this.titles.get(place.session), this.world.projects.get(place.project)?.ref.name].filter(Boolean).join(' · '))].filter((each) => each) as Node[]),
      ...(current ? [el('p', { class: 'tip' }, 'Answer in the Claude Code window. Agent Office only shows the request.')] : []),
    ];
  }

  private todoList(todos: Todo[]): Node[] {
    if (todos.length === 0) return [];
    const done = todos.filter((todo) => todo.status === 'completed').length;
    return [
      el('h3', {}, `To-do list, ${done} of ${todos.length} done`),
      el('ul', { class: 'todos' }, ...todos.map((todo, i) => el('li', { class: todo.status }, el('i'), todo.text || `Item ${i + 1}`))),
    ];
  }

  /** The last few handoffs to or from the agents at one desk, newest first, as short lines. */
  private recent(desk: DeskView): string[] {
    const { place } = this;
    if (place.level !== 'room') return [];
    const session = this.world.sessions.get(place.session);
    const name = (id: string) => (id === MAIN ? 'Main agent' : (session?.agents.get(id)?.type ?? 'an agent'));
    const said = (text: string | undefined) => (text ? `: ${text}` : '');
    const here = new Set(desk.members.map((member) => member.id));
    return moments(this.world, place.session)
      .filter((moment) => here.has(moment.from) || here.has(moment.to))
      .slice(-4)
      .reverse()
      .map((moment) => {
        const mine = here.has(moment.from);
        const other = name(mine ? moment.to : moment.from);
        switch (moment.kind) {
          case 'task':
            return mine ? `Gave ${other} a task${said(moment.text)}` : `Got a task from ${other}${said(moment.text)}`;
          case 'report':
            return mine ? `Reported back to ${other}${said(moment.text)}` : `${other} reported back${said(moment.text)}`;
          case 'file':
            return mine ? `Passed ${moment.text ?? 'a file'} to ${other}` : `Picked up ${moment.text ?? 'a file'} from ${other}`;
          case 'message':
            return mine ? `Told ${other}${said(moment.text)}` : `${other} said${said(moment.text)}`;
        }
      });
  }

  private onboarding(panel: Extract<Panel, { kind: 'setup' }>): Node[] {
    const to = (step: Step, copied = panel.copied) => {
      this.panel = { kind: 'setup', copied, step };
      this.render();
    };
    const copy = async () => {
      await navigator.clipboard.writeText(await this.shell.snippet());
      to(panel.step === 'connect' ? 'waiting' : panel.step, true);
    };
    const later = el('button', { onClick: () => { this.panel = undefined; this.follow = false; this.render(); } }, 'Watch the demo');
    const dots = el('div', { class: 'steps' }, ...(['welcome', 'connect', 'waiting'] as const).map((step) => el('i', { class: step === panel.step ? 'on' : '' })));
    switch (panel.step) {
      case 'welcome':
        return [
          el('h1', {}, 'Welcome to Agent Office'),
          el('p', {}, 'Your Claude Code agents, at work in a little pixel building. Every agent gets a lit window with a desk, a to-do board and a sleeping cat. Click a window to step inside.'),
          dots,
          el('div', { class: 'row' }, later, el('button', { class: 'primary', onClick: () => to('connect') }, 'Connect Claude Code')),
        ];
      case 'connect':
        return [
          el('h1', {}, 'Connect Claude Code'),
          el('ol', {},
            el('li', {}, 'Copy the hooks.'),
            el('li', {}, 'Add them to ', el('code', {}, '~/.claude/settings.json'), ', next to any hooks you already have.'),
            el('li', {}, 'Start or continue a Claude Code conversation.'),
          ),
          el('p', { class: 'small' }, 'Claude Code sends events to this app on your computer only. It keeps task names, to-do items and file names, and throws away prompts, commands and code.'),
          dots,
          el('div', { class: 'row' }, el('button', { onClick: () => to('welcome') }, 'Back'), el('button', { class: 'primary', onClick: () => void copy() }, 'Copy hooks')),
        ];
      case 'waiting':
        return [
          el('h1', {}, 'Waiting for the first event'),
          el('p', {}, el('span', { class: 'spinner' }), panel.copied ? 'Hooks copied. Paste them into ~/.claude/settings.json, then start a Claude Code conversation. Your office opens here by itself.' : 'Start a Claude Code conversation. Your office opens here by itself.'),
          dots,
          el('div', { class: 'row' }, el('button', { onClick: () => to('connect') }, 'Back'), el('button', { onClick: () => void copy() }, 'Copy again'), later),
        ];
      case 'done':
        return [el('h1', {}, 'Connected'), el('p', {}, 'Claude Code is talking to Agent Office. Here is your office.')];
    }
  }

  private playMoments(): void {
    const place = this.place;
    const fresh = place.level === 'room' ? moments(this.world, place.session, this.shownMoment) : [];
    this.shownMoment = this.world.momentCount;
    if (place.level !== 'room' || fresh.length === 0) return;
    const desks = room(this.world, place.session, place.path.at(-1)).seated;
    const deskOf = (id: string) => desks.find((desk) => desk?.members.some((member) => member.id === id))?.key;
    this.scene.play(
      fresh.flatMap((moment) => {
        const from = deskOf(moment.from);
        const to = deskOf(moment.to);
        return from && to && from !== to ? [{ from, to, kind: moment.kind, ...(moment.text ? { text: moment.text } : {}) }] : [];
      }),
    );
  }

  private level(): { grid: Grid; crumbs: [string, () => void][]; overflow?: { label: string; status: Status } } {
    const { world, place } = this;
    const crumbs: [string, () => void][] = [['Building', () => this.go({ level: 'building' })]];
    const more = (noun: string, statuses: Status[]) =>
      statuses.length > 0 ? { overflow: { label: `+${statuses.length} ${noun}`, status: statuses.includes('needs-you') ? ('needs-you' as const) : ('idle' as const) } } : {};

    if (place.level === 'building') {
      const { seated, overflow } = building(world);
      const cells = seated.map((view): Cell | undefined =>
        view && {
          key: view.key, title: view.label, status: view.status, dark: view.dark, tint: view.tint, todos: [],
          detail: view.dark ? 'lights off' : `${view.sessions.length} ${view.sessions.length === 1 ? 'conversation' : 'conversations'}`,
          figures: view.sessions.map((session) => ({ type: MAIN, pose: sessionPose(session) })),
        });
      return { grid: { id: 'building', columns: 3, rows: 2, cells }, crumbs, ...more('more', overflow.map((view) => view.status)) };
    }

    const label = [...building(world).seated, ...building(world).overflow].find((view) => view?.key === place.project)?.label ?? '';
    crumbs.push([label, () => this.go({ level: 'office', project: place.project })]);
    const { seated, overflow } = office(world, place.project);
    if (place.level === 'office') {
      const cells = seated.map((view): Cell | undefined =>
        view && {
          key: view.id, title: view.title, detail: view.detail, status: view.status, dark: view.dim, tint: projectTint(world, place.project),
          figures: view.agents.map((agent) => ({ type: agent.type, pose: pose(agent) })),
          todos: view.todos.map((todo) => todo.status),
        });
      return { grid: { id: place.project, columns: 3, rows: 2, cells }, crumbs, ...more('conversations', overflow.map((view) => view.status)) };
    }

    const session = world.sessions.get(place.session)!;
    const title = [...seated, ...overflow].find((view) => view?.id === place.session)?.title ?? '';
    this.titles.set(place.session, title);
    place.path.forEach((id, i) => {
      crumbs.push([i === 0 ? title : (session.agents.get(id)?.type ?? ''), () => this.go({ level: 'room', project: place.project, session: place.session, path: place.path.slice(0, i + 1) })]);
    });
    const toCell = (desk: DeskView): Cell => {
      const team = desk.members.reduce((sum, member) => sum + member.team, 0);
      return {
        key: desk.key, title: desk.type, status: desk.status, dark: false, tint: projectTint(world, place.project),
        detail: desk.status === 'working' ? (desk.tool === 'Agent' ? 'waiting on team' : (desk.tool ?? 'thinking')) : MARKS[desk.status][1],
        figures: [{ type: desk.key === MAIN ? MAIN : desk.type, pose: pose(desk) }],
        todos: desk.todos.map((todo) => todo.status),
        ...(desk.members.length > 1 ? { count: desk.members.length } : {}),
        ...(team > 0 ? { team } : {}),
      };
    };
    const inside = place.desk ? this.desk(place, place.desk) : undefined;
    if (inside) {
      crumbs.push([inside.type, () => this.go(place)]);
      return { grid: { id: `${place.session}/${place.path.join('/')}/${inside.key}`, columns: 1, rows: 1, cells: [toCell(inside)] }, crumbs };
    }
    const desks = room(world, place.session, place.path.at(-1));
    const cells = desks.seated.map((desk) => desk && toCell(desk));
    return { grid: { id: `${place.session}/${place.path.join('/')}`, columns: 3, rows: 2, cells }, crumbs, ...more('agents', desks.overflow.map((desk) => desk.status)) };
  }
}
