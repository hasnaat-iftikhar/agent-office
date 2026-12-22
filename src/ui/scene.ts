// The desktop shell forbids generated code, which Pixi uses by default.
import 'pixi.js/unsafe-eval';
import { Application, Container, Graphics, Rectangle, Text } from 'pixi.js';
import type { Status } from '../core/world';
import { chip, icon, loadArt, PIXEL_FONT, Room, ROOM, type Hotspot, type Icon, type Look, type RoomObject } from './pixel';
import { el } from './dom';
import { color } from './pose';
import { scale } from './scale';

/** One lit window: an office, a conversation or an agent's desk. The scene draws all levels from this. */
export interface Cell extends Omit<Look, 'empty'> {
  key: string;
  title: string;
  detail: string;
  dark: boolean;
  /** Hue in degrees. */
  tint: number;
  /** A tag in the corner: how many more are here than are drawn. */
  extra?: string;
  /** Agents below this one. */
  team?: number;
}

/** Something passing between two windows: a task, a report, a file or a message. */
export interface Pass {
  from: string;
  to: string;
  kind: 'task' | 'report' | 'file' | 'message';
  text?: string;
}

const PASS_ICON: Record<Pass['kind'], Icon> = { task: 'task', report: 'file', file: 'folder', message: 'bubble' };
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
  cells: (Cell | undefined)[];
  /** One room, filling the view, whose objects can be clicked. */
  inside?: boolean;
  /** What to say about each object on hover. */
  hints?: Partial<Record<RoomObject, string>>;
}

export interface Clicks {
  window(cell: Cell): void;
  object(object: RoomObject, id: string | undefined): void;
}

const BADGE: Partial<Record<Status, { fill: number; ink: number; icon: Icon }>> = {
  'needs-you': { fill: 0xffb020, ink: 0x2a1a00, icon: 'bang' },
  failed: { fill: 0xe5484d, ink: 0xffffff, icon: 'cross' },
  working: { fill: 0x3e8bff, ink: 0xffffff, icon: 'dots' },
  finished: { fill: 0x30a46c, ink: 0xffffff, icon: 'check' },
};

const WALL = { base: 0x1c1d21, line: 0x141518, frame: 0x08090b, trim: 0x4a4d55, ledge: 0x80838c, ledgeLight: 0xc3c6cd };
const PLATE = 40;
/** Wall around a room, across and down. */
const MARGIN = { x: 14, y: 10 };
/** This many rows always fit. More rows scroll. */
const ROWS = 2;
const EDGE = 3;
const BRICK = 12;
const FRAME = 1000 / 20;

const label = (size: number, fill: number) => new Text({ style: { fontFamily: PIXEL_FONT, fontSize: size, fill } });

class CellView {
  readonly view = new Container();
  private readonly frame = new Graphics();
  private readonly room = new Room();
  private readonly mask = new Graphics();
  private readonly glow = new Graphics();
  private readonly marks = new Container();
  private readonly hotspots = new Container();
  private readonly hint = new Container();
  private readonly title = label(17, 0xf4f2ec);
  private readonly detail = label(15, 0xb4b7c0);
  private badge: Container | undefined;
  private drawn = '';
  private cell: Cell | undefined;
  private inside = false;
  private badgeY = 0;
  height = 0;
  /** Where the person sits, in scene coordinates relative to this view. */
  private person = { x: 0, y: 0, top: 0 };

  constructor(private readonly clicks: Clicks) {
    this.title.anchor.set(0.5, 0);
    this.detail.anchor.set(0.5, 0);
    this.room.view.mask = this.mask;
    this.room.view.addChild(this.hotspots);
    this.view.addChild(this.frame, this.room.view, this.mask, this.glow, this.marks, this.hint, this.title, this.detail);
    this.view.on('pointertap', () => !this.inside && this.cell && clicks.window(this.cell));
    this.view.on('pointerover', () => (this.glow.alpha = this.inside ? 0 : 1));
    this.view.on('pointerout', () => (this.glow.alpha = 0));
  }

  update(cell: Cell | undefined, width: number, height: number, grid: Grid): void {
    this.cell = cell;
    this.inside = grid.inside === true;
    this.height = height;
    const look = JSON.stringify([cell, width, height, grid.hints]);
    if (look === this.drawn) return;
    this.drawn = look;

    // Every room keeps its whole picture. Space left over goes to the wall around it.
    const w = Math.round(Math.min(width - MARGIN.x, ((height - PLATE - MARGIN.y) * ROOM.width) / ROOM.height));
    const h = Math.round((w * ROOM.height) / ROOM.width);
    const x = Math.round((width - w) / 2);
    const y = Math.round((height - PLATE - h) / 2);
    const inner = { x: x + EDGE, y: y + EDGE, w: w - 2 * EDGE, h: h - 2 * EDGE };

    this.frame.clear();
    chip(this.frame, x - 2, y - 2, w + 4, h + 4, EDGE, WALL.trim);
    chip(this.frame, x, y, w, h, EDGE, WALL.frame);
    this.frame.rect(x - 4, y + h + 2, w + 8, 3).fill(WALL.ledge).rect(x - 4, y + h + 2, w + 8, 1).fill(WALL.ledgeLight).rect(x - 2, y + h + 5, w + 4, 2).fill(WALL.frame);
    this.mask.clear().rect(inner.x, inner.y, inner.w, inner.h).fill(0xffffff);

    // Covers the window. Rounding can leave a pixel over, which comes off the side away from the desk.
    const scale = Math.max(inner.w / ROOM.inner.width, inner.h / ROOM.inner.height);
    const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
    const left = clamp(inner.x + inner.w / 2 - ROOM.focus * scale, inner.x + inner.w - (ROOM.inner.x + ROOM.inner.width) * scale, inner.x - ROOM.inner.x * scale);
    const top = clamp(inner.y + inner.h / 2 - ROOM.middle * scale, inner.y + inner.h - (ROOM.inner.y + ROOM.inner.height) * scale, inner.y - ROOM.inner.y * scale);
    this.room.view.scale.set(scale);
    this.room.view.position.set(left, top);
    this.person = { x: left + 160 * scale, y: top + 180 * scale, top: top + 130 * scale };

    const spots = this.room.set({
      people: cell?.people ?? [],
      todos: cell?.todos ?? [],
      calls: cell?.calls ?? [],
      files: cell?.files ?? 0,
      status: cell?.status ?? 'idle',
      warm: cell?.warm ?? false,
      empty: !cell || (cell.dark && cell.people.length === 0),
    });
    this.room.view.alpha = cell?.dark && cell.people.length > 0 ? 0.6 : 1;

    this.view.eventMode = cell && !this.inside ? 'static' : 'passive';
    this.view.cursor = cell && !this.inside ? 'pointer' : 'default';
    const waits = cell?.status === 'needs-you';
    this.glow.clear().rect(inner.x, inner.y, inner.w, inner.h).fill({ color: waits ? 0xffb020 : 0xffffff, alpha: waits ? 0.14 : 0.07 });
    this.glow.alpha = 0;
    this.buildHotspots(this.inside && cell ? spots : [], grid.hints ?? {}, { x: left, y: top, scale });

    this.fit(this.title, cell?.title ?? 'Empty', width - 24);
    this.fit(this.detail, cell?.detail ?? '', width - 10);
    this.title.position.set(Math.round(width / 2) + (cell ? 6 : 0), y + h + 7);
    this.detail.position.set(Math.round(width / 2), y + h + 24);
    this.title.alpha = !cell || cell.dark ? 0.5 : 1;
    this.detail.alpha = cell?.dark ? 0.6 : 1;
    if (cell) this.frame.rect(Math.round(width / 2 - this.title.width / 2) - 5, y + h + 13, 6, 6).fill(color(cell.tint, 0.65, cell.dark ? 0.35 : 0.65));

    this.marks.removeChildren().forEach((child) => child.destroy({ children: true }));
    this.badge = undefined;
    if (!cell) return;
    const badge = cell.dark ? undefined : BADGE[cell.status];
    if (badge) {
      const art = new Graphics();
      chip(art, -12, -12, 24, 24, EDGE, WALL.frame);
      chip(art, -10, -10, 20, 20, 2, badge.fill);
      icon(art, badge.icon, 0, 0, 2, badge.ink);
      this.badge = art;
      this.badgeY = inner.y + 14;
      art.position.set(inner.x + inner.w - 14, this.badgeY);
      this.marks.addChild(art);
    }
    if (cell.extra) this.marks.addChild(this.pill(cell.extra, inner.x + 4, inner.y + 4));
    if (cell.team) {
      const team = this.pill(`team ${cell.team}`, 0, inner.y + inner.h - 22);
      team.x = inner.x + inner.w - team.width - 4;
      this.marks.addChild(team);
    }
  }

  private buildHotspots(spots: Hotspot[], hints: Partial<Record<RoomObject, string>>, room: { x: number; y: number; scale: number }): void {
    this.hotspots.removeChildren().forEach((child) => child.destroy({ children: true }));
    this.hint.removeChildren().forEach((child) => child.destroy({ children: true }));
    for (const spot of spots) {
      const area = new Graphics().rect(spot.x, spot.y, spot.width, spot.height).fill({ color: 0xffffff, alpha: 0.12 });
      area.alpha = 0;
      area.hitArea = new Rectangle(spot.x, spot.y, spot.width, spot.height);
      area.eventMode = 'static';
      area.cursor = 'pointer';
      area.on('pointertap', () => this.clicks.object(spot.object, spot.id));
      area.on('pointerover', () => {
        area.alpha = 1;
        const words = hints[spot.object];
        if (!words) return;
        const tip = this.pill(words, 0, 0);
        tip.position.set(Math.round(room.x + (spot.x + spot.width / 2) * room.scale - tip.width / 2), Math.round(room.y + spot.y * room.scale - 22));
        this.hint.addChild(tip);
      });
      area.on('pointerout', () => {
        area.alpha = 0;
        this.hint.removeChildren().forEach((child) => child.destroy({ children: true }));
      });
      this.hotspots.addChild(area);
    }
  }

  private fit(text: Text, words: string, width: number): void {
    text.text = words;
    if (text.width <= width) return;
    let end = Math.floor((words.length * width) / text.width);
    do text.text = `${words.slice(0, end--).trimEnd()}…`;
    while (text.width > width && end > 0);
  }

  private pill(words: string, x: number, y: number): Container {
    const box = new Container();
    const text = label(15, 0xf4f2ec);
    text.text = words;
    text.position.set(6, 1);
    const back = new Graphics();
    chip(back, -2, -2, Math.round(text.width) + 16, 22, 2, WALL.ledge);
    chip(back, 0, 0, Math.round(text.width) + 12, 18, 2, WALL.frame);
    box.addChild(back, text);
    box.position.set(x, y);
    return box;
  }

  /** Where bubbles start and tokens land, in scene coordinates. */
  middle(): { x: number; y: number; top: number } {
    return { x: this.view.x + this.person.x, y: this.view.y + this.person.y, top: this.view.y + this.person.top };
  }

  move(time: number): void {
    this.room.move(time);
    if (this.badge) this.badge.y = this.badgeY + (this.cell?.status === 'needs-you' && Math.floor(time * 4) % 2 === 1 ? -3 : 0);
  }
}

export class Scene {
  private readonly cells = new Map<string, CellView>();
  private readonly wall = new Graphics();
  private readonly windows = new Container();
  private readonly air = new Container();
  /** An unseen button over each window, so the keyboard and screen readers can use the canvas. */
  private readonly keys = el('div', { class: 'keys' });
  /** As tall as all the rows. The canvas stays in view while this scrolls, and draws what should be there. */
  private readonly sheet = el('div', { class: 'sheet' });
  /** The window last focused or clicked in each place, by grid. */
  private readonly focused = new Map<string, string>();
  /** How far each place was scrolled, by grid. */
  private readonly scrolled = new Map<string, number>();
  private flights: Flight[] = [];
  private nextStart = 0;
  /** Space on the right covered by the card. The windows move out from under it. */
  private inset = 0;
  /** The size and resolution the canvas has now. */
  private canvas = '';
  private grid: Grid | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly clicks: Clicks;
  private readonly still = matchMedia('(prefers-reduced-motion: reduce)');

  private constructor(
    private readonly app: Application,
    private readonly host: HTMLElement,
    clicks: Clicks,
  ) {
    this.clicks = {
      ...clicks,
      window: (cell) => {
        if (this.grid) this.focused.set(this.grid.id, cell.key);
        clicks.window(cell);
      },
    };
    app.stage.addChild(this.wall, this.windows, this.air);
    this.sheet.append(app.canvas, this.keys);
    host.append(this.sheet);
    host.addEventListener('scroll', () => this.scroll());
    new ResizeObserver(() => this.redraw()).observe(host);
  }

  static async create(host: HTMLElement, clicks: Clicks): Promise<Scene> {
    const app = new Application();
    await loadArt();
    await app.init({ backgroundAlpha: 0, antialias: false, resolution: devicePixelRatio, autoStart: false, sharedTicker: false });
    return new Scene(app, host, clicks);
  }

  show(grid: Grid): void {
    const moved = grid.id !== this.grid?.id;
    const top = this.scrolled.get(grid.id) ?? 0;
    if (moved) {
      this.clear();
      this.land();
      this.keys.replaceChildren();
    }
    this.grid = grid;
    this.redraw();
    if (moved) this.host.scrollTop = top * scale();
  }

  /** Slides everything drawn to where the page is scrolled, and skips the rooms out of view. */
  private scroll(): void {
    if (!this.grid) return;
    const { height } = this.size();
    const scrollTop = this.host.scrollTop / scale();
    this.scrolled.set(this.grid.id, scrollTop);
    this.windows.y = this.air.y = -scrollTop;
    this.wall.y = -(scrollTop % (2 * BRICK));
    for (const cell of this.cells.values()) cell.view.visible = cell.view.y < scrollTop + height && cell.view.y + cell.height > scrollTop;
    this.app.render();
  }

  /** Moves the keyboard focus by columns and rows, past empty windows. Without a focused window it goes to the last one used here. */
  step(across = 0, down = 0): void {
    const { grid } = this;
    if (!grid || grid.inside) return;
    const buttons = [...this.keys.children] as HTMLButtonElement[];
    const usable = (i: number) => buttons[i] !== undefined && !buttons[i].disabled;
    let at = buttons.findIndex((button) => button === document.activeElement);
    if (at < 0) {
      at = grid.cells.findIndex((cell) => cell && cell.key === this.focused.get(grid.id));
      buttons[usable(at) ? at : buttons.findIndex((_, i) => usable(i))]?.focus();
      return;
    }
    const row = Math.floor(at / grid.columns);
    do {
      at += across + down * grid.columns;
      if (across !== 0 && Math.floor(at / grid.columns) !== row) return;
    } while (at >= 0 && at < buttons.length && !usable(at));
    if (usable(at)) buttons[at]!.focus();
  }

  private placeKeys(grid: Grid, width: number, height: number): void {
    const count = grid.inside ? 0 : this.places(grid);
    while (this.keys.children.length > count) this.keys.lastElementChild!.remove();
    for (let i = 0; i < count; i += 1) {
      const cell = grid.cells[i];
      const button = (this.keys.children[i] ?? this.keys.appendChild(el('button'))) as HTMLButtonElement;
      button.disabled = !cell;
      button.ariaLabel = cell ? `${cell.title}, ${cell.detail}` : 'Empty';
      button.onclick = cell ? () => this.clicks.window(cell) : null;
      button.onfocus = cell ? () => this.focused.set(grid.id, cell.key) : null;
      const css = (length: number) => `${length * scale()}px`;
      Object.assign(button.style, { left: css((i % grid.columns) * width), top: css(Math.floor(i / grid.columns) * height), width: css(width), height: css(height) });
    }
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
    const view = this.size();
    const width = (view.width - this.inset) / grid.columns;
    for (const pass of passes.slice(-3)) {
      const from = spot(pass.from);
      const to = spot(pass.to);
      if (!from || !to) continue;
      const token = new Container();
      const card = new Graphics();
      chip(card, -15, -14, 30, 28, EDGE, WALL.frame);
      chip(card, -13, -12, 26, 24, 2, 0xf4f2ec);
      icon(card, PASS_ICON[pass.kind], 0, 0, 2, 0x22242a);
      token.addChild(card);
      const bubble = new Container();
      const words = label(16, 0x15161a);
      words.style.wordWrap = true;
      words.style.wordWrapWidth = Math.max(120, width - 30);
      words.text = pass.text ?? { task: 'New task', report: 'Done, here you go', file: 'Passing a file', message: 'Message' }[pass.kind];
      words.anchor.set(0.5, 1);
      const w = Math.round(words.width) + 18;
      const h = Math.round(words.height) + 10;
      const back = new Graphics();
      chip(back, -w / 2 - 2, -h - 8, w + 4, h + 4, EDGE, WALL.frame);
      chip(back, -w / 2, -h - 6, w, h, 2, 0xf4f2ec);
      back.rect(-6, -6, 12, 3).rect(-3, -3, 6, 3).fill(0xf4f2ec);
      bubble.addChild(back, words);
      words.y = -11;
      const right = view.width - this.inset;
      bubble.position.set(Math.round(Math.min(Math.max(from.x, w / 2 + 4), right - w / 2 - 4)), Math.round(Math.max(from.top, h + 12)));
      bubble.alpha = 0;
      token.visible = false;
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
      flight.bubble.alpha = age < 0 ? 0 : Math.min(1, (SPEECH + 0.4 - age) * 3);
      const t = Math.min(1, Math.max(0, age / FLIGHT));
      const ease = t * t * (3 - 2 * t);
      flight.token.visible = age >= 0 && age < FLIGHT + 0.2;
      flight.token.position.set(
        Math.round((flight.from.x + (flight.to.x - flight.from.x) * ease) / EDGE) * EDGE,
        Math.round((flight.from.y + (flight.to.y - flight.from.y) * ease - Math.sin(Math.PI * t) * 60) / EDGE) * EDGE,
      );
      return true;
    });
  }

  /** Stops drawing. Used while only the strip is visible. */
  pause(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.grid = undefined;
    this.land();
  }

  /** Drops everything in the air. */
  private land(): void {
    this.air.removeChildren().forEach((child) => child.destroy({ children: true }));
    this.flights = [];
    this.nextStart = 0;
  }

  private clear(): void {
    for (const view of this.cells.values()) view.view.destroy({ children: true });
    this.cells.clear();
  }

  /** The room there is to draw in, before scaling. */
  private size(): { width: number; height: number } {
    return { width: this.host.clientWidth / scale(), height: this.host.clientHeight / scale() };
  }

  /** Whole rows, so the last one has no gap. */
  private places(grid: Grid): number {
    return grid.inside ? 1 : Math.max(ROWS, Math.ceil(grid.cells.length / grid.columns)) * grid.columns;
  }

  private redraw(): void {
    const { grid } = this;
    if (!grid) return;
    const rows = this.places(grid) / grid.columns;
    this.host.classList.toggle('long', rows > ROWS);
    const view = this.size();
    if (view.width === 0 || view.height === 0) return;
    const resolution = devicePixelRatio * scale();
    const canvas = `${view.width} ${view.height} ${resolution}`;
    if (canvas !== this.canvas) {
      this.canvas = canvas;
      this.app.renderer.resize(view.width, view.height, resolution);
      Object.assign(this.app.canvas.style, { width: `${this.host.clientWidth}px`, height: `${this.host.clientHeight}px` });
    }
    this.wall.clear().rect(0, 0, view.width, view.height + 2 * BRICK).fill(WALL.base);
    // Brick courses, so the space around the windows reads as a building. Two extra ones cover scrolling.
    for (let y = 0; y < view.height + 2 * BRICK; y += BRICK) {
      this.wall.rect(0, y, view.width, 1);
      for (let x = (y / BRICK) % 2 === 0 ? 0 : 18; x < view.width; x += 36) this.wall.rect(x, y, 1, BRICK);
    }
    this.wall.fill(WALL.line);

    const width = Math.floor((view.width - this.inset) / grid.columns);
    // Rows sit under each other from the top, no taller than a whole room needs.
    const height = grid.inside ? view.height : Math.min(Math.floor(view.height / ROWS), Math.ceil(((width - MARGIN.x) * ROOM.height) / ROOM.width) + PLATE + MARGIN.y);
    this.sheet.style.height = `${Math.max(view.height, rows * height) * scale()}px`;
    this.placeKeys(grid, width, height);
    const places = Array.from({ length: this.places(grid) }, (_, i) => ({ cell: grid.cells[i], key: grid.cells[i]?.key ?? `empty ${i}`, i }));
    const present = new Set(places.map((place) => place.key));
    for (const [key, room] of this.cells) {
      if (present.has(key)) continue;
      room.view.destroy({ children: true });
      this.cells.delete(key);
    }
    for (const { cell, key, i } of places) {
      let room = this.cells.get(key);
      if (!room) {
        room = new CellView(this.clicks);
        this.cells.set(key, room);
        this.windows.addChild(room.view);
      }
      room.view.position.set((i % grid.columns) * width, Math.floor(i / grid.columns) * height);
      room.update(cell, width, height, grid);
    }
    this.scroll();
    if (this.timer === undefined) this.frame();
  }

  private frame(): void {
    this.timer = undefined;
    const time = this.still.matches ? 0 : performance.now() / 1000;
    for (const view of this.cells.values()) if (view.view.visible) view.move(time);
    this.fly(performance.now() / 1000);
    this.app.render();
    if (this.flights.length > 0 || !this.still.matches) this.timer = setTimeout(() => this.frame(), FRAME);
  }
}
