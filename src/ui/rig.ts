import { Container, Graphics } from 'pixi.js';
import type { Activity, Status } from '../core/world';

export type Pose = Exclude<Status, 'working'> | Activity;

/**
 * A character the scene can place and move. The plain version is built from boxes, and real art plugs in here:
 * either one image per part, moved by the same code, or a sprite sheet with one row per pose.
 */
export interface Rig {
  view: Container;
  pose(pose: Pose): void;
  /** `time` is in seconds. With reduced motion it stays 0, so every pose must also read as a still. */
  move(time: number): void;
}

const SKIN = 0xf2c9a0;

export function hue(text: string): number {
  let hash = 0x811c9dc5;
  for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193) >>> 0;
  // Twelve clearly different steps instead of 360 that look alike.
  return ((hash ^ (hash >>> 15)) % 12) * 30;
}

export function color(degrees: number, saturation: number, lightness: number): number {
  const a = saturation * Math.min(lightness, 1 - lightness);
  const channel = (n: number) => {
    const k = (n + degrees / 30) % 12;
    return Math.round(255 * (lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return (channel(0) << 16) | (channel(8) << 8) | channel(4);
}

/** Head, body and two arms as separate parts. The origin is between the feet. */
export function boxRig(type: string): Rig {
  const shirt = color(hue(type), 0.55, 0.55);
  const view = new Container();
  const part = (x: number, y: number, draw: (g: Graphics) => Graphics) => {
    const g = draw(new Graphics());
    g.position.set(x, y);
    view.addChild(g);
    return g;
  };
  const arm = (g: Graphics) => g.roundRect(-2.5, 0, 5, 13, 2.5).fill(shirt).circle(0, 13, 2.8).fill(SKIN);

  const left = part(-9, -22, arm);
  const body = part(0, -10, (g) => g.roundRect(-8, -14, 16, 19, 5).fill(shirt));
  part(0, 0, (g) => g.roundRect(-7, -7, 5, 7, 1.5).roundRect(2, -7, 5, 7, 1.5).fill(0x39415a));
  const head = part(0, -25, (g) =>
    g.roundRect(-8, -15, 16, 15, 6).fill(SKIN).roundRect(-8, -16, 16, 6, 3).fill(color(hue(`${type} hair`), 0.35, 0.3)),
  );
  const eyes = new Graphics().circle(-3, -6, 1.3).circle(3, -6, 1.3).fill(0x2a2f40);
  eyes.pivot.y = -6;
  eyes.y = -6;
  head.addChild(eyes);
  const right = part(9, -22, arm);

  let current: Pose = 'idle';
  return {
    view,
    pose: (pose) => {
      current = pose;
    },
    move(time) {
      const wave = Math.sin(time * 6);
      const slow = Math.sin(time * 1.6);
      left.rotation = 0;
      right.rotation = 0;
      head.rotation = 0;
      head.y = -25;
      body.scale.y = 1;
      eyes.scale.y = time % 4 > 3.85 ? 0.15 : 1;
      switch (current) {
        case 'needs-you':
          right.rotation = Math.PI + 0.25 * wave;
          break;
        case 'tool':
          left.rotation = -1.1 + 0.25 * Math.sin(time * 14);
          right.rotation = 1.1 + 0.25 * Math.cos(time * 14);
          break;
        case 'searching':
          right.rotation = -2.5;
          head.rotation = 0.12 + 0.05 * slow;
          break;
        case 'thinking':
          right.rotation = 2.5;
          head.rotation = -0.1 + 0.06 * slow;
          break;
        case 'failed':
          head.rotation = 0.3;
          head.y = -23;
          break;
        case 'finished':
          left.rotation = 2.6 + 0.1 * slow;
          right.rotation = -2.6 - 0.1 * slow;
          break;
        case 'idle':
          body.scale.y = 1 + 0.03 * slow;
          head.y = -25 - 0.4 * slow;
          break;
      }
    },
  };
}
