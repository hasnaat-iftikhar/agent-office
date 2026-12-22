import { Assets, Container, Graphics, Rectangle, Sprite, Texture } from 'pixi.js';
import { MAIN } from '../core/world';
import { hue, type Pose } from './pose';

const urls = import.meta.glob<string>('./art/*.png', { eager: true, query: '?url', import: 'default' });
const textures = new Map<string, Texture>();
const HELPERS = ['coder', 'researcher', 'reviewer', 'tester', 'cap'];

/** The art is small. It is enlarged with hard edges first, so later scaling stays crisp at any size. */
const UPSCALE = 3;

export const PIXEL_FONT = '"Pixelify Sans", ui-monospace, monospace';

export async function loadArt(): Promise<void> {
  await Promise.all([
    ...Object.entries(urls).map(async ([path, url]) => {
      const image = await Assets.load<Texture>(url);
      const source = image.source.resource as CanvasImageSource;
      const canvas = document.createElement('canvas');
      canvas.width = image.width * UPSCALE;
      canvas.height = image.height * UPSCALE;
      const context = canvas.getContext('2d')!;
      context.imageSmoothingEnabled = false;
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      const texture = Texture.from(canvas);
      texture.source.scaleMode = 'linear';
      textures.set(path.slice('./art/'.length, -'.png'.length), texture);
    }),
    document.fonts.load('400 12px "Pixelify Sans"'),
    document.fonts.load('700 12px "Pixelify Sans"'),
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
  question: ['.###.', '#...#', '...#.', '..#..', '.....', '..#..'],
} satisfies Record<string, string[]>;

export type Icon = keyof typeof ICONS;

/** Draws an icon centred on a point, with square dots of the given size. */
export function icon(g: Graphics, name: Icon, x: number, y: number, dot: number, color: number): Graphics {
  const rows: string[] = ICONS[name];
  const left = x - (rows[0]!.length * dot) / 2;
  const top = y - (rows.length * dot) / 2;
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i += 1) if (row[i] === '#') g.rect(left + i * dot, top + j * dot, dot, dot);
  });
  return g.fill(color);
}

/** A rectangle with its corner pixels cut off. */
export function chip(g: Graphics, x: number, y: number, width: number, height: number, step: number, color: number): Graphics {
  return g.rect(x + step, y, width - 2 * step, height).rect(x, y + step, width, height - 2 * step).fill(color);
}

/** Parts of the room picture, in its own pixels. */
export const ROOM = { width: 397, height: 297, inner: { x: 20, y: 24, width: 359, height: 245 }, focus: 200, middle: 176 };
const SEAT = { x: 108, y: 257 };
const HEAD = 62;
const SCREEN = { x: 249, y: 105, width: 60, height: 38 };
const NOTES: [number, number][] = [[206, 91], [219, 91], [232, 91], [206, 106], [219, 106], [232, 106]];

export type NoteStatus = 'pending' | 'in_progress' | 'completed';
const NOTE_COLOR: Record<NoteStatus, number> = { pending: 0xffd45c, in_progress: 0x6fc3ff, completed: 0x8fe388 };

export interface Look {
  /** Nobody is drawn when there is no figure. */
  figure?: { type: string; pose: Pose } | undefined;
  todos: NoteStatus[];
}

/** One agent's room: the picture, the person at the desk, and what they are doing right now. */
export class Room {
  readonly view = new Container();
  private readonly screen = new Graphics();
  private readonly notes = new Graphics();
  private readonly body = new Sprite();
  private readonly head = new Sprite();
  private readonly person = new Container();
  private readonly effects = new Graphics();
  private pose: Pose | undefined;
  private look = '';

  constructor() {
    const layer = (name: string) => {
      const sprite = new Sprite(textures.get(name)!);
      sprite.scale.set(1 / UPSCALE);
      return sprite;
    };
    this.head.scale.set(1 / UPSCALE);
    this.body.scale.set(1 / UPSCALE);
    this.person.addChild(this.body, this.head);
    this.view.addChild(layer('room'), this.screen, this.notes, this.person, layer('desk'), layer('cat'), this.effects);
  }

  set({ figure, todos }: Look): void {
    const next = JSON.stringify([figure, todos]);
    if (next === this.look) return;
    this.look = next;
    this.pose = figure?.pose;
    this.person.visible = figure !== undefined;
    if (figure) {
      const whole = textures.get(`${figure.pose === 'needs-you' ? 'raise' : 'sit'}-${character(figure.type)}`)!;
      const cut = HEAD * UPSCALE + (whole.height - 152 * UPSCALE);
      const part = (y: number, height: number) => new Texture({ source: whole.source, frame: new Rectangle(0, y, whole.width, height) });
      this.head.texture = part(0, cut);
      this.body.texture = part(cut, whole.height - cut);
      this.person.position.set(SEAT.x, SEAT.y - whole.height / UPSCALE);
      this.body.y = cut / UPSCALE;
    }
    this.notes.clear();
    todos.slice(0, NOTES.length).forEach((status, i) => {
      const [x, y] = NOTES[i]!;
      this.notes.rect(x + 1, y + 1, 10, 11).fill({ color: 0x2a1230, alpha: 0.55 });
      this.notes.rect(x, y, 10, 11).fill(NOTE_COLOR[status]);
      this.notes.rect(x + 4, y, 2, 2).fill(0xe5484d);
      if (status === 'completed') icon(this.notes, 'check', x + 5, y + 6, 1, 0x1d5b2a);
      else this.notes.rect(x + 2, y + 4, 6, 1).rect(x + 2, y + 7, 5, 1).fill(0x5a3b2a);
    });
  }

  /** `time` is in seconds. With reduced motion it stays 0, so every pose must also read as a still. */
  move(time: number): void {
    const { pose } = this;
    const beat = Math.floor(time * 8);
    this.head.y = 0;
    this.head.x = 0;
    if (pose === 'tool') this.head.y = beat % 4 < 2 ? 1 : 0;
    else if (pose === 'searching') this.head.x = Math.floor(time * 1.5) % 2;
    else if (pose === 'needs-you') this.head.x = beat % 4 < 2 ? 1 : -1;
    else if (pose === 'failed') this.head.y = 4;
    else if (pose !== undefined) this.head.y = Math.floor(time * 0.8) % 2;
    this.drawScreen(time);
    this.drawEffects(time);
  }

  private drawScreen(time: number): void {
    const g = this.screen.clear();
    const { x, y, width, height } = SCREEN;
    const cx = x + width / 2;
    const cy = y + height / 2;
    const fill = (color: number) => g.rect(x, y, width, height).fill(color);
    switch (this.pose) {
      case 'tool': {
        fill(0x231436);
        const scroll = Math.floor(time * 5);
        for (let row = 0; row < 6; row += 1) {
          const line = row + scroll;
          const indent = (line * 7) % 3;
          g.rect(x + 4 + indent * 4, y + 4 + row * 6, 8 + ((line * 13) % 17), 2).fill(0xff8a4c);
          g.rect(x + 16 + indent * 4 + ((line * 13) % 17), y + 4 + row * 6, 4 + ((line * 5) % 11), 2).fill(0x9b6fe0);
        }
        break;
      }
      case 'searching':
        fill(0x14284a);
        icon(g, 'search', cx + Math.round(Math.sin(time * 2) * 16), cy, 3, 0x8fd0ff);
        break;
      case 'thinking': {
        fill(0x231436);
        const lit = Math.floor(time * 3) % 4;
        for (let i = 0; i < 3; i += 1) g.rect(cx - 12 + i * 10, cy - 2, 5, 5).fill(i < lit ? 0xffffff : 0x6b5a8a);
        break;
      }
      case 'needs-you':
        fill(Math.floor(time * 3) % 2 === 0 ? 0xffb020 : 0xd98f0a);
        icon(g, 'bang', cx, cy, 5, 0x2a1a00);
        break;
      case 'failed':
        fill(0x8e1f2c);
        icon(g, 'cross', cx, cy, 5, 0xffffff);
        break;
      case 'finished':
        fill(0x1d5b3a);
        icon(g, 'check', cx, cy, 4, 0xbff5cc);
        break;
      default:
        fill(0x170d26);
    }
  }

  private drawEffects(time: number): void {
    const g = this.effects.clear();
    // Steam over the mug.
    for (let i = 0; i < 3; i += 1) {
      const rise = (time * 7 + i * 6) % 18;
      g.rect(124 + Math.round(Math.sin(rise / 3 + i) * 2), 164 - rise, 2, 2).fill({ color: 0xffffff, alpha: 0.5 - rise / 40 });
    }
    // The cat sleeps.
    const z = (time * 0.6) % 1;
    icon(g, 'zed', 254 - z * 8, 232 - z * 14, z > 0.5 ? 2 : 1, 0xffffff);
    if (this.pose === 'idle') icon(g, 'zed', 196 + z * 10, 108 - z * 18, z > 0.5 ? 3 : 2, 0xd9ccff);
  }
}
