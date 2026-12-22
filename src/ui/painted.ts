import { Assets, Container, Sprite, Texture } from 'pixi.js';
import layout from './art/layout.json';
import { hue, type Pose, type Rig } from './rig';
import { MAIN } from '../core/world';

type Point = [number, number];
interface Character {
  torso: Point;
  neck: Point;
  head: Point;
  shL: Point;
  shR: Point;
  pivL: Point;
  pivR: Point;
  desk: Point;
  /** Typing, hand raised, thinking, mug: x, y, width, height. */
  poses?: [number, number, number, number][];
}

const urls = import.meta.glob<string>('./art/*.webp', { eager: true, query: '?url', import: 'default' });
const CHARACTERS = layout.chars as unknown as Record<string, Character>;
const SCREEN = layout.screen as [number, number, number, number];
/** Characters sit to the left of the monitor, so it doesn't hide their face. */
const SEAT_X = -95;
const HELPERS = ['coder', 'researcher', 'reviewer', 'tester', 'cap'];

/** Painted art is about 500 units tall from the top of the head to the floor under the desk. */
export const PAINTED_HEIGHT = 500;

export async function loadArt(): Promise<void> {
  await Promise.all(Object.values(urls).map((url) => Assets.load(url)));
}

export function texture(name: string): Texture {
  const url = urls[`./art/${name}.webp`];
  return url ? Assets.get<Texture>(url) : Texture.EMPTY;
}

export function character(type: string): string {
  return type === MAIN ? 'main' : HELPERS[Math.abs(hue(type) / 30) % HELPERS.length]!;
}

const POSE_INDEX: Partial<Record<Pose, number>> = { 'needs-you': 1, thinking: 2, searching: 2, idle: 3, finished: 3 };

/** A painted character at a painted desk. The origin is the floor under the middle of the desk. */
export function paintedRig(type: string, withDesk = true): Rig {
  const name = character(type);
  const art = CHARACTERS[name]!;
  const view = new Container();
  const sprite = (file: string, [x, y]: Point) => {
    const s = new Sprite(texture(file));
    s.position.set(x, y);
    return s;
  };

  const torso = sprite(`${name}-torso`, art.torso);
  const head = new Sprite(texture(`${name}-head`));
  head.pivot.set(...art.head);
  head.position.set(...art.neck);
  const left = new Sprite(texture(`${name}-armL`));
  left.pivot.set(...art.pivL);
  left.position.set(...art.shL);
  const right = new Sprite(texture(`${name}-armR`));
  right.pivot.set(...art.pivR);
  right.position.set(...art.shR);
  const parts = new Container();
  parts.addChild(torso, head);
  const arms = new Container();
  arms.addChild(left, right);
  const desk = withDesk ? sprite('desk', art.desk) : undefined;
  const still = new Sprite();
  const person = new Container();
  person.addChild(parts);
  const hands = new Container();
  hands.addChild(arms, still);
  if (withDesk) person.x = hands.x = SEAT_X;

  const shadow = new Sprite(texture('shadow'));
  shadow.anchor.set(0.5);
  shadow.alpha = 0.55;
  const glow = new Sprite(texture('shadow'));
  glow.anchor.set(0.5);
  glow.tint = 0xffb020;
  glow.blendMode = 'add';
  glow.visible = false;
  if (desk) {
    shadow.width = 500;
    shadow.height = 70;
    shadow.y = -6;
    glow.width = 560;
    glow.height = 110;
    glow.y = -6;
  } else {
    shadow.width = 190;
    shadow.height = 34;
    shadow.y = -232;
    shadow.x = 20;
  }
  const screen = sprite('screen', [art.desk[0] + SCREEN[0], art.desk[1] + SCREEN[1]]);
  screen.width = SCREEN[2];
  screen.height = SCREEN[3];
  screen.visible = false;
  view.addChild(shadow, glow, person, ...(desk ? [desk, screen] : []), hands);

  let current: Pose = 'idle';
  let posed = false;
  const baseY = { head: head.y, left: left.y, right: right.y };
  return {
    view,
    pose(pose) {
      current = pose;
      const index = POSE_INDEX[pose];
      const frame = index === undefined ? undefined : art.poses?.[index];
      posed = frame !== undefined;
      if (frame) {
        still.texture = texture(`${name}-pose${index}`);
        still.position.set(frame[0], frame[1]);
        still.pivot.set(0, 0);
      }
      still.visible = posed;
      parts.visible = arms.visible = !posed;
      const alert = pose === 'needs-you' ? 0xffc23d : pose === 'failed' ? 0xff5a5f : undefined;
      screen.visible = glow.visible = alert !== undefined;
      if (alert !== undefined) screen.tint = glow.tint = alert;
    },
    move(time) {
      const slow = Math.sin(time * 1.6);
      if (screen.visible) {
        const beat = 0.5 + 0.5 * Math.sin(time * 4);
        screen.alpha = 0.7 + 0.3 * beat;
        glow.alpha = 0.25 + 0.3 * beat;
      }
      if (posed) {
        still.y = (art.poses?.[POSE_INDEX[current]!]?.[1] ?? 0) - (current === 'needs-you' ? Math.abs(Math.sin(time * 4)) * 6 : 1.5 * slow);
        return;
      }
      head.rotation = 0.03 * slow;
      head.y = baseY.head - 1.2 * slow;
      left.rotation = right.rotation = 0;
      left.y = baseY.left;
      right.y = baseY.right;
      switch (current) {
        case 'tool': {
          const tap = Math.sin(time * 15);
          left.y = baseY.left - 4 * Math.max(0, tap);
          right.y = baseY.right - 4 * Math.max(0, -tap);
          head.rotation = 0.02 * Math.sin(time * 3);
          break;
        }
        case 'needs-you':
          right.rotation = -2.4 + 0.2 * Math.sin(time * 6);
          break;
        case 'thinking':
        case 'searching':
          head.rotation = 0.1 + 0.04 * slow;
          break;
        case 'failed':
          head.rotation = 0.18;
          head.y = baseY.head + 6;
          break;
        default:
          break;
      }
    },
  };
}
