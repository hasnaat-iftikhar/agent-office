import type { Shell, UiSettings } from '../shell';
import type { Signal } from '../core/signals';
import { building, moments, office, projectTint, room, strip, waiting, type SessionView, type WaitingView } from '../core/view';
import { advance, apply, createWorld, MAIN, markSeen, type Activity, type Status, type World } from '../core/world';
import { demo } from '../sim/scenarios';
import { el } from './dom';
import type { Pose } from './rig';
import { Scene, type Cell, type Grid } from './scene';

type Place =
  | { level: 'building' }
  | { level: 'office'; project: string }
  /** `path` starts with the main agent and ends with the owner of the open room. */
  | { level: 'room'; project: string; session: string; path: string[] };

type Panel = { kind: 'waiting'; key: string } | { kind: 'list'; title: string; items: () => ListItem[] } | { kind: 'setup'; copied: boolean };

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
  private demoSignals: Signal[] = [];
  private queued = false;

  private readonly stripView = el('div', { class: 'strip', drag: true });
  private readonly crumbs = el('nav', { class: 'crumbs', drag: true });
  private readonly tools = el('div');
  private readonly host = el('div', { class: 'scene' });
  private readonly empty = el('div', { class: 'empty' });
  private readonly footer = el('footer');
  private readonly panelView = el('section', { class: 'panel' });
  private readonly officeView = el('main', { class: 'office' }, el('header', { drag: true }, this.crumbs, this.tools), this.host, this.footer, this.panelView);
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
      this.panel = { kind: 'setup', copied: false };
      this.settings.mode = 'office';
    }

    this.setMode(this.settings.mode);
    await this.shell.listen(
      (signal) => this.receive(signal),
      (item) => {
        if (item === 'switch') this.setMode(this.settings.mode === 'strip' ? 'office' : 'strip');
        else if (item === 'private') this.togglePrivate();
        else {
          this.panel = { kind: 'setup', copied: false };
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
      this.panel = undefined;
      this.follow = true;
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
    this.panel = undefined;
    this.follow = false;
    if (place.level === 'room') markSeen(this.world, place.session);
    this.render();
  }

  private jump(view: WaitingView): void {
    if (this.settings.mode === 'strip') this.setMode('office');
    this.go({ level: 'room', project: view.projectKey, session: view.sessionId, path: view.path });
    this.panel = { kind: 'waiting', key: waitingKey(view) };
    this.render();
  }

  private openCell(cell: Cell): void {
    const { place } = this;
    if (place.level === 'building') this.go({ level: 'office', project: cell.key });
    else if (place.level === 'office') this.go({ level: 'room', project: place.project, session: cell.key, path: [MAIN] });
    else this.openDesk(place, cell.key);
  }

  private openDesk(place: Extract<Place, { level: 'room' }>, key: string): void {
    const find = () => {
      const { seated, overflow } = room(this.world, place.session, place.path.at(-1));
      return [...seated, ...overflow].find((desk) => desk?.key === key);
    };
    const desk = find();
    if (!desk) return;
    const enter = (id: string) => this.go({ ...place, path: [...place.path, id] });
    const direct = waiting(this.world).find((view) => view.sessionId === place.session && desk.members.some((m) => m.id === view.agentId));
    const teams = desk.members.filter((member) => member.team > 0);
    if (direct) this.panel = { kind: 'waiting', key: waitingKey(direct) };
    else if (desk.members.length === 1 && teams[0]) return enter(teams[0].id);
    else {
      this.panel = {
        kind: 'list',
        title: desk.type,
        items: () =>
          (find()?.members ?? []).map((member) => ({
            status: member.status,
            label: member.description ?? MARKS[member.status][1],
            ...(member.team > 0 ? { detail: `team of ${member.team}`, open: () => enter(member.id) } : {}),
          })),
      };
    }
    this.render();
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
        if (missing > 0) this.place = { ...place, path: place.path.slice(0, missing) };
      }
    }
    if (this.place.level === 'office') {
      const project = this.world.projects.get(this.place.project);
      if (!project || project.hidden) this.place = { level: 'building' };
    }
    if (this.follow) {
      const { seated, overflow } = building(this.world);
      const lit = [...seated, ...overflow].filter((each) => each && !each.dark);
      this.place = lit.length === 1 ? { level: 'office', project: lit[0]!.key } : { level: 'building' };
    }
    if (this.panel?.kind === 'waiting') {
      const { key } = this.panel;
      if (!waiting(this.world).some((view) => waitingKey(view) === key)) this.panel = undefined;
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
    const current = this.panel?.kind === 'waiting' ? waits.find((view) => waitingKey(view) === (this.panel as { key: string }).key) : undefined;
    const project = this.place.level === 'office' ? this.place.project : undefined;
    const isEmpty = grid.cells.every((cell) => !cell);
    if (
      !this.changed([
        grid.id, crumbs.map(([label]) => label), overflow, waits.map(waitingKey), this.panel, items, isEmpty, this.settings,
        current && ago(this.world.now - current.since),
      ])
    )
      return;

    this.crumbs.replaceChildren(
      ...crumbs.flatMap(([label, open], i) => [...(i > 0 ? [el('span', {}, '>')] : []), el('button', { title: label, onClick: open }, label)]),
    );
    this.tools.replaceChildren(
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

    this.renderPanel(items, current);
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

  private renderPanel(items: ListItem[], current: WaitingView | undefined): void {
    const { panel } = this;
    const close = el('button', { onClick: () => { this.panel = undefined; this.render(); } }, 'Close');
    this.panelView.hidden = !panel;
    if (panel?.kind === 'list') {
      this.panelView.replaceChildren(
        el('h2', {}, panel.title),
        el('ul', {}, ...items.map((item) => el('li', {}, el('button', item.open ? { onClick: item.open } : {}, icon(item.status), item.label, item.detail ? el('small', {}, item.detail) : undefined)))),
        el('div', { class: 'row' }, close),
      );
    } else if (panel?.kind === 'waiting' && current) {
      this.panelView.replaceChildren(
        el('h2', {}, `${current.agent} needs ${current.reason}`),
        el('p', {}, `Waiting for ${ago(this.world.now - current.since)}. Answer in the Claude Code window for “${current.session}” in ${current.project}.`),
        el('div', { class: 'row' }, close),
      );
    } else if (panel?.kind === 'setup') {
      const copy = async () => {
        await navigator.clipboard.writeText(await this.shell.snippet());
        this.panel = { kind: 'setup', copied: true };
        this.render();
      };
      this.panelView.replaceChildren(
        el('h2', {}, this.settings.setupDone ? 'Hooks' : 'This is a demo. Connect your own agents:'),
        el('p', {}, panel.copied ? 'Copied. Add it to ~/.claude/settings.json, next to any hooks you already have. This closes when Claude Code sends its first event.' : 'Copy the hooks and add them to ~/.claude/settings.json.'),
        el('div', { class: 'row' }, close, el('button', { class: 'primary', onClick: () => void copy() }, panel.copied ? 'Copy again' : 'Copy hooks')),
      );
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
          key: view.key, kind: 'office', title: view.label, status: view.status, dark: view.dark, tint: view.tint,
          detail: view.dark ? 'lights off' : `${view.sessions.length} ${view.sessions.length === 1 ? 'conversation' : 'conversations'}`,
          figures: view.sessions.slice(0, 4).map((session) => ({ type: MAIN, pose: sessionPose(session) })),
        });
      return { grid: { id: 'building', columns: 3, rows: 2, cells }, crumbs, ...more('more', overflow.map((view) => view.status)) };
    }

    const label = [...building(world).seated, ...building(world).overflow].find((view) => view?.key === place.project)?.label ?? '';
    crumbs.push([label, () => this.go({ level: 'office', project: place.project })]);
    const { seated, overflow } = office(world, place.project);
    if (place.level === 'office') {
      const cells = seated.map((view): Cell | undefined =>
        view && {
          key: view.id, kind: 'area', title: view.title, detail: view.detail, status: view.status, dark: view.dim, tint: projectTint(world, place.project),
          figures: view.agents.slice(0, 4).map((agent) => ({ type: agent.type, pose: pose(agent) })),
        });
      return { grid: { id: place.project, columns: 2, rows: 2, cells }, crumbs, ...more('conversations', overflow.map((view) => view.status)) };
    }

    const session = world.sessions.get(place.session)!;
    const title = [...seated, ...overflow].find((view) => view?.id === place.session)?.title ?? '';
    place.path.forEach((id, i) => {
      crumbs.push([i === 0 ? title : (session.agents.get(id)?.type ?? ''), () => this.go({ ...place, path: place.path.slice(0, i + 1) })]);
    });
    const desks = room(world, place.session, place.path.at(-1));
    const cells = desks.seated.map((desk): Cell | undefined => {
      if (!desk) return undefined;
      const team = desk.members.reduce((sum, member) => sum + member.team, 0);
      return {
        key: desk.key, kind: 'desk', title: desk.type, status: desk.status, dark: false, tint: projectTint(world, place.project),
        detail: desk.status === 'working' ? (desk.tool === 'Agent' ? 'waiting on team' : (desk.tool ?? 'thinking')) : MARKS[desk.status][1],
        figures: [{ type: desk.key === MAIN ? MAIN : desk.type, pose: pose(desk) }],
        ...(desk.members.length > 1 ? { count: desk.members.length } : {}),
        ...(team > 0 ? { team } : {}),
      };
    });
    return { grid: { id: `${place.session}/${place.path.join('/')}`, columns: 4, rows: 2, cells }, crumbs, ...more('agents', desks.overflow.map((desk) => desk.status)) };
  }
}
