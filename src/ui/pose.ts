import type { Activity, Status } from '../core/world';

export type Pose = Exclude<Status, 'working'> | Activity;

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
