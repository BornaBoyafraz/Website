import { DOOR_SITES, type DoorSite } from "@/lib/doorSites";

/** The street keeps the projects' doors clear: nothing parks, stands or grows in front of them, and nobody walks through their portals. */

const ALL = DOOR_SITES.filter((d): d is DoorSite => !!d);

/** The door within `along` metres of this place, if it is on the street in front of it. Plan coordinates. */
export function doorAt(x: number, y: number, along: number) {
  return ALL.find(([dx, dy, side, wall]) => Math.abs(x - dx) < along && (dy - y) * side > -0.6 && (dy - y) * side < wall - 2.6);
}

/** A tree that would stand before a door, or hide it from the place in the street where its sign is read. */
export function hidesDoor(x: number, y: number) {
  return (
    !!doorAt(x, y, 3.4) ||
    ALL.some(([dx, dy, side, wall]) => {
      // from about 26 m up the street, a little over on the other side
      const ex = dx - 26, ey = dy - side * (wall + 1.2);
      const lx = dx - ex, ly = dy - ey;
      const k = ((x - ex) * lx + (y - ey) * ly) / (lx * lx + ly * ly);
      return k > 0.2 && k < 1 && Math.hypot(x - ex - lx * k, y - ey - ly * k) < 2.4;
    })
  );
}
