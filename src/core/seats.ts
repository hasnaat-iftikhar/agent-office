import type { World } from './world';

export interface Seating<T> {
  seated: (T | undefined)[];
  overflow: T[];
}

/**
 * Gives each item a fixed seat so nothing moves while someone is watching.
 * When all seats are taken, a busy item may take the seat of one that is allowed to give it up.
 */
export function seat<T>(
  world: World,
  level: string,
  items: T[],
  capacity: number,
  key: (item: T) => string,
  mayYield: (item: T) => boolean = () => false,
): Seating<T> {
  const seats = world.seats.get(level) ?? new Map<string, number>();
  world.seats.set(level, seats);

  const byKey = new Map(items.map((item) => [key(item), item]));
  for (const id of seats.keys()) if (!byKey.has(id)) seats.delete(id);

  const free = Array.from({ length: capacity }, (_, i) => i).filter((i) => ![...seats.values()].includes(i));
  for (const item of items) {
    const id = key(item);
    if (seats.has(id)) continue;
    let place = free.shift();
    if (place === undefined && !mayYield(item)) {
      const yielding = [...seats.keys()].find((other) => mayYield(byKey.get(other)!));
      if (yielding !== undefined) {
        place = seats.get(yielding);
        seats.delete(yielding);
      }
    }
    if (place !== undefined) seats.set(id, place);
  }

  const seated = Array.from<T | undefined>({ length: capacity }).fill(undefined);
  for (const [id, place] of seats) seated[place] = byKey.get(id);
  return { seated, overflow: items.filter((item) => !seats.has(key(item))) };
}
