import { DEFAULTS, type Shell, type UiSettings } from '../shell';
import type { Signal } from '../core/signals';
import { building, moments, office, projectLabel, projectTint, room, strip, waiting, type DeskMember, type DeskView, type SessionView, type WaitingView } from '../core/view';
import { advance, apply, createWorld, MAIN, markSeen, type Activity, type Status, type World } from '../core/world';
import { demo } from '../sim/scenarios';
import { deskCard, TABS, toolLabel, type Tab } from './card';
import { el } from './dom';
import { toolIcon, type RoomObject } from './pixel';
import type { Pose } from './pose';
import { Scene, type Cell, type Grid } from './scene';

type Place =
  | { level: 'building' }
  | { level: 'office'; project: string }
  /** `path` starts with the main agent and ends with the owner of the open room. `desk` is the window stepped into. */
  | { level: 'room'; project: string; session: string; path: string[]; desk?: string; member?: string };

type Panel = { kind: 'card'; tab: Tab } | { kind: 'list'; title: string; items: () => ListItem[] } | { kind: 'setup'; copied: boolean; step: Step };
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
/** Share of the screen the green button fills. */
const ZOOMED = 0.85;
/** Something this recent keeps the mug steaming. */
const WARM = 60_000;
const CARD_WIDTH = 264;
const OPENS: Record<RoomObject, Tab> = { board: 'todo', screen: 'work', laptop: 'work', books: 'files', lamp: 'status', person: 'status' };

const waitingKey = (view: WaitingView) => `${view.sessionId}/${view.agentId}/${view.since}`;
const icon = (status: Status) => el('span', { status }, el('i', { class: 'dot' }, MARKS[status][0]));
const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

const pose = (each: { status: Status; activity: Activity }): Pose => (each.status === 'working' ? each.activity : each.status);
const ORDER: Status[] = ['needs-you', 'failed', 'working', 'finished', 'idle'];
/** One person stands for a whole office or conversation: whoever needs attention most, with a count of the rest. */
function first<P extends { pose: Pose }>(people: P[]): { people: P[]; extra?: string } {
  const lead = people.find((each) => each.pose === 'needs-you') ?? people.find((each) => each.pose === 'failed') ?? people[0];
  return { people: lead ? [lead] : [], ...(people.length > 1 ? { extra: `+${people.length - 1}` } : {}) };
}

/** One member of a shared desk, as a desk of their own. */
const oneOf = (desk: DeskView, member: DeskMember): DeskView => ({
  key: desk.key,
  type: desk.type,
  status: member.status,
  activity: member.activity,
  ...(member.tool ? { tool: member.tool } : {}),
  members: [member],
  todos: member.todos,
});

const sessionPose = (view: SessionView): Pose => (view.status === 'working' ? 'tool' : view.status);


export class App {
  private readonly real = createWorld();
  private world: World;
  private place: Place = { level: 'building' };
  private beforeZoom = DEFAULTS.size;
  /** The last moment shown, so each handoff plays once. */
  private shownMoment = 0;
  /** True until the user picks a place. While true, a single project skips the building. */
  private follow = true;
  private panel: Panel | undefined;
  private readonly notified = new Set<string>();
  private drawn = '';
  private readonly titles = new Map<string, string>();
  /** The room you are in, as last seen, so it does not vanish while you read about someone who left. */
  private lastInside: { key: string; desk: DeskView } | undefined;
  private demoSignals: Signal[] = [];
  private queued = false;
  /** True while the user moves by keyboard, so the focus follows them into and out of rooms. */
  private keyboard = false;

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
    this.scene = await Scene.create(this.host, {
      window: (cell) => this.openCell(cell),
      object: (object, id) => this.openObject(object, id),
    });
    addEventListener('keydown', (event) => this.key(event));
    addEventListener('pointerdown', () => (this.keyboard = false));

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

  /** Fills most of the screen, or goes back to the size before that. */
  private zoom(): void {
    const { width } = this.settings.size;
    const height = Math.min(screen.availHeight * ZOOMED, (screen.availWidth * ZOOMED * DEFAULTS.size.height) / DEFAULTS.size.width);
    const large = { width: (height * DEFAULTS.size.width) / DEFAULTS.size.height, height };
    const isLarge = width >= large.width - 8;
    if (!isLarge) this.beforeZoom = this.settings.size;
    this.settings.size = isLarge ? this.beforeZoom : large;
    this.setMode('office');
  }

  private rememberSize(): void {
    if (this.settings.mode !== 'office' || innerWidth <= STRIP.width || innerHeight <= STRIP.height) return;
    this.settings.size = { width: innerWidth, height: innerHeight };
  }

  private go(place: Place): void {
    this.place = place;
    this.panel = undefined;
    this.follow = false;
    if (place.level === 'room') markSeen(this.world, place.session);
    this.render();
  }

  private jump(view: WaitingView): void {
    if (this.settings.mode === 'strip') this.setMode('office');
    const agent = this.world.sessions.get(view.sessionId)?.agents.get(view.agentId);
    const desk = view.agentId === MAIN ? MAIN : agent?.type;
    const place = { level: 'room' as const, project: view.projectKey, session: view.sessionId, path: view.path };
    const shared = desk !== undefined && (this.desk(place, desk)?.members.length ?? 0) > 1;
    this.go({ ...place, ...(desk ? { desk } : {}), ...(shared ? { member: view.agentId } : {}) });
    this.openCard('status');
  }

  private openCell(cell: Cell): void {
    const { place } = this;
    if (place.level === 'building') this.go({ level: 'office', project: cell.key });
    else if (place.level === 'office') this.go({ level: 'room', project: place.project, session: cell.key, path: [MAIN] });
    else this.openDesk(place, cell.key);
  }

  /** Steps into one window. */
  private openDesk(place: Extract<Place, { level: 'room' }>, key: string): void {
    if (this.desk(place, key)) this.go({ level: 'room', project: place.project, session: place.session, path: place.path, desk: key });
  }

  private openObject(object: RoomObject, id: string | undefined): void {
    const { place } = this;
    if (place.level !== 'room' || !place.desk) return;
    // Clicking one person at a shared desk goes to their own room.
    if (object === 'person' && id && !place.member && (this.inside()?.desk.members.length ?? 0) > 1) this.go({ ...place, member: id });
    this.openCard(OPENS[object]);
  }

  private openCard(tab: Tab): void {
    this.panel = { kind: 'card', tab };
    this.render();
  }

  private key(event: KeyboardEvent): void {
    this.keyboard = true;
    if (event.key === 'Escape') return this.back();
    const move = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[event.key];
    if (!move || this.settings.mode !== 'office' || this.panel?.kind === 'setup') return;
    if (!this.inside()) {
      event.preventDefault();
      this.scene.step(...move);
    } else if (move[0] !== 0) {
      event.preventDefault();
      const buttons = [...this.footer.querySelectorAll('button')];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[at < 0 ? 0 : Math.min(Math.max(at + move[0], 0), buttons.length - 1)]?.focus();
    }
  }

  /** Redrawing replaces the buttons, so this puts the focus back on the one in the same spot. */
  private keepFocus(draw: () => void): void {
    const home = [this.crumbs, this.tools, this.footer, this.panelView].find((each) => each.contains(document.activeElement));
    const at = home ? [...home.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement) : -1;
    draw();
    if (home && at >= 0) home.querySelectorAll('button')[at]?.focus({ preventScroll: true });
    if (!this.keyboard || this.panel?.kind === 'setup' || (document.activeElement && document.activeElement !== document.body)) return;
    if (this.inside()) this.footer.querySelector('button')?.focus();
    else this.scene.step();
  }

  /** Escape closes the card, then steps out one level. */
  private back(): void {
    const { place } = this;
    if (this.panel) {
      this.panel = undefined;
      this.follow = false;
      this.render();
    } else if (place.level === 'office') this.go({ level: 'building' });
    else if (place.level === 'room') {
      const { project, session, path, desk, member } = place;
      if (member) this.go({ level: 'room', project, session, path, desk: desk! });
      else if (desk) this.go({ level: 'room', project, session, path });
      else if (path.length > 1) this.go({ level: 'room', project, session, path: path.slice(0, -1) });
      else this.go({ level: 'office', project });
    }
  }

  private desk(place: Extract<Place, { level: 'room' }>, key: string): DeskView | undefined {
    const { seated, overflow } = room(this.world, place.session, place.path.at(-1));
    return [...seated, ...overflow].find((desk) => desk?.key === key);
  }

  /** The room stepped into: the whole desk, or one person from it. */
  private inside(): { desk: DeskView; gone: boolean } | undefined {
    const { place } = this;
    if (place.level !== 'room' || !place.desk) return undefined;
    const key = `${place.session}/${place.path.join('/')}/${place.desk}/${place.member ?? ''}`;
    const whole = this.desk(place, place.desk);
    const only = place.member ? whole?.members.find((member) => member.id === place.member) : undefined;
    const desk = place.member ? (only && whole ? oneOf(whole, only) : undefined) : whole;
    if (desk) {
      this.lastInside = { key, desk };
      return { desk, gone: false };
    }
    return this.lastInside?.key === key ? { desk: this.lastInside.desk, gone: true } : undefined;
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
        else if (place.desk && !this.inside()) this.place = { level: 'room', project: place.project, session: place.session, path: place.path };
      }
    }
    if (this.panel?.kind === 'card' && !(this.place.level === 'room' && this.place.desk)) this.panel = undefined;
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
    const inside = this.inside();
    const open = this.panel?.kind === 'card' && inside;
    const project = this.place.level === 'office' ? this.place.project : undefined;
    const isEmpty = grid.cells.every((cell) => !cell);
    if (
      !this.changed([
        grid.id, crumbs.map(([label]) => label), overflow, waits.map(waitingKey), this.panel, items, isEmpty, this.settings,
        inside && [inside, this.recent(inside.desk), open ? Math.floor(this.world.now / 1000) : 0],
      ])
    )
      return;

    this.keepFocus(() => this.drawChrome(crumbs, overflow, waits, items, isEmpty, project, inside));
  }

  private drawChrome(
    crumbs: [string, () => void][], overflow: { label: string; status: Status } | undefined, waits: WaitingView[], items: ListItem[],
    isEmpty: boolean, project: string | undefined, inside: { desk: DeskView; gone: boolean } | undefined,
  ): void {
    this.crumbs.replaceChildren(
      ...crumbs.flatMap(([label, open], i) => [...(i > 0 ? [el('span', {}, '>')] : []), el('button', { title: label, onClick: open }, label)]),
    );
    this.lights.replaceChildren(
      el('button', { class: 'light close', title: 'Hide. Bring it back from the menu bar or tray icon', onClick: () => void this.shell.hide() }),
      el('button', { class: 'light shrink', title: 'Shrink to the strip', onClick: () => this.setMode('strip') }),
      el('button', { class: 'light zoom', title: 'Bigger or back', onClick: () => this.zoom() }),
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
    const away = this.place.level === 'building' ? this.hiddenItems().length : 0;
    const stowed = away > 0 && el('button', { onClick: () => this.openHidden() }, `${away} hidden`);
    const footer = inside
      ? this.dock(inside.desk)
      : [option('pinned', 'Pin', 'Unpin'), option('muted', 'Mute', 'Unmute'), option('hidden', 'Hide', 'Show'), stowed, el('span', { class: 'space' }), extra].filter((each) => each);
    this.footer.hidden = project === undefined && !extra && !stowed && !inside;
    this.footer.classList.toggle('dock', inside !== undefined);
    this.footer.replaceChildren(...(footer as Node[]));

    this.renderPanel(items, inside);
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

  private hiddenItems(): ListItem[] {
    return [...this.world.projects.values()].filter((project) => project.hidden).map(({ ref }) => ({
      status: 'idle', label: projectLabel(this.world, ref.key), detail: 'click to show',
      open: () => {
        this.panel = undefined;
        this.toggle('hidden', ref.key);
      },
    }));
  }

  private openHidden(): void {
    this.panel = { kind: 'list', title: 'Hidden projects', items: () => this.hiddenItems() };
    this.render();
  }

  private openOverflow(): void {
    this.panel = { kind: 'list', title: 'Also here', items: () => this.overflowItems() };
    this.render();
  }

  /** The same four views the objects open, as buttons, so nothing depends on hitting a small object. */
  private dock(desk: DeskView): Node[] {
    const counts: Partial<Record<Tab, string>> = {
      todo: desk.todos.length > 0 ? `${desk.todos.filter((todo) => todo.status === 'completed').length}/${desk.todos.length}` : '',
      work: desk.members.reduce((sum, member) => sum + member.calls.length, 0).toString(),
      files: desk.members.reduce((sum, member) => sum + member.files.length, 0).toString(),
    };
    const active = this.panel?.kind === 'card' ? this.panel.tab : undefined;
    return (Object.keys(TABS) as Tab[]).map((tab) =>
      el('button', { class: tab === active ? 'on' : '', onClick: () => (tab === active ? this.back() : this.openCard(tab)) }, TABS[tab], counts[tab] ? el('b', {}, counts[tab]) : undefined),
    );
  }

  private renderPanel(items: ListItem[], inside: { desk: DeskView; gone: boolean } | undefined): void {
    const { panel } = this;
    const close = el('button', { onClick: () => { this.panel = undefined; this.render(); } }, 'Close');
    const scrolled = this.panelView.scrollTop;
    this.panelView.hidden = !panel;
    if (panel?.kind === 'list') {
      this.panelView.replaceChildren(
        el('h2', {}, panel.title),
        el('ul', {}, ...items.map((item) => el('li', {}, el('button', item.open ? { onClick: item.open } : {}, icon(item.status), item.label, item.detail ? el('small', {}, item.detail) : undefined)))),
        el('div', { class: 'row' }, close),
      );
    } else if (panel?.kind === 'card' && inside) {
      const place = this.place as Extract<Place, { level: 'room' }>;
      this.panelView.replaceChildren(
        ...deskCard({
          tab: panel.tab,
          desk: inside.desk,
          gone: inside.gone,
          now: this.world.now,
          privateNames: this.world.privateNames,
          conversation: [this.titles.get(place.session), this.world.projects.get(place.project)?.ref.name].filter(Boolean).join(' · '),
          history: this.recent(inside.desk),
          openTeam: (id) => this.go({ level: 'room', project: place.project, session: place.session, path: [...place.path, id] }),
          openMember: inside.desk.members.length > 1 ? (id) => { this.go({ ...place, member: id }); this.openCard(panel.tab); } : undefined,
          close: () => this.back(),
        }),
      );
      this.panelView.scrollTop = scrolled;
    } else if (panel?.kind === 'setup') {
      this.panelView.replaceChildren(...this.onboarding(panel));
    }
    this.panelView.classList.toggle('onboard', panel?.kind === 'setup');
    this.panelView.classList.toggle('side', panel?.kind === 'card' || panel?.kind === 'list');
    const side = (panel?.kind === 'card' || panel?.kind === 'list') && this.host.clientWidth >= 560;
    this.scene.setInset(side ? CARD_WIDTH + 8 : 0);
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
        // The full first line of a report is in the Status tab. Over a head it is just noise.
        const words = moment.kind === 'report' ? 'Done' : moment.text;
        return from && to && from !== to ? [{ from, to, kind: moment.kind, ...(words ? { text: words } : {}) }] : [];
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
          key: view.key, title: view.label, status: view.status, dark: view.dark, tint: view.tint, todos: [], calls: [],
          files: 0, warm: view.sessions.some((session) => world.now - session.activeAt < WARM),
          detail: view.dark ? 'lights off' : `${view.sessions.length} ${view.sessions.length === 1 ? 'conversation' : 'conversations'}`,
          ...first(view.sessions.map((session) => ({ id: session.id, type: MAIN, pose: sessionPose(session) }))),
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
          ...first(view.agents.map((agent, i) => ({ id: `${view.id}/${i}`, type: agent.type, pose: pose(agent) }))),
          todos: view.todos.map((todo) => todo.status), calls: view.calls.map((call) => toolIcon(call.tool)),
          files: view.files, warm: world.now - view.activeAt < WARM,
        });
      return { grid: { id: place.project, columns: 3, rows: 2, cells }, crumbs, ...more('conversations', overflow.map((view) => view.status)) };
    }

    const session = world.sessions.get(place.session)!;
    const title = [...seated, ...overflow].find((view) => view?.id === place.session)?.title ?? '';
    this.titles.set(place.session, title);
    place.path.forEach((id, i) => {
      crumbs.push([i === 0 ? title : (session.agents.get(id)?.type ?? ''), () => this.go({ level: 'room', project: place.project, session: place.session, path: place.path.slice(0, i + 1) })]);
    });
    const toCell = (desk: DeskView, gone = false): Cell => {
      const team = desk.members.reduce((sum, member) => sum + member.team, 0);
      // Whoever needs you takes a seat first.
      const seated = [...desk.members].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)).slice(0, 3);
      return {
        key: desk.key, title: desk.members.length === 1 ? desk.members[0]!.label : desk.type, status: desk.status, dark: false, tint: projectTint(world, place.project),
        detail: gone ? 'left the office' : desk.status === 'working' ? (desk.tool === 'Agent' ? 'waiting on team' : (desk.tool ? toolLabel(desk.tool) : 'thinking')) : MARKS[desk.status][1],
        people: gone ? [] : seated.map((member) => ({ id: member.id, type: desk.key === MAIN ? MAIN : desk.type, pose: pose(member) })),
        todos: desk.todos.map((todo) => todo.status),
        calls: desk.members.flatMap((member) => member.calls).map((call) => toolIcon(call.tool)),
        files: desk.members.reduce((sum, member) => sum + member.files.length, 0),
        warm: desk.members.some((member) => world.now - member.activeAt < WARM),
        ...(desk.members.length > 3 ? { extra: `+${desk.members.length - 3}` } : {}),
        ...(team > 0 ? { team } : {}),
      };
    };
    const inside = this.inside();
    if (inside) {
      const { desk, gone } = inside;
      crumbs.push([desk.type, () => this.go({ level: 'room', project: place.project, session: place.session, path: place.path, desk: place.desk! })]);
      if (place.member && desk.members[0]!.label !== desk.type) crumbs.push([desk.members[0]!.label, () => this.render()]);
      const cell = { ...toCell(desk, gone), key: 'inside' };
      const done = desk.todos.filter((todo) => todo.status === 'completed').length;
      const hints: Grid['hints'] = {
        board: desk.todos.length > 0 ? `To-do ${done}/${desk.todos.length}` : 'No to-do list',
        screen: 'What is running', laptop: 'What is running', books: 'Files touched', lamp: 'Status',
        person: desk.members.length > 1 ? 'Open their room' : 'Status',
      };
      return { grid: { id: `${place.session}/${place.path.join('/')}/${place.desk}/${place.member ?? ''}`, columns: 1, rows: 1, cells: [cell], inside: true, hints }, crumbs };
    }
    const desks = room(world, place.session, place.path.at(-1));
    const cells = desks.seated.map((desk) => desk && toCell(desk));
    return { grid: { id: `${place.session}/${place.path.join('/')}`, columns: 3, rows: 2, cells }, crumbs, ...more('agents', desks.overflow.map((desk) => desk.status)) };
  }
}
