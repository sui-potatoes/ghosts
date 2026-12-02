// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * The Night Shift lane bot: the squad attacks with a plan. The level's lanes come out of its own
 * data (the tiles and the spawn positions of its `Preset`), the squad picks a plan over them, and
 * every turn every unit spends its AP on progress up its lane, a shot, a throw or a reload.
 *
 * - **Lanes** (`deriveLanes`): the shortest walk between the two spawns, then the shortest walk
 *   that keeps away from it, then one that keeps away from both: three corridors, named by where
 *   they run (west, centre, east by their mean column). Each lane has, for either side, its length,
 *   its cover stops (corridor tiles with cover toward the enemy's end, in the order a unit meets
 *   them), the step from which it sees each other lane, and the step where it reaches the enemy's
 *   spawn area. On Night Shift they are the open ground on the west, the car park and the doorway
 *   in the wall (the centre) and the corridor on the east.
 * - **Plans** (`choosePlan`): storm all three lanes (one unit a lane, a fourth doubling the lane
 *   with most cover stops), two lanes (a pair up the main lane, one unit up the lane with the
 *   longest lines), or one lane (the whole squad bounding up the lane with most cover). Which of the
 *   viable plans a game opens with comes from the game's ID and the side: the same game always
 *   plays the same, two games rarely do. Roles: the long rifle takes the lane with the longest
 *   sight lines and trails its lane's push; the armored leader takes the shortest lane and leads;
 *   the grenadier goes where the enemy is nearest. Re-read every turn: a lane whose unit died is
 *   dropped (the squad collapses to fewer lanes), and outnumbered the squad collapses to one lane,
 *   the one most of it is in.
 * - **Movement:** out of contact a unit bounds up its lane from cover stop to cover stop, both AP
 *   on the move, and the squad keeps an even front (lanes scaled to one length, no unit more than
 *   `FRONT_SLACK` ahead of the slowest, a trailing long rifle a few steps behind its lane's
 *   leader). It never ends a move in the open in sight of an enemy when a covered tile is in reach
 *   (a likely kill aside). Once one of the squad is in contact, the units still marching converge
 *   on the fight by the walk to the nearest enemy, which brings them in on its side or rear.
 * - **Contact:** the units in contact fight as the reference bot would: it is shown only them
 *   (targets, focus on the likeliest kill, flashbangs, frags, cover). A move it picks that would end
 *   alone within 4 of two enemies (one unit through the doorway into the north yard) is refused and
 *   it is asked again. Measured against the reference, this beat the lane bot's own fight scoring
 *   (31% for that against 46% for this in 3v3).
 * - **No passing:** a unit the fight leaves with AP reloads, or moves to a covered tile closer to
 *   the nearest enemy that is no more exposed (`FORCED_EXPOSURE`) and is not a lone push; the smoke
 *   goes over exposed units last. Only a unit with none of those holds, and `onPass` says why.
 *   Moving up at any exposure cost 10-15 points of win rate, so a unit in good cover may hold.
 * Deterministic but for the game's dice. On a level it has no data for, it plays `referencePolicy`.
 */

import type { GhostsAgent } from "./agent.ts";
import { referencePolicy, type Policy, type PolicyInput } from "./bot.ts";
import { levelMap, TESTNET_LEVELS, type LevelMap } from "./maps.ts";
import { spotKey, standable, walkSteps, type Spot } from "./night-shift-map.ts";
import {
    budgetOf,
    checkSquad,
    encodeSquad,
    loadoutUnlocked,
    squadPrice,
    UTILITY_NAMES,
    type Loadout,
    type RankedRules,
} from "./ranked.ts";
import {
    blastUnits,
    checkPath,
    coverBonus,
    damageRange,
    effectiveStats,
    GRENADE_DAMAGE,
    GRENADE_RADIUS,
    hasAction,
    lineOfSight,
    manhattan,
    parseAction,
    reachable,
    shotChance,
    type LegalAction,
} from "./rules.ts";
import { SANDBOX_LEVELS } from "./sandbox.ts";
import type { GameState, Tile, Unit } from "./types.ts";

// === Lanes ===

export type LaneName = "west" | "centre" | "east";

/** A lane as one side plays it: from its own spawn to the enemy's. */
export interface Lane {
    name: LaneName;
    /** The lane's walk, from this side's spawn to the enemy's. */
    path: Spot[];
    length: number;
    /** Tiles within `CORRIDOR` of the path: where the lane's units walk. */
    corridor: Set<string>;
    /** Steps to the enemy's spawn inside the corridor, for every corridor tile. */
    toEnemy: Map<string, number>;
    /** Corridor tiles with cover toward the enemy's end, nearest this side's spawn first. */
    stops: Spot[];
    /** The first path step from which a tile of the lane sees a tile of each other lane. */
    seesFrom: Partial<Record<LaneName, number>>;
    /** The first path step within `SPAWN_AREA` steps of the enemy's spawn. */
    reachesSpawnAt: number;
    /** The longest sight line along the lane (path tile to path tile), for the long rifle. */
    sightLine: number;
}

/** Tiles from the path that still count as the lane. */
const CORRIDOR = 2;
/** What a tile near an earlier lane costs a later one, per step of nearness: it keeps the lanes apart. */
const APART_COST = 4;
/** How far (walking) from an earlier lane a later one is pushed. */
const APART_RADIUS = 7;
/** Steps from a spawn that every lane shares: the spawn area. */
const SPAWN_AREA = 5;
/** The reach of a sight line between lanes (a rifle's range plus the 3 past it). */
const SIGHT = 7;

const HIGH = 2;
const NEIGHBOURS: {
    dx: number;
    dy: number;
    side: "top" | "bottom" | "left" | "right";
    back: "top" | "bottom" | "left" | "right";
}[] = [
    { dx: -1, dy: 0, side: "top", back: "bottom" },
    { dx: 1, dy: 0, side: "bottom", back: "top" },
    { dx: 0, dy: -1, side: "left", back: "right" },
    { dx: 0, dy: 1, side: "right", back: "left" },
];
const coverSide = (tile: Tile, side: "top" | "bottom" | "left" | "right") =>
    tile.kind === "cover" ? tile[side] : 0;
const walkable = (tile: Tile | undefined) =>
    tile !== undefined &&
    (tile.kind === "empty" || tile.kind === "cover" || tile.kind === "obstacle");

/**
 * The cheapest walk from any of `from` to any of `to`, a step costing 1 plus `cost` of the tile it
 * lands on; ties go to the first neighbour in a fixed order, so it is the same walk every time.
 */
function cheapestWalk(
    state: GameState,
    from: Spot[],
    to: Spot[],
    cost: (at: Spot) => number,
): Spot[] {
    const goal = new Set(to.map(spotKey));
    const best = new Map<string, number>();
    const back = new Map<string, string>();
    // a small grid: a plain scan for the cheapest open tile is enough
    const open = new Map<string, number>();
    for (const spot of from) {
        best.set(spotKey(spot), 0);
        open.set(spotKey(spot), 0);
    }
    while (open.size) {
        let key = "";
        let low = Infinity;
        for (const [k, v] of open) if (v < low || (v === low && k < key)) [key, low] = [k, v];
        open.delete(key);
        if (goal.has(key)) {
            const path: Spot[] = [];
            for (let k: string | undefined = key; k !== undefined; k = back.get(k)) {
                path.unshift(k.split(",").map(Number) as Spot);
            }
            return path;
        }
        const [x, y] = key.split(",").map(Number);
        const tile = state.tiles[x][y];
        for (const { dx, dy, side, back: opposite } of NEIGHBOURS) {
            const [nx, ny] = [x + dx, y + dy];
            const next = state.tiles[nx]?.[ny];
            if (!walkable(next)) continue;
            if (tile.kind === "obstacle" && next!.kind === "obstacle") continue;
            if (coverSide(tile, side) === HIGH || coverSide(next!, opposite) === HIGH) continue;
            const k = spotKey([nx, ny]);
            const total = low + 1 + cost([nx, ny]);
            if (total < (best.get(k) ?? Infinity)) {
                best.set(k, total);
                back.set(k, key);
                open.set(k, total);
            }
        }
    }
    return [];
}

/** The two halves of a level's positions: side 0's spawns (the first mover's), then side 1's. */
export function spawnsOf(positions: Spot[]): [Spot[], Spot[]] {
    const half = positions.length / 2;
    return [positions.slice(0, half), positions.slice(half)];
}

/** The tiles of `path` farther than `SPAWN_AREA` steps from both spawns: where lanes must differ. */
function between(path: Spot[], fromA: Map<string, number>, fromB: Map<string, number>): Spot[] {
    return path.filter(
        (at) =>
            (fromA.get(spotKey(at)) ?? 0) > SPAWN_AREA &&
            (fromB.get(spotKey(at)) ?? 0) > SPAWN_AREA,
    );
}

/**
 * The level's lanes, as the walks from side 0's spawn to side 1's: up to `count` of them, each the
 * cheapest walk once the tiles near the lanes before it cost `APART_COST` a step. A walk that
 * shares more than half of its tiles (spawn areas aside) with an earlier lane is not a lane of its
 * own and is dropped. Sorted west to east by their mean column, and named so when there are three.
 */
export function deriveLanePaths(
    state: GameState,
    positions: Spot[],
    count = 3,
): { name: LaneName; path: Spot[] }[] {
    const [a, b] = spawnsOf(positions);
    const fromA = walkSteps(state, a);
    const fromB = walkSteps(state, b);
    const paths: Spot[][] = [];
    const near = new Map<string, number>();
    for (let i = 0; i < count + 2 && paths.length < count; i++) {
        const path = cheapestWalk(state, a, b, (at) => (near.get(spotKey(at)) ?? 0) * APART_COST);
        if (!path.length) break;
        const middle = between(path, fromA, fromB);
        const shared = (other: Spot[]) => {
            const tiles = new Set(between(other, fromA, fromB).map(spotKey));
            return (
                middle.filter((at) => tiles.has(spotKey(at))).length / Math.max(1, middle.length)
            );
        };
        if (!paths.some((other) => shared(other) > 0.5)) paths.push(path);
        // the tiles a short walk from this lane (walls between count: a corridor behind a wall is
        // another lane even when it runs close) cost the next lanes more the nearer they are
        const fromLane = walkSteps(state, middle);
        for (const [key, d] of fromLane) {
            if (d <= APART_RADIUS) near.set(key, (near.get(key) ?? 0) + (APART_RADIUS + 1 - d));
        }
    }
    const meanColumn = (path: Spot[]) => path.reduce((sum, [, y]) => sum + y, 0) / path.length;
    paths.sort((p, q) => meanColumn(p) - meanColumn(q));
    const names: LaneName[] =
        paths.length === 3
            ? ["west", "centre", "east"]
            : paths.length === 2
              ? ["west", "east"]
              : ["centre"];
    return paths.map((path, i) => ({ name: names[i], path }));
}

/** Steps from `sources` to every tile, walking only inside `inside`. */
function stepsInside(state: GameState, sources: Spot[], inside: Set<string>): Map<string, number> {
    const all = walkSteps(state, sources);
    // a walk round the corridor's own walls: breadth first on the corridor alone
    const steps = new Map<string, number>();
    let frontier = sources.filter((s) => inside.has(spotKey(s)));
    frontier.forEach((s) => steps.set(spotKey(s), 0));
    for (let d = 1; frontier.length; d++) {
        const next: Spot[] = [];
        for (const [x, y] of frontier) {
            for (const { dx, dy } of NEIGHBOURS) {
                const key = spotKey([x + dx, y + dy]);
                if (!inside.has(key) || steps.has(key)) continue;
                // a step counts only where the walk on the whole ground can make it
                const here = all.get(spotKey([x, y]));
                const there = all.get(key);
                if (here === undefined || there === undefined || Math.abs(here - there) > 1)
                    continue;
                steps.set(key, d);
                next.push([x + dx, y + dy]);
            }
        }
        frontier = next;
    }
    return steps;
}

/** The lanes as `side` plays them: each walk turned to run from its own spawn, with its stops. */
export function lanesFor(state: GameState, positions: Spot[], side: number): Lane[] {
    const [a, b] = spawnsOf(positions);
    const [home, enemy] = side === 0 ? [a, b] : [b, a];
    const fromHome = walkSteps(state, home);
    const fromEnemy = walkSteps(state, enemy);
    const derived = deriveLanePaths(state, positions);
    const lanes = derived.map(({ name, path: forward }) => {
        const path = side === 0 ? forward : [...forward].reverse();
        const corridor = new Set<string>();
        for (const [x, y] of path) {
            for (let dx = -CORRIDOR; dx <= CORRIDOR; dx++) {
                for (let dy = -CORRIDOR; dy <= CORRIDOR; dy++) {
                    if (Math.abs(dx) + Math.abs(dy) > CORRIDOR) continue;
                    const tile = state.tiles[x + dx]?.[y + dy];
                    if (walkable(tile)) corridor.add(spotKey([x + dx, y + dy]));
                }
            }
        }
        const toEnemy = stepsInside(state, enemy, corridor);
        // a stop: a corridor tile with cover against a shot from 4 steps further up the lane
        const stops: Spot[] = [];
        for (const key of corridor) {
            const at = key.split(",").map(Number) as Spot;
            if (!standable(state.tiles[at[0]][at[1]]) || !toEnemy.has(key)) continue;
            const ahead = path.reduce(
                (top, p) =>
                    Math.abs((toEnemy.get(spotKey(p)) ?? 999) - (toEnemy.get(key)! - 4)) <
                    Math.abs((toEnemy.get(spotKey(top)) ?? 999) - (toEnemy.get(key)! - 4))
                        ? p
                        : top,
                path[path.length - 1],
            );
            if (manhattan(...ahead, ...at) > 0 && coverBonus(state, ...ahead, ...at) > 0)
                stops.push(at);
        }
        stops.sort(
            (p, q) =>
                toEnemy.get(spotKey(q))! - toEnemy.get(spotKey(p))! || p[0] - q[0] || p[1] - q[1],
        );
        let reachesSpawnAt = path.length - 1;
        for (let i = 0; i < path.length; i++) {
            if ((fromEnemy.get(spotKey(path[i])) ?? 99) <= SPAWN_AREA) {
                reachesSpawnAt = i;
                break;
            }
        }
        let sightLine = 0;
        for (let i = 0; i < path.length; i++) {
            if ((fromHome.get(spotKey(path[i])) ?? 0) <= SPAWN_AREA) continue;
            for (let j = i + 1; j < path.length; j++) {
                const d = manhattan(...path[i], ...path[j]);
                if (d > sightLine && lineOfSight(state, ...path[i], ...path[j])) sightLine = d;
            }
        }
        return {
            name,
            path,
            length: path.length - 1,
            corridor,
            toEnemy,
            stops,
            seesFrom: {},
            reachesSpawnAt,
            sightLine,
        } as Lane;
    });
    for (const lane of lanes) {
        for (const other of lanes) {
            if (other === lane) continue;
            for (let i = 0; i < lane.path.length; i++) {
                const sees = other.path.some(
                    (q) =>
                        manhattan(...lane.path[i], ...q) <= SIGHT &&
                        lineOfSight(state, ...lane.path[i], ...q),
                );
                if (sees && (fromHome.get(spotKey(lane.path[i])) ?? 0) > SPAWN_AREA) {
                    lane.seesFrom[other.name] = i;
                    break;
                }
            }
        }
    }
    return lanes;
}

// === Plans ===

export type PlanKind = "storm3" | "two_lanes" | "one_lane";
export type Role = "leader" | "sniper" | "grenadier" | "support";

export interface LanePlan {
    kind: PlanKind;
    /** The lanes in use, most important first. */
    lanes: LaneName[];
    /** Each unit's lane and role, by recruit ID. */
    assignment: Map<string, { lane: LaneName; role: Role }>;
}

/** A small deterministic hash: the same game and side always open with the same plan. */
function hash(text: string): number {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return h >>> 0;
}

/** Each unit's role: the long rifle, the grenadier (a frag), the leader (the most armor), support. */
export function rolesOf(units: Unit[]): Map<string, Role> {
    const ordered = [...units].sort((a, b) => (a.recruit < b.recruit ? -1 : 1));
    const roles = new Map<string, Role>();
    const free = () => ordered.filter((u) => !roles.has(u.recruit));
    const minRange = Math.min(...ordered.map((u) => u.stats.range));
    const sniper = free()
        .filter((u) => u.stats.range > minRange)
        .sort((a, b) => b.stats.range - a.stats.range || b.stats.damage - a.stats.damage)[0];
    if (sniper && ordered.length > 1) roles.set(sniper.recruit, "sniper");
    const grenadier = free().find((u) =>
        u.actions.some((a) => a.kind === "grenade" && (a.uses ?? 1) > 0),
    );
    if (grenadier) roles.set(grenadier.recruit, "grenadier");
    const leader = free().sort((a, b) => b.stats.armor - a.stats.armor || b.hpMax - a.hpMax)[0];
    if (leader) roles.set(leader.recruit, "leader");
    for (const unit of free()) roles.set(unit.recruit, "support");
    return roles;
}

/**
 * The plan of `side` for this turn. The opening plan is picked by the game's ID and the side from
 * the plans the squad can play; once the squad is outnumbered it collapses to one lane, and it
 * uses no more lanes than it has units.
 */
export function choosePlan(
    state: GameState,
    side: number,
    lanes: Lane[],
    force?: PlanKind,
): LanePlan {
    const mine = state.units.filter((u) => u.side === side);
    const enemies = state.units.filter((u) => u.side !== side);
    const byName = new Map(lanes.map((lane) => [lane.name, lane]));
    const names = lanes.map((lane) => lane.name);
    const shortest = [...lanes].sort(
        (a, b) => a.length - b.length || a.name.localeCompare(b.name),
    )[0].name;
    const longestLines = [...lanes].sort(
        (a, b) => b.sightLine - a.sightLine || a.name.localeCompare(b.name),
    )[0].name;
    const mostCover = [...lanes].sort(
        (a, b) => b.stops.length - a.stops.length || a.name.localeCompare(b.name),
    )[0].name;

    const size = state.mode.kind === "ranked" ? state.mode.size : Math.max(mine.length, 3);
    const options: { kind: PlanKind; lanes: LaneName[] }[] = [];
    if (names.length >= 3 && size >= 3)
        options.push({ kind: "storm3", lanes: [shortest, ...names.filter((n) => n !== shortest)] });
    if (names.length >= 2) {
        const second =
            longestLines !== shortest ? longestLines : names.find((n) => n !== shortest)!;
        options.push({ kind: "two_lanes", lanes: [shortest, second] });
        const alt = names.find((n) => n !== shortest && n !== second);
        if (alt) options.push({ kind: "two_lanes", lanes: [alt, shortest] });
    }
    options.push({ kind: "one_lane", lanes: [mostCover] });
    const forced = force ? options.filter((o) => o.kind === force) : [];
    const pool = forced.length ? forced : options;
    let plan = pool[hash(`${state.id}|${side}`) % pool.length];

    // re-read: outnumbered, one lane, the one most of the squad is in; never more lanes than units
    const laneOf = (unit: Unit) => nearestLane(lanes, [unit.x, unit.y]);
    if (mine.length < enemies.length && mine.length > 0 && plan.lanes.length > 1) {
        const counts = new Map<LaneName, number>();
        for (const unit of mine) counts.set(laneOf(unit), (counts.get(laneOf(unit)) ?? 0) + 1);
        const main = [...counts].sort(
            (a, b) => b[1] - a[1] || plan.lanes.indexOf(a[0]) - plan.lanes.indexOf(b[0]),
        )[0][0];
        plan = { kind: "one_lane", lanes: [main] };
    } else if (mine.length < plan.lanes.length) {
        plan = {
            kind: mine.length === 1 ? "one_lane" : "two_lanes",
            lanes: plan.lanes.slice(0, mine.length),
        };
    }

    // roles to lanes: the long rifle to the lane with the longest lines (if in use), the leader to
    // the first lane, the grenadier where the enemy is nearest, the rest to what is left
    const roles = rolesOf(mine);
    const assignment = new Map<string, { lane: LaneName; role: Role }>();
    const left = [...plan.lanes];
    const take = (lane: LaneName) => {
        const i = left.indexOf(lane);
        if (i >= 0) left.splice(i, 1);
        return lane;
    };
    const enemyNear = (lane: LaneName) => {
        const path = byName.get(lane)!.path;
        let low = 99;
        for (const e of enemies)
            for (const p of path) low = Math.min(low, manhattan(...p, e.x, e.y));
        return low;
    };
    const order: Role[] = ["leader", "sniper", "grenadier", "support"];
    const units = [...mine].sort(
        (a, b) =>
            order.indexOf(roles.get(a.recruit)!) - order.indexOf(roles.get(b.recruit)!) ||
            (a.recruit < b.recruit ? -1 : 1),
    );
    for (const unit of units) {
        const role = roles.get(unit.recruit)!;
        let lane: LaneName;
        if (plan.kind === "one_lane") lane = plan.lanes[0];
        else if (!left.length)
            lane =
                plan.kind === "storm3"
                    ? plan.lanes.includes(mostCover)
                        ? mostCover
                        : plan.lanes[0]
                    : plan.lanes[0];
        else if (role === "leader") lane = take(left[0]);
        else if (role === "sniper")
            lane = take(
                left.includes(longestLines) && plan.kind === "storm3"
                    ? longestLines
                    : left[left.length - 1],
            );
        else if (role === "grenadier") {
            const nearest = [...left].sort((p, q) => enemyNear(p) - enemyNear(q))[0];
            lane = take(plan.kind === "two_lanes" ? plan.lanes[0] : nearest);
        } else lane = take(plan.kind === "two_lanes" ? plan.lanes[0] : left[0]);
        assignment.set(unit.recruit, { lane, role });
    }
    return { ...plan, assignment };
}

/** The lane whose path passes nearest `at`. */
export function nearestLane(lanes: Lane[], at: Spot): LaneName {
    let best = lanes[0].name;
    let low = Infinity;
    for (const lane of lanes) {
        if (lane.corridor.has(spotKey(at))) {
            const d = Math.min(...lane.path.map((p) => manhattan(...p, ...at)));
            if (d < low) [best, low] = [lane.name, d];
        }
    }
    if (low < Infinity) return best;
    for (const lane of lanes) {
        const d = Math.min(...lane.path.map((p) => manhattan(...p, ...at)));
        if (d < low) [best, low] = [lane.name, d];
    }
    return best;
}

// === Reading the fight ===

/** What a kill is worth past the hit points it takes: a dead enemy shoots nobody. */
const KILL_BONUS = 6;
/** Out of contact, what one step up the lane is worth (in hit points). */
const PROGRESS = 0.6;
/** In contact, what one step closer to shooting range of the nearest enemy is worth. */
const CLOSE_IN = 0.5;
/** What the damage a unit can expect back on a tile weighs. */
const EXPOSURE = 0.6;
/** In contact, what each step a move takes away from the nearest enemy costs. */
const RETREAT = 0.6;
/** A squadmate within a grenade's radius of the tile, while the enemy carries one. */
const CROWD = 1.5;
/** Lanes are measured as if this long, so a long lane and a short one advance together. */
const NORMAL_LANE = 24;
/** A tile from which a target has no cover against the unit. */
const FLANK = 1.5;
/** Ending a move open to an enemy that can shoot it. */
const OPEN = 2.5;
/** A unit is in contact once an enemy is this many steps past its own range and mobility. */
const CONTACT = 2;
/** The squad's front: no unit more than this many lane steps ahead of the slowest lane. */
const FRONT_SLACK = 4;
/** A trailing long rifle keeps this many steps behind its lane's leader. */
const TRAIL = 2;
/** A unit the fight left idle moves up only to a tile at most this much more exposed than its own. */
const FORCED_EXPOSURE = 0.5;
/** A move ending this close to two enemies, with no squadmate within `SUPPORT`, is a lone push. */
const LONE_PUSH = 4;
const SUPPORT = 5;
/** A frag is thrown for at least this much (damage, kills, cover blown). */
const FRAG_MIN = 4;
/** A flashbang is thrown when it takes at least this much expected damage off the enemy's turn. */
const FLASH_MIN = 2.5;
/** A smoke is thrown when it takes at least this much expected damage off the squad. */
const SMOKE_MIN = 2;

interface Field {
    state: GameState;
    side: number;
    mine: Unit[];
    enemies: Unit[];
    shooters: Unit[];
    /** Every tile each enemy shooter can stand on next turn, its own included. */
    reach: Map<Unit, Spot[]>;
    /** Steps to the nearest enemy from every tile. */
    toEnemy: Map<string, number>;
    exposure: Map<string, number>;
}

function fieldOf(state: GameState, side: number): Field {
    const mine = state.units.filter((u) => u.side === side);
    const enemies = state.units.filter((u) => u.side !== side);
    const shooters = enemies.filter((u) => hasAction(u, "attack") && effectiveStats(u).aim > 0);
    const reach = new Map<Unit, Spot[]>();
    for (const enemy of shooters) {
        const tiles: Spot[] = [[enemy.x, enemy.y]];
        if (enemy.ammo > 0 && hasAction(enemy, "move")) {
            for (const key of reachable(state, enemy).keys())
                tiles.push(key.split(",").map(Number) as Spot);
        }
        reach.set(enemy, tiles);
    }
    const toEnemy = walkSteps(
        state,
        enemies.map((e) => [e.x, e.y] as Spot),
    );
    return { state, side, mine, enemies, shooters, reach, toEnemy, exposure: new Map() };
}

/** One shot of `shooter` from `from` at `target`: its expected damage plus the kill, and the kill chance. */
function shotAt(
    state: GameState,
    shooter: Unit,
    from: Spot,
    target: Unit,
    aimDown = 0,
): { value: number; kill: number; chance: number } {
    const stats = effectiveStats(shooter);
    const aimed = aimDown ? { ...stats, aim: Math.max(0, stats.aim - aimDown) } : stats;
    const theirs = effectiveStats(target);
    const chance =
        shotChance(state, aimed, from[0], from[1], target.x, target.y, theirs.defense) ?? 0;
    if (!chance) return { value: 0, kill: 0, chance: 0 };
    const { min, max } = damageRange(aimed, target);
    const kills = Math.min(1, Math.max(0, (max - target.hp + 1) / (max - min + 1)));
    const lands = (chance / 100) * (aimed.canBeDodged ? 1 - Math.min(100, theirs.dodge) / 100 : 1);
    return {
        value: lands * (Math.min(target.hp, (min + max) / 2) + kills * KILL_BONUS),
        kill: lands * kills,
        chance,
    };
}

/** The damage `unit` can expect on `at` over the enemy's next turn: every shooter's best shot at it. */
function exposureAt(field: Field, unit: Unit, at: Spot): number {
    const key = `${unit.recruit}@${spotKey(at)}`;
    const known = field.exposure.get(key);
    if (known !== undefined) return known;
    const moved = { ...unit, x: at[0], y: at[1] };
    let total = 0;
    for (const enemy of field.shooters) {
        let best = 0;
        for (const tile of field.reach.get(enemy)!) {
            if (manhattan(...tile, ...at) > enemy.stats.range + 3) continue;
            const shot = shotAt(field.state, enemy, tile, moved).value;
            const weight = tile[0] === enemy.x && tile[1] === enemy.y ? 1 : 0.7;
            best = Math.max(best, shot * weight);
        }
        total += best;
    }
    field.exposure.set(key, total);
    return total;
}

/** Whether `at` is open: an enemy shooter that sees it gets no cover from it. */
function isOpen(field: Field, at: Spot): boolean {
    return field.shooters.some(
        (enemy) =>
            manhattan(enemy.x, enemy.y, ...at) <= enemy.stats.range + 3 &&
            lineOfSight(field.state, enemy.x, enemy.y, ...at) &&
            coverBonus(field.state, enemy.x, enemy.y, ...at) === 0,
    );
}

/** Whether a unit on `at` has a flank: an enemy in its sight and reach with no cover against it. */
function flanks(field: Field, unit: Unit, at: Spot): boolean {
    return field.enemies.some(
        (enemy) =>
            manhattan(enemy.x, enemy.y, ...at) <= unit.stats.range + 1 &&
            lineOfSight(field.state, ...at, enemy.x, enemy.y) &&
            coverBonus(field.state, ...at, enemy.x, enemy.y) === 0,
    );
}

// === The turn ===

interface Ctx {
    field: Field;
    lanes: Map<LaneName, Lane>;
    plan: LanePlan;
    /** The squad's front: the least lane progress among the units out of contact, by lane. */
    front: number;
    leaders: Map<LaneName, number>;
    /** Whether an enemy still carries a frag or a flashbang. */
    grenades: boolean;
    /** Whether one of the squad is in contact: the others converge (`converge` option). */
    contested: boolean;
}

/** Steps a tile still has to go up `lane` (inside the corridor), or that plus the walk back to it. */
function laneLeft(lane: Lane, at: Spot, toCorridor: Map<string, number>): number {
    const inside = lane.toEnemy.get(spotKey(at));
    if (inside !== undefined) return inside;
    return lane.length + 2 * (toCorridor.get(spotKey(at)) ?? 30);
}

const corridorSteps = new Map<string, Map<string, number>>();
function stepsToCorridor(state: GameState, lane: Lane): Map<string, number> {
    const key = `${lane.name}|${lane.path.length}|${spotKey(lane.path[0])}`;
    let steps = corridorSteps.get(key);
    if (!steps) {
        steps = walkSteps(
            state,
            [...lane.corridor].map((k) => k.split(",").map(Number) as Spot),
        );
        if (corridorSteps.size > 64) corridorSteps.clear();
        corridorSteps.set(key, steps);
    }
    return steps;
}

interface Option {
    id: string;
    score: number;
    kind: "shoot" | "move" | "move_shoot" | "reload";
    kill?: number;
    /** Where a move ends, and whether that is open to an enemy. */
    to?: Spot;
    open?: boolean;
}

const inContact = (field: Field, unit: Unit, at: Spot = [unit.x, unit.y]) =>
    (field.toEnemy.get(spotKey(at)) ?? 99) <= unit.stats.mobility + unit.stats.range + CONTACT;

/** What ending on `at` is worth to `unit`, before any shot: progress or closing in, exposure, cover, flank. */
function standing(ctx: Ctx, unit: Unit, at: Spot, open: boolean): number {
    const { field } = ctx;
    const assigned = ctx.plan.assignment.get(unit.recruit);
    const lane = assigned ? ctx.lanes.get(assigned.lane)! : undefined;
    let score = -EXPOSURE * exposureAt(field, unit, at);
    if (open) score -= OPEN;
    if (flanks(field, unit, at)) score += FLANK;
    // two of the squad side by side are one grenade
    for (const mate of field.mine) {
        if (mate === unit || manhattan(mate.x, mate.y, ...at) > GRENADE_RADIUS) continue;
        score -= ctx.grenades ? CROWD : CROWD / 3;
    }
    if (inContact(field, unit)) {
        const near = field.toEnemy.get(spotKey(at)) ?? 99;
        const now = field.toEnemy.get(spotKey([unit.x, unit.y])) ?? 99;
        score -= CLOSE_IN * Math.max(0, near - unit.stats.range);
        // backing off is paid for: a unit in a fight holds its ground or closes
        if (near > now) score -= RETREAT * (near - now);
        if (lane) score -= 0.15 * laneLeft(lane, at, stepsToCorridor(field.state, lane));
    } else if (ctx.contested) {
        // a lane is in a fight: the rest of the squad converges on it, round the enemy's side or rear
        // (a flank is what the bonus above pays for), the walk to the nearest enemy what counts
        score -= PROGRESS * (field.toEnemy.get(spotKey(at)) ?? 99);
    } else if (lane) {
        let left = normalLeft(lane, at, field.state);
        // an even front: no lane runs ahead of the slowest; a long rifle trails its leader
        const cap = Math.max(
            ctx.front - FRONT_SLACK,
            assigned!.role === "sniper" ? (ctx.leaders.get(lane.name) ?? 0) + TRAIL : 0,
        );
        // ahead of the front a unit gains nothing more: it waits in cover for the others
        if (left < cap) left = cap;
        score -= PROGRESS * left;
        // a cover stop is where a bound ends
        if (lane.stops.some((s) => s[0] === at[0] && s[1] === at[1])) score += 0.5;
    }
    return score;
}

/** The lane steps left from `at`, scaled to a common length: lanes of different lengths keep one front. */
function normalLeft(lane: Lane, at: Spot, state: GameState): number {
    return (
        (laneLeft(lane, at, stepsToCorridor(state, lane)) * NORMAL_LANE) / Math.max(1, lane.length)
    );
}

/** Every order `unit` could give now, scored; never "stand still with AP". */
function optionsOf(ctx: Ctx, unit: Unit, legal: LegalAction[]): Option[] {
    const { field, state } = { field: ctx.field, state: ctx.field.state };
    const here: Spot = [unit.x, unit.y];
    const own = (a: LegalAction) => a.unit?.[0] === unit.x && a.unit?.[1] === unit.y;
    const loaded = hasAction(unit, "attack") && unit.ammo > 0 && effectiveStats(unit).aim > 0;
    const attackId = (target: Unit) =>
        legal.find(
            (a) => a.kind === "attack" && own(a) && a.to![0] === target.x && a.to![1] === target.y,
        )?.id;
    const bestShot = (from: Spot) => {
        let best: { value: number; kill: number; target?: Unit } = { value: 0, kill: 0 };
        for (const enemy of field.enemies) {
            const shot = shotAt(state, unit, from, enemy);
            if (shot.chance > 0 && shot.value > best.value) best = { ...shot, target: enemy };
        }
        return best;
    };
    const options: Option[] = [];
    const hereOpen = isOpen(field, here);
    const stay = standing(ctx, unit, here, hereOpen);
    if (loaded) {
        const shot = bestShot(here);
        const id = shot.target && attackId(shot.target);
        if (id) options.push({ id, kind: "shoot", score: shot.value + stay, kill: shot.kill });
    }
    const reload = legal.find((a) => a.kind === "reload" && own(a));
    if (reload) {
        const need = unit.ammo === 0 ? 3 : 0.3 * (unit.ammoMax - unit.ammo);
        // behind cover: in the open the reload waits for a move into cover
        options.push({
            id: reload.id,
            kind: "reload",
            score: stay + need - (hereOpen && unit.ap >= 2 ? 2 : 0),
        });
    }
    if (legal.some((a) => a.kind === "move" && own(a))) {
        const moves = reachable(state, unit);
        const tiles: { at: Spot; path: number[]; open: boolean }[] = [];
        for (const [key, path] of moves) {
            const at = key.split(",").map(Number) as Spot;
            tiles.push({ at, path, open: isOpen(field, at) });
        }
        const anyCovered = tiles.some((t) => !t.open);
        for (const { at, path, open } of tiles) {
            const id = `move:${unit.x},${unit.y}:${path.map((d) => ({ 1: "u", 2: "r", 4: "d", 8: "l" })[d]).join("")}`;
            const base = standing(ctx, unit, at, open);
            if (unit.ap >= 2 && loaded) {
                const shot = bestShot(at);
                if (shot.target && shot.value > 0) {
                    if (!(open && anyCovered && shot.kill < 0.5)) {
                        options.push({
                            id,
                            kind: "move_shoot",
                            score: base + shot.value,
                            kill: shot.kill,
                        });
                    }
                }
            }
            if (open && anyCovered) continue;
            options.push({ id, kind: "move", score: base, to: at, open });
        }
    }
    return options;
}

/** The frag or flashbang worth throwing now, if any. */
function throwNow(ctx: Ctx, legal: LegalAction[]): string | null {
    const { field, state } = { field: ctx.field, state: ctx.field.state };
    let best: { id: string; value: number } | null = null;
    for (const action of legal) {
        if ((action.kind !== "grenade" && action.kind !== "flashbang") || action.alliesHit)
            continue;
        const [tx, ty] = action.to!;
        const hit = blastUnits(state, tx, ty, GRENADE_RADIUS).filter((u) => u.side !== field.side);
        if (!hit.length) continue;
        let value = 0;
        if (action.kind === "grenade") {
            for (const enemy of hit) {
                const dealt = Math.max(1, GRENADE_DAMAGE - enemy.stats.armor);
                value += Math.min(dealt, enemy.hp) + (dealt >= enemy.hp ? KILL_BONUS : 0);
                // cover it blows away: the enemy behind it is in the open for the squad
                const covered = field.mine.some(
                    (m) => coverBonus(state, m.x, m.y, enemy.x, enemy.y) > 0,
                );
                if (covered) value += 1.5;
            }
            if (value < FRAG_MIN && hit.length < 2) continue;
        } else {
            // the fire the dazed enemies would have put on the squad next turn
            for (const enemy of hit) {
                if (!field.shooters.includes(enemy)) continue;
                value += Math.max(
                    0,
                    ...field.mine.map((m) => shotAt(state, enemy, [enemy.x, enemy.y], m).value),
                );
            }
            if (value < FLASH_MIN) continue;
        }
        if (!best || value > best.value) best = { id: action.id, value };
    }
    return best?.id ?? null;
}

/** The smoke worth throwing over the squad's exposed units, if any. */
function smokeNow(ctx: Ctx, legal: LegalAction[]): string | null {
    const { field, state } = { field: ctx.field, state: ctx.field.state };
    let best: { id: string; value: number } | null = null;
    for (const action of legal) {
        if (action.kind !== "smoke_grenade") continue;
        const [tx, ty] = action.to!;
        const cloud = blastUnits(state, tx, ty, GRENADE_RADIUS);
        let value = 0;
        for (const unit of cloud) {
            if (unit.side !== field.side) continue;
            const exposed = exposureAt(field, unit, [unit.x, unit.y]);
            const smoked = {
                ...unit,
                effects: [...unit.effects, { kind: "smoke" as const, turns: 2 }],
            };
            const after = { ...field, exposure: new Map<string, number>() };
            value += exposed - exposureAt(after, smoked, [unit.x, unit.y]);
        }
        if (value >= SMOKE_MIN && (!best || value > best.value)) best = { id: action.id, value };
    }
    return best?.id ?? null;
}

export interface LanesOptions {
    levels?: Readonly<Record<string, LevelMap>>;
    /** Told why units end a turn with AP left (they hold: nothing useful and safe to do). */
    onPass?: (reason: string) => void;
    /**
     * Who fights once in contact: `reference` (the default) hands the units in contact to the
     * reference bot's shot-by-shot evaluation and keeps the lanes, the no-pass rule and the smoke
     * for itself; `own` scores every order itself (an experiment).
     */
    fight?: "reference" | "own";
    /** Once a lane is in a fight, the units out of contact converge on it (default) or keep marching. */
    converge?: boolean;
    /** Experiments: open with this kind of plan every game. */
    plan?: PlanKind;
    /** Told the plan every time the policy decides (traces). */
    onPlan?: (plan: LanePlan, turn: number) => void;
}

const KNOWN_LEVELS: Readonly<Record<string, LevelMap>> = { ...TESTNET_LEVELS, ...SANDBOX_LEVELS };
const laneCache = new Map<string, Lane[]>();

/** The lanes of the game's level for `side`, or null on a level it does not know. */
export function gameLanes(state: GameState, side: number, levels = KNOWN_LEVELS): Lane[] | null {
    const level = state.level ? levelMap(state.level, levels) : null;
    // Night Shift only: other levels stay with the reference bot
    if (!level || level.name !== "Night Shift") return null;
    if (level.positions.some(([x, y]) => x >= state.rows || y >= state.cols)) return null;
    // lanes are the level's: read once from the ground as first seen, not again after every frag
    const key = `${state.level}|${side}`;
    let lanes = laneCache.get(key);
    if (!lanes) {
        lanes = lanesFor(state, level.positions, side);
        if (lanes.length === 0) return null;
        if (laneCache.size > 32) laneCache.clear();
        laneCache.set(key, lanes);
    }
    return lanes;
}

export function nightShiftLanesPolicyWith(options: LanesOptions = {}): Policy {
    return (input) => decide(input, options);
}

/** The lane bot, as a `Policy`. */
export const nightShiftLanesPolicy: Policy = nightShiftLanesPolicyWith();

function decide(input: PolicyInput, options: LanesOptions): string[] | Promise<string[]> {
    const { state, side, legal } = input;
    const lifecycle = legal.find((a) => a.kind === "deploy" || a.kind === "complete");
    if (lifecycle) return [lifecycle.id];
    if (!legal.some((a) => a.kind === "next_turn")) return referencePolicy(input);
    const laneList = gameLanes(state, side, options.levels ?? KNOWN_LEVELS);
    if (!laneList) return referencePolicy(input);

    const field = fieldOf(state, side);
    if (!field.enemies.length) return ["next_turn"];
    const plan = choosePlan(state, side, laneList, options.plan);
    const lanes = new Map(laneList.map((lane) => [lane.name, lane]));
    // the front: the slowest lane's progress among units still out of contact
    const left = (unit: Unit) =>
        normalLeft(lanes.get(plan.assignment.get(unit.recruit)!.lane)!, [unit.x, unit.y], state);
    const marching = field.mine.filter((u) => !inContact(field, u));
    const front = marching.length ? Math.max(...marching.map(left)) : 0;
    const leaders = new Map<LaneName, number>();
    for (const unit of field.mine) {
        const { lane, role } = plan.assignment.get(unit.recruit)!;
        if (role === "sniper") continue;
        leaders.set(lane, Math.min(leaders.get(lane) ?? Infinity, left(unit)));
    }
    const grenades = field.enemies.some((e) =>
        e.actions.some(
            (a) => (a.kind === "grenade" || a.kind === "flashbang") && (a.uses ?? 1) > 0,
        ),
    );
    const contested = options.converge !== false && field.mine.some((u) => inContact(field, u));
    const ctx: Ctx = { field, lanes, plan, front, leaders, grenades, contested };
    options.onPlan?.(plan, state.turn);

    if (options.fight !== "own") return hybrid(input, ctx, options);

    // throws first: a frag or a flashbang worth it, before the shots it sets up
    const thrown = throwNow(ctx, legal);
    if (thrown) return [thrown];

    const active = field.mine
        .filter((u) => u.ap > 0)
        .sort((a, b) => (a.recruit < b.recruit ? -1 : 1));
    const planned = active
        .map((unit) => {
            const opts = optionsOf(ctx, unit, legal);
            const best = opts.reduce<Option | null>(
                (top, o) => (!top || o.score > top.score + 1e-9 ? o : top),
                null,
            );
            return { unit, best };
        })
        .filter((p): p is { unit: Unit; best: Option } => p.best !== null);

    // focus fire: shots from where units stand, the likeliest kill first
    const shots = planned.filter((p) => p.best.kind === "shoot");
    if (shots.length) {
        return [
            shots.reduce((top, p) => ((p.best.kill ?? 0) > (top.best.kill ?? 0) + 1e-9 ? p : top))
                .best.id,
        ];
    }
    // then the moves, leaders first so the rest bound behind them, a long rifle last
    const order: Role[] = ["leader", "grenadier", "support", "sniper"];
    const moves = planned
        .filter((p) => p.best.kind !== "reload")
        .sort(
            (a, b) =>
                order.indexOf(plan.assignment.get(a.unit.recruit)!.role) -
                    order.indexOf(plan.assignment.get(b.unit.recruit)!.role) ||
                (a.unit.recruit < b.unit.recruit ? -1 : 1),
        );
    if (moves.length) return [moves[0].best.id];
    const reloads = planned.filter((p) => p.best.kind === "reload");
    // smoke before the last reloads: the cloud covers the squad through the enemy's turn
    const smoke = smokeNow(ctx, legal);
    if (smoke && !reloads.length) return [smoke];
    if (reloads.length) return [reloads[0].best.id];
    if (smoke) return [smoke];
    const idle = field.mine.filter((u) => u.ap > 0);
    if (idle.length) {
        options.onPass?.(
            `turn ${state.turn}: ${idle.map((u) => `${u.x},${u.y}`).join(" ")} have AP and no legal move, shot, throw or reload`,
        );
    }
    return ["next_turn"];
}

/**
 * The default turn: units out of contact march their lanes; units in contact fight as the
 * reference bot would (it is shown only them); a unit the reference would leave idle with AP
 * reloads, or moves up (its lane, or toward the nearest enemy) to a covered tile; then the smoke.
 */
function hybrid(input: PolicyInput, ctx: Ctx, options: LanesOptions): string[] {
    const { state, side, legal } = input;
    const { field } = ctx;
    const engaged = new Set(field.mine.filter((u) => inContact(field, u)).map((u) => u.recruit));
    const unitOf = (a: LegalAction) =>
        a.unit ? field.mine.find((u) => u.x === a.unit![0] && u.y === a.unit![1]) : undefined;

    // the fight: the reference bot, on the units in contact only
    if (engaged.size) {
        const view = {
            ...state,
            units: state.units.map((u) =>
                u.side === side && !engaged.has(u.recruit) ? { ...u, ap: 0 } : u,
            ),
        };
        const vetoed = new Set<string>();
        for (let ask = 0; ask <= field.mine.length; ask++) {
            const shown = legal.filter((a) => {
                const unit = unitOf(a);
                if (unit && a.kind === "move" && vetoed.has(unit.recruit)) return false;
                return !unit || engaged.has(unit.recruit);
            });
            const ids = referencePolicy({ ...input, state: view, legal: shown }) as string[];
            if (!ids.length || ids[0] === "next_turn") break;
            // no lone push: a move that ends alone next to two enemies is refused, and asked again
            const lone = alonePush(field, ids[0]);
            if (!lone) return ids;
            vetoed.add(lone);
        }
    }

    // the march: everyone else up their lanes, leaders first, a long rifle last
    const order: Role[] = ["leader", "grenadier", "support", "sniper"];
    const marching = field.mine
        .filter((u) => u.ap > 0 && !engaged.has(u.recruit))
        .sort(
            (a, b) =>
                order.indexOf(ctx.plan.assignment.get(a.recruit)!.role) -
                    order.indexOf(ctx.plan.assignment.get(b.recruit)!.role) ||
                (a.recruit < b.recruit ? -1 : 1),
        );
    for (const unit of marching) {
        const best = bestOf(optionsOf(ctx, unit, legal));
        if (best) return [best.id];
    }

    // no idle AP: a unit the fight left with AP reloads or moves up into cover
    for (const unit of field.mine.filter((u) => u.ap > 0 && engaged.has(u.recruit))) {
        const opts = optionsOf(ctx, unit, legal);
        const reload = opts.find((o) => o.kind === "reload" && unit.ammo < unit.ammoMax);
        if (reload) return [reload.id];
        const here = field.toEnemy.get(spotKey([unit.x, unit.y])) ?? 99;
        const exposed = exposureAt(field, unit, [unit.x, unit.y]);
        const up = opts
            .filter((o) => o.kind === "move" && o.to && !o.open)
            .filter((o) => (field.toEnemy.get(spotKey(o.to!)) ?? 99) < here)
            // and no more exposed than it is: a unit holding good cover is not fed into fire
            .filter((o) => exposureAt(field, unit, o.to!) <= exposed + FORCED_EXPOSURE)
            .filter((o) => !alonePush(field, o.id));
        const best = bestOf(up);
        if (best) return [best.id];
    }
    const smoke = smokeNow(ctx, legal);
    if (smoke) return [smoke];
    const idle = field.mine.filter((u) => u.ap > 0);
    if (idle.length) {
        options.onPass?.(
            `turn ${state.turn}: ${idle.map((u) => `${u.x},${u.y}`).join(" ")} hold: no shot worth it, ` +
                `no covered tile closer to the enemy, weapon full`,
        );
    }
    return ["next_turn"];
}

/**
 * The recruit whose move `id` ends within `LONE_PUSH` steps of two enemies or more with no
 * squadmate within `SUPPORT` of the tile: one unit walking alone into the enemy's group (through
 * the doorway into the north yard, say). Null for any other order.
 */
function alonePush(field: Field, id: string): string | null {
    if (!id.startsWith("move:")) return null;
    const action = parseAction(id);
    if (action.kind !== "move") return null;
    const unit = field.mine.find((u) => u.x === action.x && u.y === action.y);
    const end = unit && checkPath(field.state, action.x, action.y, action.path);
    if (!unit || !end) return null;
    const close = field.enemies.filter((e) => manhattan(e.x, e.y, ...end) <= LONE_PUSH).length;
    const support = field.mine.some((m) => m !== unit && manhattan(m.x, m.y, ...end) <= SUPPORT);
    return close >= 2 && !support ? unit.recruit : null;
}

const bestOf = (opts: Option[]) =>
    opts.reduce<Option | null>((top, o) => (!top || o.score > top.score + 1e-9 ? o : top), null);

// === The squad ===

const FRAG = UTILITY_NAMES.indexOf("frag");
const FLASHBANG = UTILITY_NAMES.indexOf("flashbang");
const SMOKE = UTILITY_NAMES.indexOf("smoke");

/**
 * The ranked squad for the lanes, the same every time for a tier and a size, every unit a role:
 * the leader (unit 0, armor and a flashbang), the long rifle (unit 1), the grenadier (unit 2, a
 * frag) and, in fours, support (unit 3, smoke). From standard rifles and light armor, while the
 * budget lasts and the tier unlocks it: the frag, the flashbang, the long rifle's sharpshooter
 * rifle, the leader's medium armor, the smoke, medium armor for the grenadier and support, then
 * a plasma rifle for the long rifle and heavy armor for the leader.
 */
export function lanesSquad(rules: RankedRules, tier: number, size: number): Loadout[] {
    const budget = budgetOf(rules, tier, size);
    if (budget === null) throw new Error(`No ranked squads of ${size} at tier ${tier}.`);
    const squad: Loadout[] = Array.from({ length: size }, () => ({
        rifle: 1,
        armor: 1,
        utility: null,
    }));
    if (squadPrice(rules, squad) > budget)
        throw new Error(`A squad of ${size} does not fit ${budget}.`);
    const steps: { unit: number; change: Partial<Loadout> }[] = [
        { unit: 2, change: { utility: FRAG } },
        { unit: 0, change: { utility: FLASHBANG } },
        { unit: 1, change: { rifle: 2 } },
        { unit: 0, change: { armor: 2 } },
        { unit: 3, change: { utility: SMOKE } },
        { unit: 2, change: { armor: 2 } },
        { unit: 3, change: { armor: 2 } },
        { unit: 1, change: { rifle: 3 } },
        { unit: 0, change: { armor: 3 } },
        { unit: 3, change: { rifle: 2 } },
        { unit: 2, change: { rifle: 2 } },
    ];
    for (const { unit, change } of steps) {
        if (unit >= size) continue;
        const next = { ...squad[unit], ...change };
        const trial = squad.map((loadout, i) => (i === unit ? next : loadout));
        if (!loadoutUnlocked(rules, tier, next) || squadPrice(rules, trial) > budget) continue;
        squad[unit] = next;
    }
    const problem = checkSquad(rules, size, tier, encodeSquad(squad));
    if (problem) throw new Error(problem.message);
    return squad;
}

/** Make `agent` queue ranked with `lanesSquad` (every ranked game is on Night Shift). */
export function useLanesSquad(agent: GhostsAgent): GhostsAgent {
    const findRanked = agent.findRanked.bind(agent);
    agent.findRanked = async (options = {}) => {
        if (options.squad && options.squad !== "auto") return findRanked(options);
        const size = options.size ?? (agent.mode.kind === "ranked" ? agent.mode.size : 3);
        const { rules, tier } = await agent.rankedStanding();
        return findRanked({ ...options, size, squad: lanesSquad(rules, tier, size) });
    };
    return agent;
}
