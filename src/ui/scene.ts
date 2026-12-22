// The desktop shell forbids generated code, which Pixi uses by default.
import 'pixi.js/unsafe-eval';
import { Application, Container, Graphics, Text } from 'pixi.js';
import type { Status } from '../core/world';
import { boxRig, color, type Pose, type Rig } from './rig';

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

/** Turns floor coordinates into screen coordinates, seen from above at an angle. */
const iso = (x: number, y: number, z = 0) => ({ x: (x - y) * 0.866, y: (x + y) * 0.5 - z });

function slab(g: Graphics, x: number, y: number, w: number, d: number, h: number, z: number, top: number, left: number, right: number): void {
  const face = (points: [number, number, number][], fill: number) => {
    g.poly(points.flatMap(([px, py, pz]) => Object.values(iso(px, py, pz)))).fill(fill);
  };
  face([[x, y, z + h], [x + w, y, z + h], [x + w, y + d, z + h], [x, y + d, z + h]], top);
  face([[x, y + d, z + h], [x + w, y + d, z + h], [x + w, y + d, z], [x, y + d, z]], left);
  face([[x + w, y, z + h], [x + w, y + d, z + h], [x + w, y + d, z], [x + w, y, z]], right);
}

const FIGURE_SPOTS: Record<Cell['kind'], [number, number][]> = {
  office: [[-20, 14], [16, -18], [22, 20], [-22, -22]],
  area: [[-14, 16], [18, -16], [22, 22], [-20, -20]],
  desk: [[-15, -15]],
};

function hand(): Graphics {
  const g = new Graphics();
  for (const [x, y] of [[-4.5, -6], [-1.7, -7.5], [1.1, -7], [3.9, -5]] as const) g.roundRect(x, y, 2.3, 9, 1.1);
  return g.roundRect(-4.5, -1, 10.7, 8, 4).roundRect(-7, -0.5, 3.5, 5, 1.7).fill(0x2a1a00);
}

class CellView {
  readonly view = new Container();
  private readonly art = new Container();
  private readonly title = new Text({ style: { fontFamily: FONT, fontSize: 12.5, fontWeight: '600', fill: 0xffffff } });
  private readonly detail = new Text({ style: { fontFamily: FONT, fontSize: 11, fill: 0xbdb8d0 } });
  private readonly tag = new Graphics();
  private readonly halo = new Graphics();
  private rigs: Rig[] = [];
  private badge: Container | undefined;
  private drawn = '';
  private cell: Cell | undefined;

  constructor(onOpen: (cell: Cell) => void) {
    this.title.anchor.set(0.5, 0);
    this.detail.anchor.set(0.5, 0);
    this.view.addChild(this.halo, this.art, this.tag, this.title, this.detail);
    this.view.eventMode = 'static';
    this.view.on('pointertap', () => this.cell && onOpen(this.cell));
    this.view.on('pointerover', () => (this.halo.alpha = 1));
    this.view.on('pointerout', () => (this.halo.alpha = this.cell?.status === 'needs-you' ? 1 : 0));
  }

  update(cell: Cell, width: number, height: number): void {
    this.cell = cell;
    const look = JSON.stringify([cell, width, height]);
    if (look === this.drawn) return;
    this.drawn = look;

    const waits = cell.status === 'needs-you';
    this.halo.clear().roundRect(4, 4, width - 8, height - 8, 12).fill({ color: waits ? 0xffb020 : 0xffffff, alpha: waits ? 0.13 : 0.06 });
    if (waits) this.halo.roundRect(4, 4, width - 8, height - 8, 12).stroke({ color: 0xffb020, width: 1.5 });
    this.halo.alpha = waits ? 1 : 0;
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
    const g = new Graphics();
    const half = 36;
    slab(g, -half, -half, half * 2, half * 2, 5, -5, color(h, s, l), color(h, s, l * 0.7), color(h, s, l * 0.55));
    if (cell.kind === 'office') {
      slab(g, -half, -half, half * 2, 3, 30, 0, color(h, s, l * 1.15), color(h, s, l * 0.95), color(h, s, l * 0.7));
      slab(g, -half, -half + 3, 3, half * 2 - 3, 30, 0, color(h, s, l * 1.15), color(h, s, l * 0.85), color(h, s, l * 0.8));
    }
    this.art.addChild(g);

    this.rigs = cell.figures.map((figure) => {
      const rig = boxRig(figure.type);
      rig.pose(figure.pose);
      return rig;
    });
    const placed = this.rigs.map((rig, i) => {
      const spot = iso(...FIGURE_SPOTS[cell.kind][i]!);
      rig.view.position.set(spot.x, spot.y);
      rig.view.scale.set(cell.kind === 'desk' ? 1.25 : 0.85);
      return rig.view;
    });
    this.art.addChild(...placed.sort((a, b) => a.y - b.y));
    if (cell.kind === 'desk') this.art.addChild(this.desk(cell));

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

  private desk(cell: Cell): Graphics {
    const g = new Graphics();
    slab(g, -14, 2, 40, 18, 3, 14, 0xc79a6b, 0x9c7449, 0x835f3a);
    slab(g, -12, 4, 3, 14, 14, 0, 0x835f3a, 0x835f3a, 0x6d4e2e);
    slab(g, 21, 4, 3, 14, 14, 0, 0x835f3a, 0x835f3a, 0x6d4e2e);
    const lit = cell.team ? 0x7ef0c5 : cell.figures[0]?.pose === 'tool' ? 0x8fc7ff : cell.status === 'failed' ? 0xe5484d : 0x2a3048;
    slab(g, -2, 9, 18, 2.5, 13, 18, 0x4a5270, lit, 0x31384f);
    return g;
  }

  private pill(words: string, x: number, y: number, fill: number): Container {
    const box = new Container();
    const text = new Text({ text: words, style: { fontFamily: FONT, fontSize: 11, fontWeight: '700', fill: 0xffffff } });
    text.anchor.set(0.5);
    box.addChild(new Graphics().roundRect(-text.width / 2 - 6, -9, text.width + 12, 18, 9).fill(fill).stroke({ color: DARK, width: 2 }), text);
    box.position.set(x, y);
    return box;
  }

  move(time: number): void {
    for (const [i, rig] of this.rigs.entries()) rig.move(time === 0 ? 0 : time + i * 0.7);
    if (this.badge) this.badge.y = -52 - (this.cell?.status === 'needs-you' ? Math.abs(Math.sin(time * 4)) * 6 : 0);
  }
}

export class Scene {
  private readonly cells = new Map<string, CellView>();
  private grid: Grid | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly still = matchMedia('(prefers-reduced-motion: reduce)');

  private constructor(
    private readonly app: Application,
    private readonly host: HTMLElement,
    private readonly onOpen: (cell: Cell) => void,
  ) {
    new ResizeObserver(() => this.redraw()).observe(host);
  }

  static async create(host: HTMLElement, onOpen: (cell: Cell) => void): Promise<Scene> {
    const app = new Application();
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

  /** Stops drawing. Used while only the strip is visible. */
  pause(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.grid = undefined;
  }

  private redraw(): void {
    const { grid } = this;
    const { clientWidth, clientHeight } = this.host;
    if (!grid || clientWidth === 0 || clientHeight === 0) return;
    if (this.app.renderer.width !== clientWidth * devicePixelRatio || this.app.renderer.height !== clientHeight * devicePixelRatio) {
      this.app.renderer.resize(clientWidth, clientHeight);
    }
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
      view.view.position.set((i % grid.columns) * width, Math.floor(i / grid.columns) * height);
      view.update(cell, width, height);
    });
    if (this.timer === undefined) this.frame();
  }

  private frame(): void {
    this.timer = undefined;
    const time = this.still.matches ? 0 : performance.now() / 1000;
    for (const view of this.cells.values()) view.move(time);
    this.app.render();
    const moving = this.grid?.cells.some((cell) => cell && !cell.dark && cell.figures.length > 0);
    const busy = this.grid?.cells.some((cell) => cell && cell.status !== 'idle' && cell.status !== 'finished');
    if (moving && !this.still.matches) this.timer = setTimeout(() => this.frame(), busy ? FRAME : FRAME * 4);
  }
}
