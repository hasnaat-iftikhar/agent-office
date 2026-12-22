import { Container, Graphics, Rectangle, Sprite, Texture } from 'pixi.js';
import { MAIN, type Status } from '../core/world';
import { hue, type Pose } from './pose';

const urls = import.meta.glob<string>('./art/*.png', { eager: true, query: '?url', import: 'default' });
const textures = new Map<string, Texture>();
const HELPERS = ['coder', 'researcher', 'reviewer', 'tester', 'cap'];

/** The art is small. It is enlarged with hard edges first, so later scaling stays crisp at any size. */
const UPSCALE = 3;

export const PIXEL_FONT = '"Jersey 15", ui-monospace, monospace';

export async function loadArt(): Promise<void> {
  await Promise.all([
    ...Object.entries(urls).map(async ([path, url]) => {
      // Not Pixi's loader: it fetches, and the desktop app's security policy blocks that.
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width * UPSCALE;
      canvas.height = image.height * UPSCALE;
      const context = canvas.getContext('2d')!;
      context.imageSmoothingEnabled = false;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const texture = Texture.from(canvas);
      texture.source.scaleMode = 'linear';
      textures.set(path.slice('./art/'.length, -'.png'.length), texture);
    }),
    document.fonts.load('16px "Jersey 15"'),
  ]);
}

export function character(type: string): string {
  return type === MAIN ? 'main' : HELPERS[Math.abs(hue(type) / 30) % HELPERS.length]!;
}

/** Small pictures, one string per row. */
const ICONS = {
  bang: ['.##.', '.##.', '.##.', '.##.', '....', '.##.'],
  cross: ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
  check: ['......#', '.....##', '#...##.', '##.##..', '.###...', '..#....'],
  dots: ['##.##.##', '##.##.##'],
  zed: ['#####', '...#.', '..#..', '.#...', '#####'],
  file: ['#####..', '#...##.', '#.....#', '#.###.#', '#.....#', '#.###.#', '#.....#', '#######'],
  folder: ['.###.....', '#...#####', '#.......#', '#.......#', '#.......#', '#########'],
  bubble: ['.#######.', '#.......#', '#.#.#.#.#', '#.......#', '.#######.', '..##.....', '..#......'],
  task: ['..###..', '##...##', '#.###.#', '#.....#', '#.###.#', '#.....#', '#######'],
  search: ['.###...', '#...#..', '#...#..', '#...#..', '.####..', '....##.', '.....##'],
  pencil: ['.....##', '....###', '...###.', '..###..', '.###...', '.##....', '#......'],
  prompt: ['#......', '.#.....', '..#....', '.#.....', '#..####'],
  people: ['.#...#.', '###.###', '.#...#.', '###.###', '###.###'],
} satisfies Record<string, string[]>;

export type Icon = keyof typeof ICONS;

/** What a running tool looks like on the wall screen. */
export function toolIcon(tool: string): Icon {
  if (tool === 'Read') return 'file';
  if (tool === 'Edit' || tool === 'Write' || tool === 'NotebookEdit') return 'pencil';
  if (tool === 'Bash' || tool === 'PowerShell') return 'prompt';
  if (tool === 'Grep' || tool === 'Glob' || tool === 'WebSearch' || tool === 'WebFetch') return 'search';
  if (tool === 'Agent') return 'people';
  if (tool === 'SendMessage') return 'bubble';
  return 'dots';
}

/** Draws an icon centred on a point, with square dots of the given size. */
export function icon(g: Graphics, name: Icon, x: number, y: number, dot: number, color: number): Graphics {
  const rows: string[] = ICONS[name];
  const left = Math.round(x - (rows[0]!.length * dot) / 2);
  const top = Math.round(y - (rows.length * dot) / 2);
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i += 1) if (row[i] === '#') g.rect(left + i * dot, top + j * dot, dot, dot);
  });
  return g.fill(color);
}

/** A rectangle with its corner pixels cut off. */
export function chip(g: Graphics, x: number, y: number, width: number, height: number, step: number, color: number): Graphics {
  return g.rect(x + step, y, width - 2 * step, height).rect(x, y + step, width, height - 2 * step).fill(color);
}

/** The room picture, in its own pixels. `middle` is the height to keep in view when a window is short. */
export const ROOM = { width: 397, height: 297, inner: { x: 4, y: 4, width: 389, height: 289 }, focus: 200, middle: 170 };
const FLOOR = 279;
const DESK_TOP = 215;
const HEAD = 62;
const SEATS: Record<number, number[]> = { 1: [92], 2: [50, 200], 3: [8, 122, 236] };
const SCREEN = { x: 219, y: 67, width: 113, height: 66 };
const BOARD = { x: 81, y: 66, columns: 4, width: 22, height: 24, gap: 6 };
const CEILING = [117, 13, 282, 13, 276, 25, 123, 25];

export type NoteStatus = 'pending' | 'in_progress' | 'completed';
const NOTE_COLOR: Record<NoteStatus, number> = { pending: 0xffd45c, in_progress: 0x6fc3ff, completed: 0x8fe388 };
const NOTES_SHOWN = BOARD.columns * 2;

/** The things in the room that can be clicked. */
export type RoomObject = 'board' | 'screen' | 'laptop' | 'books' | 'lamp' | 'person';

export interface Person {
  id: string;
  type: string;
  pose: Pose;
}

export interface Look {
  /** Up to three, at one desk. */
  people: Person[];
  todos: NoteStatus[];
  /** Tools running right now. */
  calls: Icon[];
  files: number;
  status: Status;
  /** Something happened here in the last minute. */
  warm: boolean;
  empty: boolean;
}

export interface Hotspot {
  object: RoomObject;
  /** Set for a person. */
  id?: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Ceiling light colour and strength, per state. Amber, red and green only ever mean these. */
const LIGHT: Record<Status, { panel?: number; wash?: number; room: number; lamp: boolean }> = {
  working: { room: 0xffffff, lamp: true },
  'needs-you': { panel: 0xffb020, wash: 0xffa000, room: 0xffffff, lamp: true },
  failed: { panel: 0xe5484d, wash: 0xe5484d, room: 0xffffff, lamp: false },
  finished: { panel: 0x5fd08a, wash: 0x30a46c, room: 0xffffff, lamp: false },
  idle: { panel: 0x55575f, room: 0x9c9ea8, lamp: false },
};

interface Seat {
  person: Person;
  head: Sprite;
  offset: number;
}

/** One room: the picture, the people at the desk, and what every object in it says right now. */
export class Room {
  readonly view = new Container();
  private readonly background = this.sprite('room', 0, 0);
  private readonly ceiling = new Graphics();
  private readonly screen = new Graphics();
  private readonly notes = new Graphics();
  private readonly people = new Container();
  private readonly things = new Container();
  private readonly effects = new Graphics();
  private seats: Seat[] = [];
  private current: Look | undefined;
  private drawn = '';

  constructor() {
    this.view.addChild(this.background, this.ceiling, this.screen, this.notes, this.people, this.things, this.effects);
  }

  private sprite(name: string, x: number, bottom: number): Sprite {
    const sprite = new Sprite(textures.get(name)!);
    sprite.scale.set(1 / UPSCALE);
    sprite.position.set(x, bottom === 0 ? 0 : bottom - sprite.texture.height / UPSCALE);
    return sprite;
  }

  set(look: Look): Hotspot[] {
    this.current = look;
    const shared = look.people.length > 1;
    const seats = SEATS[Math.min(look.people.length, 3)] ?? [];
    const spots: Hotspot[] = [{ object: 'board', x: 73, y: 57, width: 126, height: 89 }, { object: 'screen', x: 212, y: 61, width: 127, height: 79 }];
    seats.forEach((x, i) => spots.push({ object: 'person', id: look.people[i]!.id, x: x + 8, y: 128, width: shared ? 66 : 82, height: 85 }));
    for (const x of seats) spots.push({ object: 'laptop', x: x + 71, y: DESK_TOP - 40, width: 74, height: 40 });
    if (!shared) spots.push({ object: 'books', x: 256, y: DESK_TOP - 26, width: 36, height: 26 }, { object: 'lamp', x: 296, y: DESK_TOP - 64, width: 54, height: 64 });

    const next = JSON.stringify(look);
    if (next === this.drawn) return spots;
    this.drawn = next;
    const light = LIGHT[look.status];

    this.people.removeChildren().forEach((child) => child.destroy({ children: true }));
    this.seats = look.people.slice(0, seats.length).map((person, i) => {
      const whole = textures.get(`${person.pose === 'needs-you' ? 'raise' : 'sit'}-${character(person.type)}`)!;
      const cut = HEAD * UPSCALE + (whole.height - 152 * UPSCALE);
      const part = (y: number, height: number) => new Sprite(new Texture({ source: whole.source, frame: new Rectangle(0, y, whole.width, height) }));
      const head = part(0, cut);
      const body = part(cut, whole.height - cut);
      const seat = new Container();
      head.scale.set(1 / UPSCALE);
      body.scale.set(1 / UPSCALE);
      body.y = cut / UPSCALE;
      seat.addChild(body, head);
      seat.position.set(seats[i]!, FLOOR - whole.height / UPSCALE);
      this.people.addChild(seat);
      return { person, head, offset: i * 0.6 };
    });

    this.things.removeChildren().forEach((child) => child.destroy({ children: true }));
    const desk = this.sprite('desk', 100, FLOOR);
    if (shared) {
      desk.x = 4;
      desk.width = 389;
    }
    this.things.addChild(desk);
    for (const x of seats.length ? seats : [92]) this.things.addChild(this.sprite('laptop', x + 71, DESK_TOP));
    const awake = !look.empty && (look.status === 'needs-you' || look.status === 'failed');
    if (!shared) {
      this.things.addChild(this.sprite('mug', 116, DESK_TOP), this.sprite(light.lamp && !look.empty ? 'lamp-on' : 'lamp-off', 296, DESK_TOP - 1));
      for (let i = 0; i < Math.min(look.files, 5); i += 1) this.things.addChild(this.sprite('book', 256 + (i % 2), DESK_TOP - 2 - i * 8));
    }
    this.things.addChild(this.sprite(awake ? 'cat-awake' : 'cat-sleep', shared ? 318 : 262, shared ? 295 : 287));

    this.notes.clear();
    const shown = look.todos.length > NOTES_SHOWN ? NOTES_SHOWN - 1 : look.todos.length;
    const spot = (i: number) => ({ x: BOARD.x + (i % BOARD.columns) * (BOARD.width + BOARD.gap), y: BOARD.y + Math.floor(i / BOARD.columns) * (BOARD.height + BOARD.gap) });
    look.todos.slice(0, shown).forEach((status, i) => {
      const { x, y } = spot(i);
      this.notes.rect(x + 2, y + 2, BOARD.width, BOARD.height).fill({ color: 0x3a2008, alpha: 0.45 });
      this.notes.rect(x, y, BOARD.width, BOARD.height).fill(NOTE_COLOR[status]);
      this.notes.rect(x + BOARD.width / 2 - 2, y + 1, 4, 4).fill(0x555a66);
      if (status === 'completed') icon(this.notes, 'check', x + BOARD.width / 2, y + 14, 2, 0x1d5b2a);
      else this.notes.rect(x + 4, y + 9, 14, 2).rect(x + 4, y + 14, 11, 2).rect(x + 4, y + 19, 13, 2).fill(0x3a3020);
    });
    if (look.todos.length > shown) {
      const { x, y } = spot(shown);
      this.notes.rect(x, y, BOARD.width, BOARD.height).fill(0xf2f0ea);
      // Three dots: there are more than fit on the board.
      icon(this.notes, 'dots', x + BOARD.width / 2, y + BOARD.height / 2, 2, 0x22242a);
    }

    this.background.tint = this.things.tint = this.people.tint = look.empty ? 0x50525e : light.room;
    this.notes.tint = look.empty ? 0x50525e : 0xffffff;
    return spots;
  }

  /** `time` is in seconds. With reduced motion it stays 0, so every state must also read as a still. */
  move(time: number): void {
    for (const { person, head, offset } of this.seats) {
      const t = time === 0 ? 0 : time + offset;
      const beat = Math.floor(t * 8);
      head.position.set(0, 0);
      if (person.pose === 'tool') head.y = beat % 4 < 2 ? 1 : 0;
      else if (person.pose === 'searching') head.x = Math.floor(t * 1.5) % 2;
      else if (person.pose === 'needs-you') head.x = beat % 4 < 2 ? 1 : -1;
      else if (person.pose === 'failed') head.y = 4;
      else head.y = Math.floor(t * 0.8) % 2;
    }
    this.drawLight(time);
    this.drawScreen(time);
    this.drawEffects(time);
  }

  private drawLight(time: number): void {
    const g = this.ceiling.clear();
    const look = this.current;
    if (!look) return;
    const light = LIGHT[look.status];
    if (look.empty) {
      g.poly(CEILING).fill(0x2a2c33);
      return;
    }
    const pulse = look.status === 'needs-you' && time !== 0 && Math.floor(time * 2) % 2 === 1;
    if (light.panel !== undefined) g.poly(CEILING).fill({ color: light.panel, alpha: pulse ? 0.55 : 1 });
    const thinking = look.status === 'working' && look.people.every((person) => person.pose === 'thinking');
    if (thinking) g.poly(CEILING).fill({ color: 0x3a3c45, alpha: 0.3 });
    if (light.wash !== undefined) g.rect(0, 0, ROOM.width, ROOM.height).fill({ color: light.wash, alpha: pulse ? 0.03 : 0.09 });
  }

  /** One tile per running tool, so parallel work shows as parallel. */
  private drawScreen(time: number): void {
    const g = this.screen.clear();
    const look = this.current;
    if (!look || look.empty) return;
    const { x, y, width, height } = SCREEN;
    const big = (name: Icon, fill: number, ink: number) => {
      g.rect(x, y, width, height).fill(fill);
      icon(g, name, x + width / 2, y + height / 2, 5, ink);
    };
    if (look.status === 'needs-you') return big('bang', 0x8a5d06, 0xffd27a);
    if (look.status === 'failed') return big('cross', 0x6e1b25, 0xffffff);
    if (look.status === 'finished') return big('check', 0x174a30, 0xbff5cc);
    if (look.status !== 'working') return;
    g.rect(x, y, width, height).fill(0x142033);
    if (look.calls.length === 0) {
      const lit = Math.floor(time * 3) % 4;
      for (let i = 0; i < 3; i += 1) g.rect(x + width / 2 - 16 + i * 13, y + height / 2 - 3, 7, 7).fill(i < lit ? 0xffffff : 0x3d5170);
      return;
    }
    const tiles = Math.min(look.calls.length, 4);
    const columns = tiles > 1 ? 2 : 1;
    const rows = tiles > 2 ? 2 : 1;
    const w = width / columns;
    const h = height / rows;
    for (let i = 0; i < tiles; i += 1) {
      const left = x + (i % columns) * w;
      const top = y + Math.floor(i / columns) * h;
      g.rect(left + 2, top + 2, w - 4, h - 4).fill(0x22344f);
      const more = i === 3 && look.calls.length > 4;
      icon(g, more ? 'dots' : look.calls[i]!, left + w / 2, top + h / 2 - 3, tiles === 1 ? 5 : tiles === 2 ? 3 : 2, 0x9fd4ff);
      // A moving bar: this call has not finished.
      const run = (time * 0.7 + i * 0.3) % 1;
      g.rect(left + 6, top + h - 7, w - 12, 2).fill(0x39507a);
      g.rect(left + 6 + run * (w - 24), top + h - 7, 12, 2).fill(0x6fc3ff);
    }
  }

  private drawEffects(time: number): void {
    const g = this.effects.clear();
    const look = this.current;
    if (!look || look.empty) return;
    if (look.people.length < 2 && look.warm) {
      for (let i = 0; i < 3; i += 1) {
        const rise = (time * 7 + i * 6) % 18;
        g.rect(126 + Math.round(Math.sin(rise / 3 + i) * 2), DESK_TOP - 25 - rise, 2, 2).fill({ color: 0xffffff, alpha: 0.6 - rise / 34 });
      }
    }
    const rise = (time * 0.6) % 1;
    const asleep = look.status !== 'needs-you' && look.status !== 'failed';
    if (asleep) icon(g, 'zed', (look.people.length > 1 ? 316 : 260) - rise * 8, (look.people.length > 1 ? 264 : 256) - rise * 14, rise > 0.5 ? 2 : 1, 0xffffff);
    for (const [i, { person }] of this.seats.entries()) {
      if (person.pose === 'idle') icon(g, 'zed', (SEATS[this.seats.length]![i] ?? 92) + 90 + rise * 10, 134 - rise * 18, rise > 0.5 ? 3 : 2, 0xd5d8e2);
    }
  }
}
