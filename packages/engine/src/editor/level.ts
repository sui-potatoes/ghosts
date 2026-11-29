// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * A level as the editor edits and exports it. The editable `Level` is plain
 * data: a grid, catalog placements by uid (on cells, cell edges, surfaces or
 * walls), painted flooring, unwalkable tiles, each side's deployment
 * markers and the light. An export is twofold — `move` is the tile grid shaped after the Move
 * `Map` object (Empty / Cover-with-sides / Unwalkable / Wall; provisional
 * until the ghosts package lands, when BCS encoding happens at the chain
 * boundary), and `render` is the frontend's dressing: asset uid ↔ grid
 * points, floors, markers and lighting. The export file reimports losslessly.
 */
import { MAX_RECRUITS } from "@ghosts/squad/model";
import { allFinishes, assetByUid, finishOf, floorByUid, type AssetSpec, type Finish } from "../catalog.ts";
import type { MapProp } from "../environment.ts";
import { CELL, type Cell } from "../map.ts";
import type { OfficeFinish, OfficeKind } from "../office/catalog.ts";
import type { InteriorFinish } from "../shop/catalog.ts";
import type { Surroundings } from "../shop/surroundings.ts";
import type { TimeOfDay } from "../scene-weather.ts";

/** Quarter turns clockwise; for an edge asset, the side of its cell (0 N, 1 E, 2 S, 3 W). */
export type Turn = 0 | 1 | 2 | 3;

export interface Placement {
  /** Catalog uid of the asset. */
  asset: string;
  /** Origin cell, 0-based within the level grid. */
  at: Cell;
  turn: Turn;
  /** Colour scheme (office sage/slate/sand, shop plain/eleventy/yandottir); absent is the default. */
  finish?: Finish;
}

/** One painted floor tile; at most one per cell. */
export interface FloorTile {
  /** Floor catalog uid. */
  floor: string;
  at: Cell;
}

/** The office demo's indoor rig: no sun, neutral fill, no outdoor fog. */
export const interiorPreset = {
  sky: 0x10191f,
  fog: 0x252b3b,
  density: 0,
  sun: 0xffffff,
  strength: 0,
  ambient: 0.95,
  exposure: 1.25,
} as const;

/** A placed point light: a lamp, a sign glow, a fire barrel — render dressing. */
export interface LightSource {
  at: Cell;
  /** 0xRRGGBB. */
  color: number;
  /** three.js point-light intensity (physical falloff). */
  intensity: number;
  /** Metres above the cell floor. */
  height: number;
  /** On in the evening and at night only, like a street lamp; always on when absent. */
  night?: boolean;
}

/** The scene's light: a time-of-day preset (or the indoor rig) plus the editor's deviations. */
export interface LevelLighting {
  time: TimeOfDay | "interior";
  /** 0xRRGGBB overrides of the preset's colors. */
  sky?: number;
  fog?: number;
  sun?: number;
  /** Absolute overrides of the preset's dials. */
  density?: number;
  strength?: number;
  ambient?: number;
  exposure?: number;
}

/**
 * A deployment side: `a` is the first player's (the squad in a playtest), `b`
 * the second's (the hostiles). On chain `Preset.positions` lists a's cells,
 * then b's.
 */
export type Side = "a" | "b";
export const SIDES: readonly Side[] = ["a", "b"];

/** A side deploys at most a squad: the roster's size (`MAX_RECRUITS`). */
export const SQUAD_SIZE = MAX_RECRUITS;

/** Each side's deployment cells, in deployment order. */
export interface Spawns {
  a: Cell[];
  b: Cell[];
}

export interface Level {
  version: 1;
  name: string;
  /** Grid size in cells; cells are 0-based `[x, z]`. */
  width: number;
  depth: number;
  placements: Placement[];
  floors: FloorTile[];
  /** Pit / void tiles: walkable by nothing, targetable, no line-of-sight block. */
  unwalkable: Cell[];
  /** Each side's deployment cells, and the objective cell when authored. */
  spawns: Spawns;
  objective?: Cell;
  lighting: LevelLighting;
  lights: LightSource[];
  /** What lies beyond the grid on each side (render only): a street running on, a row of buildings. */
  surroundings?: Surroundings;
}

export function newLevel(width = 18, depth = 14): Level {
  return {
    version: 1,
    name: "untitled",
    width,
    depth,
    placements: [],
    floors: [],
    unwalkable: [],
    spawns: { a: [], b: [] },
    lighting: { time: "night" },
    lights: [],
  };
}

/** `offset` turned clockwise a quarter at a time (matches a yaw of `turn·π/2`). */
export function turnOffset([x, z]: Cell, turn: Turn): Cell {
  const turned: Cell = turn === 1 ? [z, -x] : turn === 2 ? [-x, -z] : turn === 3 ? [-z, x] : [x, z];
  // Adding zero keeps the negative-zero artifact out of keys and saves.
  return [turned[0] + 0, turned[1] + 0];
}

/** Where the authored mesh origin sits within the footprint, in cell offsets. */
export function anchorOf(spec: AssetSpec): Cell {
  if (spec.anchor) return spec.anchor;
  const n = spec.cells.length || 1;
  return [
    spec.cells.reduce((s, c) => s + c[0], 0) / n,
    spec.cells.reduce((s, c) => s + c[1], 0) / n,
  ];
}

/** The cells a cell-seated placement occupies on the grid. */
export function placementCells(spec: AssetSpec, p: Placement): Cell[] {
  return spec.cells.map((c) => {
    const [dx, dz] = turnOffset(c, p.turn);
    return [p.at[0] + dx, p.at[1] + dz];
  });
}

/**
 * Where a placement's mesh sits on the level's own grid, in metres: the
 * ground point, the yaw, and the stretch along the mesh's x that fits an edge
 * asset to one cell edge. Edge assets sit on the edge's midpoint (a wall mount
 * a little into the cell it was placed from); cell assets at their authored
 * anchor plus their workstation offset, so desk clutter composes.
 */
export function placementSeat(spec: AssetSpec, at: Cell, turn: Turn): { x: number; z: number; yaw: number; span: number } {
  if (spec.place === "edge") {
    const e = canonicalEdge(at, turn);
    const [cx, cz] = e.cell;
    let [x, z] = e.side === "n" ? [cx * CELL, (cz - 0.5) * CELL] : [(cx - 0.5) * CELL, cz * CELL];
    if (spec.mount === "wall") {
      const [dx, dz] = [at[0] * CELL - x, at[1] * CELL - z];
      const length = Math.hypot(dx, dz) || 1;
      x += (dx / length) * 0.09;
      z += (dz / length) * 0.09;
      return { x, z, yaw: -turn * (Math.PI / 2), span: 1 };
    }
    const yaw = (spec.facing === "in" ? -turn : turn) * (Math.PI / 2);
    return { x, z, yaw, span: spec.span ? CELL / spec.span : 1 };
  }
  const [ax, az] = turnOffset(anchorOf(spec), turn);
  const [ox, oz] = spec.offset ? turnOffset(spec.offset, turn) : [0, 0];
  return { x: (at[0] + ax) * CELL + ox, z: (at[1] + az) * CELL + oz, yaw: turn * (Math.PI / 2), span: 1 };
}

/**
 * What a placement draws beyond its seat: its seeded look and colour scheme.
 * Shop modules take their look from the cell, so neighbours in a run always
 * differ and a long wall of fridges never repeats in lockstep; every other
 * asset keeps the editor's one seed, as it has always looked.
 */
export function placementLook(spec: AssetSpec, p: { at: Cell; finish?: Finish }): Pick<MapProp, "seed" | "office" | "shop"> {
  const finish = finishOf(spec, p.finish);
  if (spec.kind.startsWith("office-"))
    return { seed: 7, office: { kind: spec.kind.slice(7) as OfficeKind, ...(finish ? { finish: finish as OfficeFinish } : {}) } };
  if (!spec.kind.startsWith("shop-")) return { seed: 7 };
  const [x, z] = p.at;
  const mix = ((Math.imul(x, 73856093) ^ Math.imul(z, 19349663)) >>> 4) & 0xffff;
  return { seed: ((((x + 2 * z) % 4) + 4) % 4) + 4 * mix, shop: finish ? { finish: finish as InteriorFinish } : {} };
}

export function inLevel(level: Level, [x, z]: Cell): boolean {
  return x >= 0 && x < level.width && z >= 0 && z < level.depth;
}

// ---------------------------------------------------------------------------
// Deployment.

/** The side deploying on `cell`, or null. */
export function spawnSide(level: Level, cell: Cell): Side | null {
  for (const side of SIDES) if (level.spawns[side].some((c) => c[0] === cell[0] && c[1] === cell[1])) return side;
  return null;
}

/**
 * `level` with `cell` added to `side`'s deployment (taken off the other side
 * if it was there), or why not: outside the grid, or the side already holds a
 * squad's worth. A full side refuses; nothing is dropped to make room.
 */
export function addSpawn(level: Level, side: Side, cell: Cell): Level | string {
  if (!inLevel(level, cell)) return "Outside the grid";
  const owner = spawnSide(level, cell);
  if (owner === side) return level;
  if (level.spawns[side].length >= SQUAD_SIZE)
    return `Side ${side.toUpperCase()} is full (${SQUAD_SIZE}, a squad): erase one first`;
  const other: Side = side === "a" ? "b" : "a";
  const spawns: Spawns = { ...level.spawns, [side]: [...level.spawns[side], cell] };
  if (owner) spawns[other] = level.spawns[other].filter((c) => c[0] !== cell[0] || c[1] !== cell[1]);
  return { ...level, spawns };
}

/** `level` without any deployment on `cell`. */
export function removeSpawn(level: Level, cell: Cell): Level {
  const off = (list: Cell[]) => list.filter((c) => c[0] !== cell[0] || c[1] !== cell[1]);
  return { ...level, spawns: { a: off(level.spawns.a), b: off(level.spawns.b) } };
}

// ---------------------------------------------------------------------------
// Edges. An edge is named from either side; the canonical form is the north
// ("n") or west ("w") side of one cell, so both namings collide correctly.

/** The canonical name of the edge a placement's `at`/`turn` points at. */
export function canonicalEdge(at: Cell, turn: Turn): { cell: Cell; side: "n" | "w" } {
  if (turn === 0) return { cell: at, side: "n" };
  if (turn === 2) return { cell: [at[0], at[1] + 1], side: "n" };
  if (turn === 1) return { cell: [at[0] + 1, at[1]], side: "w" };
  return { cell: at, side: "w" };
}

export function edgeKey(at: Cell, turn: Turn): string {
  const e = canonicalEdge(at, turn);
  return `${e.cell.join()}:${e.side}`;
}

/** The two cells an edge separates (one may be outside the grid). */
export function edgeCells(at: Cell, turn: Turn): [Cell, Cell] {
  const e = canonicalEdge(at, turn);
  const [x, z] = e.cell;
  return e.side === "n" ? [[x, z], [x, z - 1]] : [[x, z], [x - 1, z]];
}

// ---------------------------------------------------------------------------
// Occupancy.

const key = (c: Cell) => c.join();

/** The walls and doors standing on the same edge as `p` would. */
function edgeMates(level: Level, at: Cell, turn: Turn): Placement[] {
  const name = edgeKey(at, turn);
  return level.placements.filter((o) => {
    const spec = assetByUid(o.asset);
    return spec?.place === "edge" && edgeKey(o.at, o.turn) === name;
  });
}

/** Top surface height at `cell` from whatever stands there, or null for bare floor. */
export function hostTop(level: Level, cell: Cell): number | null {
  let top: number | null = null;
  for (const o of level.placements) {
    const spec = assetByUid(o.asset);
    if (!spec || spec.top === undefined || spec.place === "edge") continue;
    if (placementCells(spec, o).some((c) => key(c) === key(cell))) top = Math.max(top ?? 0, spec.top);
  }
  return top;
}

/** Metres the painted floor raises `cell` above grade. */
export function floorRaise(level: Level, cell: Cell): number {
  const tile = level.floors.find((f) => key(f.at) === key(cell));
  return (tile && floorByUid(tile.floor)?.raise) || 0;
}

/**
 * The floor an edge piece stands on: the lower of the two cells it divides,
 * so a fence or a glass run along a kerb stands on the road side with its
 * posts reaching the lower ground, and keeps one top line along the run.
 */
export function edgeRaise(level: Level, at: Cell, turn: Turn): number {
  const [a, b] = edgeCells(at, turn);
  const raise = (c: Cell) => (inLevel(level, c) ? floorRaise(level, c) : 0);
  return Math.min(raise(a), raise(b));
}

/** The floor a placement stands on: its cell's, or for an edge piece the lower side's. */
export function placementRaise(level: Level, p: Placement): number {
  const spec = assetByUid(p.asset);
  return spec?.place === "edge" ? edgeRaise(level, p.at, p.turn) : floorRaise(level, p.at);
}

/** Height above the cell floor the placement rests at (surface and wall mounts). */
export function restHeight(level: Level, p: Placement): number {
  const spec = assetByUid(p.asset);
  if (!spec) return 0;
  if (spec.mount === "wall") return spec.lift ?? 0;
  if (spec.mount === "surface") return hostTop(level, p.at) ?? 0;
  return 0;
}

/**
 * Whether `p` fits: inside the grid; an edge asset on a free edge (a wall
 * mount instead requires a wall there); a surface item on something with a
 * top; a footprint asset on cells no other footprint asset or unwalkable
 * tile claims. Set dressing stacks freely; exact duplicates never do.
 */
export function canPlace(level: Level, p: Placement): boolean {
  const spec = assetByUid(p.asset);
  if (!spec) return false;
  if (spec.place === "edge") {
    const [a, b] = edgeCells(p.at, p.turn);
    if (!inLevel(level, a) && !inLevel(level, b)) return false;
    const mates = edgeMates(level, p.at, p.turn);
    if (spec.mount === "wall")
      return mates.some((o) => assetByUid(o.asset)!.mount !== "wall") &&
        !mates.some((o) => o.asset === p.asset);
    return !mates.some((o) => assetByUid(o.asset)!.mount !== "wall");
  }
  const cells = placementCells(spec, p);
  if (!cells.every((cell) => inLevel(level, cell))) return false;
  if (level.placements.some((o) => o.asset === p.asset && key(o.at) === key(p.at))) return false;
  if (spec.mount === "surface") return hostTop(level, p.at) !== null;
  if (spec.footprint === "none") return true;
  if (cells.some((cell) => level.unwalkable.some((u) => key(u) === key(cell)))) return false;
  const taken = new Set(
    level.placements.flatMap((o) => {
      const other = assetByUid(o.asset)!;
      if (other.place === "edge" || other.footprint === "none") return [];
      return placementCells(other, o).map(key);
    }),
  );
  return !cells.some((cell) => taken.has(key(cell)));
}

/** A placement still fits the grid after a resize (occupancy aside). */
export function fitsBounds(level: Level, p: Placement): boolean {
  const spec = assetByUid(p.asset);
  if (!spec) return false;
  if (spec.place === "edge") {
    const [a, b] = edgeCells(p.at, p.turn);
    return inLevel(level, a) || inLevel(level, b);
  }
  return placementCells(spec, p).every((cell) => inLevel(level, cell));
}

/** Placements touching `cell` — edges count from both sides — in placement order. */
export function placementsAt(level: Level, cell: Cell): Placement[] {
  return level.placements.filter((p) => {
    const spec = assetByUid(p.asset);
    if (!spec) return false;
    if (spec.place === "edge") return edgeCells(p.at, p.turn).some((c) => key(c) === key(cell));
    return placementCells(spec, p).some((c) => key(c) === key(cell));
  });
}

/**
 * `p` redressed as another asset with the same seat and footprint
 * (`replacementsFor`), or null when the stand-in does not fit there.
 */
export function swapAsset(level: Level, p: Placement, uid: string): Level | null {
  const index = level.placements.indexOf(p);
  if (index < 0) return null;
  const next: Placement = { ...p, asset: uid };
  const without = { ...level, placements: level.placements.filter((o) => o !== p) };
  if (!canPlace(without, next)) return null;
  const placements = [...level.placements];
  placements[index] = next;
  return { ...level, placements };
}

// ---------------------------------------------------------------------------
// Export: the Move tile grid and the render dressing.

/** Cover side levels in the Move enum: 0 none, 1 low, 2 high. */
const LOW = 1, HIGH = 2;

/** One tile of the Move `Map` grid, JSON-shaped after the on-chain enum. */
export type MoveTile =
  | { t: "empty" }
  | { t: "cover"; sides: [left: number, top: number, right: number, bottom: number] }
  | { t: "unwalkable" }
  | { t: "wall" }
  | { t: "obstacle" };

export interface MoveMapExport {
  /** `[rows, cols]` — a row is one line of constant z. */
  size: [number, number];
  turn: 0;
  /** `tiles[z][x]`; units deploy through transactions, so no tile holds one. */
  tiles: MoveTile[][];
}

export interface LevelExport {
  "ghosts-level": 1;
  name: string;
  move: MoveMapExport;
  render: {
    /** Metres per cell. */
    cell: number;
    size: [width: number, depth: number];
    /** Asset uid ↔ grid point, facing, metres above the cell floor, office finish. */
    placements: [uid: string, x: number, z: number, turn: Turn, rest?: number, finish?: string][];
    floors: [uid: string, x: number, z: number][];
    unwalkable: Cell[];
    /** Each side's deployment. Files from before sides held one plain list (read as side a). */
    spawns: Spawns;
    objective?: Cell;
    lighting: LevelLighting;
    /** A sixth element, 1, marks a night-only light; older files have five. */
    lights: [x: number, z: number, color: number, intensity: number, height: number, night?: number][];
    surroundings?: Surroundings;
  };
}

/**
 * The tile grid the rules see. Cell footprints: `cover` (the free-standing
 * barrier, a crate) is an Obstacle, low cover to the tiles beside it that a
 * unit passes over but never stands on; the editor's `obstacle` footprint is
 * Unwalkable, `solid` is Wall. Edge assets write cover levels onto the sides
 * of both adjacent tiles — high for a solid wall, glazing and tall fences (the
 * contract has no see-through blocker, so they block sight too), low for low
 * partitions, nothing for a door; a `lowRim` footprint (a car) writes low sides
 * round its cells the same way. Painted unwalkable tiles stay Unwalkable;
 * where claims overlap a cell the strongest wins (wall, unwalkable, obstacle,
 * then edge cover). Destructibility stays with
 * the render props for now.
 */
export function toMoveMap(level: Level): MoveMapExport {
  const walls = new Set<string>();
  const props = new Set<string>();
  const pits = new Set<string>(level.unwalkable.filter((c) => inLevel(level, c)).map(key));
  const sides = new Map<string, [number, number, number, number]>();
  const side = (cell: Cell, index: 0 | 1 | 2 | 3, value: number) => {
    if (!inLevel(level, cell)) return;
    const entry = sides.get(key(cell)) ?? [0, 0, 0, 0];
    entry[index] = Math.max(entry[index], value);
    sides.set(key(cell), entry);
  };
  for (const p of level.placements) {
    const spec = assetByUid(p.asset);
    if (!spec) continue;
    if (spec.place === "edge") {
      const value = spec.footprint === "solid" || spec.footprint === "obstacle" ? HIGH : spec.footprint === "none" ? 0 : LOW;
      if (!value) continue;
      const e = canonicalEdge(p.at, p.turn);
      const [near, far] = edgeCells(p.at, p.turn);
      // Sides order is [left, top, right, bottom]: west, north, east, south.
      if (e.side === "n") {
        side(near, 1, value);
        side(far, 3, value);
      } else {
        side(near, 0, value);
        side(far, 2, value);
      }
      continue;
    }
    if (spec.footprint === "none") continue;
    const own = placementCells(spec, p);
    if (spec.lowRim) {
      const mine = new Set(own.map(key));
      // Sides order is [left, top, right, bottom]; the far tile's side is the opposite one.
      for (const cell of own)
        ([[-1, 0], [0, -1], [1, 0], [0, 1]] as const).forEach(([dx, dz], i) => {
          const far: Cell = [cell[0] + dx, cell[1] + dz];
          if (mine.has(key(far))) return;
          side(cell, i as 0 | 1 | 2 | 3, LOW);
          side(far, ((i + 2) % 4) as 0 | 1 | 2 | 3, LOW);
        });
    }
    for (const cell of own) {
      if (!inLevel(level, cell)) continue;
      if (spec.footprint === "solid") walls.add(key(cell));
      else if (spec.footprint === "obstacle") pits.add(key(cell));
      else props.add(key(cell));
    }
  }
  const tiles: MoveTile[][] = [];
  for (let z = 0; z < level.depth; z++) {
    const row: MoveTile[] = [];
    for (let x = 0; x < level.width; x++) {
      const name = key([x, z]);
      const cover = sides.get(name);
      if (walls.has(name)) row.push({ t: "wall" });
      else if (pits.has(name)) row.push({ t: "unwalkable" });
      else if (props.has(name)) row.push({ t: "obstacle" });
      else if (cover) row.push({ t: "cover", sides: cover });
      else row.push({ t: "empty" });
    }
    tiles.push(row);
  }
  return { size: [level.depth, level.width], turn: 0, tiles };
}

export function exportLevel(level: Level): LevelExport {
  return {
    "ghosts-level": 1,
    name: level.name,
    move: toMoveMap(level),
    render: {
      cell: CELL,
      size: [level.width, level.depth],
      placements: level.placements.map((p) => {
        const rest = Math.round(restHeight(level, p) * 1000) / 1000;
        if (p.finish) return [p.asset, p.at[0], p.at[1], p.turn, rest, p.finish];
        return rest ? [p.asset, p.at[0], p.at[1], p.turn, rest] : [p.asset, p.at[0], p.at[1], p.turn];
      }),
      floors: level.floors.map((f) => [f.floor, f.at[0], f.at[1]]),
      unwalkable: level.unwalkable,
      spawns: { a: level.spawns.a, b: level.spawns.b },
      ...(level.objective ? { objective: level.objective } : {}),
      lighting: level.lighting,
      lights: level.lights.map((l) => l.night ? [l.at[0], l.at[1], l.color, l.intensity, l.height, 1] : [l.at[0], l.at[1], l.color, l.intensity, l.height]),
      ...(level.surroundings ? { surroundings: level.surroundings } : {}),
    },
  };
}

/**
 * A level read back from an export. Placements whose uid this build does not
 * know, or that no longer fit, are dropped and counted, so a save outlives
 * removed assets. Mounted items import after everything they rest on. A save
 * from before deployment had sides (one plain list) moves it all to side a
 * and says so in `migrated`: side b is then still to place.
 */
export function importLevel(data: unknown): { level: Level; dropped: number; migrated: boolean } {
  const file = data as Partial<LevelExport>;
  if (file?.["ghosts-level"] !== 1 || !file.render) throw new Error("Not a ghosts level file");
  const r = file.render;
  const level = newLevel(r.size?.[0] ?? 18, r.size?.[1] ?? 14);
  level.name = typeof file.name === "string" ? file.name : "untitled";
  const legacy = Array.isArray(r.spawns);
  const spawns = (r.spawns ?? { a: [], b: [] }) as Spawns | Cell[];
  const read = (list: unknown) =>
    (Array.isArray(list) ? (list as Cell[]) : [])
      .filter((c) => Array.isArray(c) && inLevel(level, c))
      .map((c): Cell => [c[0], c[1]]);
  if (Array.isArray(spawns)) level.spawns = { a: read(spawns), b: [] };
  else {
    const a = read(spawns.a);
    const taken = new Set(a.map(key));
    level.spawns = { a, b: read(spawns.b).filter((c) => !taken.has(key(c))) };
  }
  level.unwalkable = (r.unwalkable ?? []).filter((c) => inLevel(level, c));
  if (r.objective && inLevel(level, r.objective)) level.objective = r.objective;
  if (r.lighting?.time) level.lighting = r.lighting;
  if (r.surroundings && typeof r.surroundings === "object") level.surroundings = r.surroundings;
  level.lights = (r.lights ?? [])
    .filter(([x, z]) => inLevel(level, [x, z]))
    .map(([x, z, color, intensity, height, night]) => ({
      at: [x, z] as Cell,
      color: color ?? 0xffe4ad,
      intensity: intensity ?? 6,
      height: height ?? 2.6,
      ...(night ? { night: true } : {}),
    }));
  let dropped = 0;
  const seen = new Set<string>();
  for (const [uid, x, z] of r.floors ?? []) {
    const at: Cell = [x, z];
    if (floorByUid(uid) && inLevel(level, at) && !seen.has(key(at))) {
      seen.add(key(at));
      level.floors.push({ floor: uid, at });
    } else dropped++;
  }
  const rows = (r.placements ?? []).map(([uid, x, z, turn, , finish]): Placement => ({
    asset: uid,
    at: [x, z],
    turn: ((turn ?? 0) % 4) as Turn,
    // A finish this build does not know falls back to the default scheme.
    ...(allFinishes.includes(finish as Finish) ? { finish: finish as Finish } : {}),
  }));
  // Two passes: whatever carries a desk or a wall lands before what mounts on it.
  for (const mounted of [false, true])
    for (const p of rows) {
      const spec = assetByUid(p.asset);
      if (!spec) {
        if (!mounted) dropped++;
        continue;
      }
      if (!!spec.mount !== mounted) continue;
      if (canPlace(level, p)) level.placements.push(p);
      else dropped++;
    }
  return { level, dropped, migrated: legacy && level.spawns.a.length > 0 };
}
