// The desktop shell forbids generated code, which Pixi uses by default.
import 'pixi.js/unsafe-eval';
import { Application, Container, Graphics, Sprite, Text } from 'pixi.js';
import type { Status } from '../core/world';
import { loadArt, paintedRig, PAINTED_HEIGHT, texture } from './painted';
import { color, type Pose, type Rig } from './rig';

export interface Figure {
  type: string;
  pose: Pose;
}

/** One clickable place in the grid: an office, a team area or a desk. The scene draws all levels from this. */
export interface Cell {
  key: string;
  kind: 'office' | 'area' | 'desk';
  title: string;
  detail: string;
  status: Status;
  dark: boolean;
  /** Hue in degrees. */
  tint: number;
  figures: Figure[];
  /** Agents at this desk, when more than one. */
  count?: number;
  /** Agents below this one. Lights up the monitor. */
  team?: number;
}

/** Something passing between two desks: a task, a report, a file or a message. */
export interface Pass {
  from: string;
  to: string;
  kind: 'task' | 'report' | 'file' | 'message';
  text?: string;
}

const PASS_ICON: Record<Pass['kind'], string> = { task: '📋', report: '📄', file: '📁', message: '💬' };
const FLIGHT = 1.4;
const SPEECH = 2.8;
/** Seconds between two passes, so bubbles never sit on top of each other. */
const GAP = SPEECH + 0.5;

interface Flight {
  start: number;
  token: Container;
  bubble: Container;
  from: { x: number; y: number };
  to: { x: number; y: number };
}

export interface Grid {
  /** Changes when the user moves to another place, so nothing carries over. */
  id: string;
  columns: number;
  rows: number;
  cells: (Cell | undefined)[];
}

const STATUS: Record<Status, { fill: number; mark: string }> = {
  'needs-you': { fill: 0xffb020, mark: '' },
  failed: { fill: 0xe5484d, mark: '×' },
  working: { fill: 0x3e8bff, mark: '•••' },
  finished: { fill: 0x30a46c, mark: '✓' },
  idle: { fill: 0x6a6780, mark: '' },
};
const DARK = 0x191823;

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
const FRAME = 1000 / 30;

/**
 * Where desks stand in the painted room, as fractions of the scene: the main desk front and centre, helpers around it.
 * `y` is the floor line under the desk. Desks further back are drawn smaller.
 */
const ROOM_SPOTS: [x: number, y: number][] = [
  [0.5, 0.99], [0.2, 0.66], [0.8, 0.66], [0.5, 0.52], [0.1, 0.99], [0.9, 0.99], [0.3, 0.46], [0.7, 0.46],
];

/** The room card on office and team cells, in art units. Figures stand along its lower edge. */
const CARD = { x: -56, y: -58, width: 112, height: 84 };

function hand(): Graphics {
  const g = new Graphics();
  for (const [x, y] of [[-4.5, -6], [-1.7, -7.5], [1.1, -7], [3.9, -5]] as const) g.roundRect(x, y, 2.3, 9, 1.1);
  return g.roundRect(-4.5, -1, 10.7, 8, 4).roundRect(-7, -0.5, 3.5, 5, 1.7).fill(0x2a1a00);
}

class CellView {
  readonly view = new Container();
  private readonly art = new Container();
  private readonly title = new Text({ style: { fontFamily: FONT, fontSize: 12.5, fontWeight: '600', fill: 0xffffff } });
  private readonly detail = new Text({ style: { fontFamily: FONT, fontSize: 11, fontWeight: '600', fill: 0xf0ecfa, stroke: { color: DARK, width: 3, join: 'round' } } });
  private readonly tag = new Graphics();
  private readonly halo = new Graphics();
  private rigs: Rig[] = [];
  private badge: Container | undefined;
  private drawn = '';
  private cell: Cell | undefined;
  /** Where the floor under a desk sits, in art units, so desks stand just above the name tag. */
  private floor = 44;
  private size = { width: 0, height: 0 };

  constructor(onOpen: (cell: Cell) => void) {
    this.title.anchor.set(0.5, 0);
    this.detail.anchor.set(0.5, 0);
    this.view.addChild(this.halo, this.art, this.tag, this.title, this.detail);
    this.view.eventMode = 'static';
    this.view.on('pointertap', () => this.cell && onOpen(this.cell));
    this.view.on('pointerover', () => (this.halo.alpha = 1));
    this.view.on('pointerout', () => (this.halo.alpha = 0));
  }

  update(cell: Cell, width: number, height: number): void {
    this.cell = cell;
    this.size = { width, height };
    const look = JSON.stringify([cell, width, height]);
    if (look === this.drawn) return;
    this.drawn = look;

    const waits = cell.status === 'needs-you';
    this.halo.clear().roundRect(4, 4, width - 8, height - 8, 12).fill({ color: waits ? 0xffb020 : 0xffffff, alpha: waits ? 0.14 : 0.07 });
    this.halo.alpha = 0;
    this.view.cursor = 'pointer';

    this.fit(this.title, cell.title, width - 32);
    this.fit(this.detail, cell.detail, width - 16);
    this.title.position.set(width / 2, height - 40);
    this.detail.position.set(width / 2, height - 19);
    this.title.alpha = cell.dark ? 0.6 : 1;
    const pill = this.title.width + 20;
    this.tag.clear().roundRect((width - pill) / 2, height - 43, pill, 21, 10.5).fill({ color: DARK, alpha: 0.92 }).stroke({ color: waits ? 0xffb020 : 0x4a465e, width: 1 });

    this.art.removeChildren().forEach((child) => child.destroy({ children: true }));
    const scale = Math.min((width - 16) / 125, (height - 50) / 112);
    this.art.scale.set(scale);
    this.art.position.set(width / 2, 10 + 68 * scale);
    this.floor = Math.min((height - 46 - 10) / scale - 68, 70);
    this.draw(cell);
  }

  private fit(text: Text, words: string, width: number): void {
    text.text = words;
    if (text.width <= width) return;
    let end = Math.floor((words.length * width) / text.width);
    do text.text = `${words.slice(0, end--).trimEnd()}…`;
    while (text.width > width && end > 0);
  }

  private draw(cell: Cell): void {
    const h = cell.tint;
    const s = cell.dark ? 0.05 : 0.3;
    const l = cell.dark ? 0.2 : 0.62;
    if (cell.kind !== 'desk') this.art.addChild(this.card(cell, color(h, s, l)));

    this.rigs = cell.figures.map((figure) => {
      const rig = paintedRig(figure.type, cell.kind === 'desk');
      rig.pose(figure.pose);
      return rig;
    });
    const placed = this.rigs.map((rig, i) => {
      const spot = cell.kind === 'desk' ? { x: 0, y: this.floor + 30 } : { x: (i - (cell.figures.length - 1) / 2) * 27, y: CARD.y + CARD.height + 8 };
      rig.view.position.set(spot.x, spot.y);
      rig.view.scale.set((cell.kind === 'desk' ? 172 : 58) / PAINTED_HEIGHT);
      if (cell.dark) rig.view.alpha = 0.45;
      return rig.view;
    });
    this.art.addChild(...placed.sort((a, b) => a.y - b.y));

    const { fill, mark } = STATUS[cell.status];
    this.badge = new Container();
    const square = new Graphics();
    if (cell.status === 'needs-you') square.roundRect(-15, -15, 30, 30, 10).fill({ color: fill, alpha: 0.3 });
    square.roundRect(-11, -11, 22, 22, 7).fill(fill).stroke({ color: DARK, width: 2 });
    this.badge.addChild(square);
    if (cell.status === 'needs-you') this.badge.addChild(hand());
    else if (cell.status === 'idle') this.badge.addChild(new Graphics().circle(0, 0, 5.5).fill(0xffffff).circle(3, -2.5, 4.5).fill(fill));
    else {
      const sign = new Text({ text: mark, style: { fontFamily: FONT, fontSize: cell.status === 'working' ? 9 : 13, fontWeight: '700', fill: 0xffffff } });
      sign.anchor.set(0.5);
      this.badge.addChild(sign);
    }
    this.badge.position.set(48, -52);
    if (!cell.dark) this.art.addChild(this.badge);

    if (cell.count !== undefined) this.art.addChild(this.pill(`×${cell.count}`, -48, -52, 0x6b4bb8));
    if (cell.team) this.art.addChild(this.pill(`team ${cell.team}`, 30, 40, 0x8a5a12));
  }

  /** A small window into the painted room, framed in the project's colour. */
  private card(cell: Cell, frame: number): Container {
    const box = new Container();
    const room = new Sprite(texture('room'));
    room.scale.set(Math.max(CARD.width / room.texture.width, CARD.height / room.texture.height));
    room.position.set(CARD.x, CARD.y);
    const mask = new Graphics().roundRect(CARD.x, CARD.y, CARD.width, CARD.height, 10).fill(0xffffff);
    room.mask = mask;
    box.addChild(room, mask, new Graphics().roundRect(CARD.x, CARD.y, CARD.width, CARD.height, 10).stroke({ color: frame, width: 3 }));
    if (cell.dark) {
      room.alpha = 0.35;
      box.addChild(new Graphics().roundRect(CARD.x, CARD.y, CARD.width, CARD.height, 10).fill({ color: 0x0b0a14, alpha: 0.55 }));
    }
    return box;
  }

  private pill(words: string, x: number, y: number, fill: number): Container {
    const box = new Container();
    const text = new Text({ text: words, style: { fontFamily: FONT, fontSize: 11, fontWeight: '700', fill: 0xffffff } });
    text.anchor.set(0.5);
    box.addChild(new Graphics().roundRect(-text.width / 2 - 6, -9, text.width + 12, 18, 9).fill(fill).stroke({ color: DARK, width: 2 }), text);
    box.position.set(x, y);
    return box;
  }

  /** Roughly where the character's chest is, in scene coordinates. */
  middle(): { x: number; y: number } {
    return { x: this.view.x + this.size.width / 2, y: this.view.y + this.size.height * 0.42 };
  }

  move(time: number): void {
    for (const [i, rig] of this.rigs.entries()) rig.move(time === 0 ? 0 : time + i * 0.7);
    if (this.badge) this.badge.y = -52 - (this.cell?.status === 'needs-you' ? Math.abs(Math.sin(time * 4)) * 6 : 0);
  }
}

export class Scene {
  private readonly cells = new Map<string, CellView>();
  private readonly room = new Sprite();
  private readonly air = new Container();
  private flights: Flight[] = [];
  private nextStart = 0;
  /** Space on the right covered by the side panel. The room moves its desks out from under it. */
  private inset = 0;
  private grid: Grid | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly still = matchMedia('(prefers-reduced-motion: reduce)');

  private constructor(
    private readonly app: Application,
    private readonly host: HTMLElement,
    private readonly onOpen: (cell: Cell) => void,
  ) {
    this.room.texture = texture('room');
    app.stage.addChild(this.room);
    app.stage.addChild(this.air);
    app.stage.sortableChildren = true;
    this.room.zIndex = -1;
    this.air.zIndex = 2;
    new ResizeObserver(() => this.redraw()).observe(host);
  }

  static async create(host: HTMLElement, onOpen: (cell: Cell) => void): Promise<Scene> {
    const app = new Application();
    await loadArt();
    await app.init({ backgroundAlpha: 0, antialias: true, resolution: devicePixelRatio, autoDensity: true, autoStart: false, sharedTicker: false });
    host.append(app.canvas);
    return new Scene(app, host, onOpen);
  }

  show(grid: Grid): void {
    if (grid.id !== this.grid?.id) {
      for (const view of this.cells.values()) view.view.destroy({ children: true });
      this.cells.clear();
    }
    this.grid = grid;
    this.redraw();
  }

  setInset(pixels: number): void {
    if (pixels === this.inset) return;
    this.inset = pixels;
    this.redraw();
  }

  /** Shows each pass as a bubble over the sender and a token flying to the receiver. */
  play(passes: Pass[]): void {
    const grid = this.grid;
    if (!grid) return;
    const spot = (key: string) => this.cells.get(key)?.middle();
    const width = this.host.clientWidth / grid.columns;
    const height = this.host.clientHeight / grid.rows;
    for (const pass of passes.slice(-3)) {
      const from = spot(pass.from);
      const to = spot(pass.to);
      if (!from || !to) continue;
      const token = new Container();
      const icon = new Text({ text: PASS_ICON[pass.kind], style: { fontSize: 22 } });
      icon.anchor.set(0.5);
      token.addChild(new Graphics().circle(0, 0, 17).fill({ color: 0xffffff, alpha: 0.95 }).stroke({ color: DARK, width: 2 }), icon);
      const bubble = new Container();
      const words = new Text({
        text: pass.text ?? { task: 'New task', report: 'Done, here you go', file: 'Passing a file', message: 'Message' }[pass.kind],
        style: { fontFamily: FONT, fontSize: 12, fontWeight: '600', fill: DARK, wordWrap: true, wordWrapWidth: Math.max(110, width - 30) },
      });
      words.anchor.set(0.5, 1);
      const w = words.width + 18;
      const h = words.height + 12;
      bubble.addChild(
        new Graphics().roundRect(-w / 2, -h - 6, w, h, 10).fill(0xfffaf0).poly([-7, -7, 7, -7, 0, 2]).fill(0xfffaf0).stroke({ color: DARK, width: 1.5, alpha: 0.3 }),
        words,
      );
      words.y = -12;
      bubble.position.set(Math.min(Math.max(from.x, w / 2 + 4), this.host.clientWidth - w / 2 - 4), Math.max(from.y - height * 0.22, h + 10));
      this.air.addChild(token, bubble);
      const start = Math.max(performance.now() / 1000, this.nextStart);
      this.nextStart = start + GAP;
      this.flights.push({ start, token, bubble, from, to });
    }
    if (this.timer === undefined) this.frame();
  }

  private fly(time: number): void {
    this.flights = this.flights.filter((flight) => {
      const age = time - flight.start;
      const done = age > Math.max(FLIGHT, SPEECH) + 0.4;
      if (done) {
        flight.token.destroy({ children: true });
        flight.bubble.destroy({ children: true });
        return false;
      }
      const pop = Math.min(1, Math.max(0, age) * 5);
      flight.bubble.alpha = age < 0 ? 0 : Math.min(1, (SPEECH + 0.4 - age) * 3);
      flight.bubble.scale.set(0.6 + 0.4 * pop);
      const t = Math.min(1, Math.max(0, age / FLIGHT));
      const ease = t * t * (3 - 2 * t);
      flight.token.visible = age >= 0 && age < FLIGHT + 0.4;
      flight.token.position.set(
        flight.from.x + (flight.to.x - flight.from.x) * ease,
        flight.from.y + (flight.to.y - flight.from.y) * ease - Math.sin(Math.PI * t) * 60,
      );
      flight.token.scale.set(t >= 1 ? Math.max(0, 1 - (age - FLIGHT) * 2.5) : 1);
      flight.token.rotation = Math.sin(Math.PI * t) * 0.3;
      return true;
    });
  }

  /** Stops drawing. Used while only the strip is visible. */
  pause(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.grid = undefined;
    this.air.removeChildren().forEach((child) => child.destroy({ children: true }));
    this.flights = [];
    this.nextStart = 0;
  }

  private redraw(): void {
    const { grid } = this;
    const { clientWidth, clientHeight } = this.host;
    if (!grid || clientWidth === 0 || clientHeight === 0) return;
    if (this.app.renderer.width !== clientWidth * devicePixelRatio || this.app.renderer.height !== clientHeight * devicePixelRatio) {
      this.app.renderer.resize(clientWidth, clientHeight);
    }
    this.room.visible = grid.cells.some((cell) => cell?.kind === 'desk');
    const cover = Math.max(clientWidth / this.room.texture.width, clientHeight / this.room.texture.height);
    this.room.scale.set(cover);
    this.room.position.set((clientWidth - this.room.texture.width * cover) / 2, clientHeight - this.room.texture.height * cover);
    const inRoom = this.room.visible;
    const width = clientWidth / grid.columns;
    const height = clientHeight / grid.rows;
    const present = new Set(grid.cells.map((cell) => cell?.key));
    for (const [key, view] of this.cells) {
      if (present.has(key)) continue;
      view.view.destroy({ children: true });
      this.cells.delete(key);
    }
    grid.cells.forEach((cell, i) => {
      if (!cell) return;
      let view = this.cells.get(cell.key);
      if (!view) {
        view = new CellView(this.onOpen);
        this.cells.set(cell.key, view);
        this.app.stage.addChild(view.view);
      }
      if (inRoom) {
        const [x, y] = ROOM_SPOTS[i % ROOM_SPOTS.length]!;
        const free = clientWidth - this.inset;
        const w = Math.min(free * 0.3, clientHeight * 0.5) * (0.4 + 0.6 * y);
        const h = w * 0.95;
        view.view.position.set(x * free - w / 2, y * clientHeight - h);
        view.view.zIndex = y;
        view.update(cell, w, h);
      } else {
        view.view.position.set((i % grid.columns) * width, Math.floor(i / grid.columns) * height);
        view.view.zIndex = 0;
        view.update(cell, width, height);
      }
    });
    if (this.timer === undefined) this.frame();
  }

  private frame(): void {
    this.timer = undefined;
    const time = this.still.matches ? 0 : performance.now() / 1000;
    for (const view of this.cells.values()) view.move(time);
    this.fly(performance.now() / 1000);
    this.app.render();
    const moving = this.grid?.cells.some((cell) => cell && !cell.dark && cell.figures.length > 0);
    const busy = this.grid?.cells.some((cell) => cell && cell.status !== 'idle' && cell.status !== 'finished');
    if (this.flights.length > 0) this.timer = setTimeout(() => this.frame(), FRAME);
    else if (moving && !this.still.matches) this.timer = setTimeout(() => this.frame(), busy ? FRAME : FRAME * 4);
  }
}
