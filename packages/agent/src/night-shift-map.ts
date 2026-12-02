// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * What the Night Shift strategy knows about a level, read from the level's own data: the tiles
 * (walls, cover sides, obstacles) and the spawn positions of its `Preset`. Nothing here is a
 * hand-typed coordinate: the posts, the lanes they watch and the routes to them come out of the
 * same line-of-sight and cover rules the chain plays by (`rules.ts`), so a revision of the level
 * (or another level) gets its own plan.
 *
 * - Walking distance from each side's spawn to every tile, round walls and high cover edges.
 * - The ground each side has to cross to engage: the enemy half plus the middle band.
 * - A post: a tile in a side's own half from which a standard rifle hits that ground well while
 *   the ground hits back poorly (the cover of the tile faces it). Posts are picked greedily, each
 *   adding the most fire over ground the posts before it do not already cover (so they spread
 *   over the lanes on their own), never two within one grenade's reach of each other.
 */

import { coverBonus, GRENADE_RADIUS, hitChance, lineOfSight, manhattan } from "./rules.ts";
import type { GameState, Stats, Tile } from "./types.ts";

/** A tile as `[x, y]`: `x` the row, `y` the column. */
export type Spot = [number, number];
export const spotKey = ([x, y]: Spot) => `${x},${y}`;

/** `stats::default()` with a standard rifle: the shooter the analysis assumes on both sides. */
export const STANDARD_SHOOTER: Stats = {
    mobility: 7,
    aim: 65,
    health: 10,
    armor: 0,
    dodge: 0,
    defense: 0,
    damage: 4,
    spread: 2,
    plusOne: 10,
    critChance: 10,
    canBeDodged: 1,
    areaSize: 0,
    envDamage: 0,
    range: 4,
    ammo: 3,
};

/** How far past its range a rifle still shoots, at a penalty: `MAX_RANGE_OFFSET` of the chain. */
const PAST_RANGE = 3;
/**
 * A post sits in a side's own half by at least this many steps (closer to its spawn than to the
 * enemy's): it is held, not walked into.
 */
const POST_DEPTH = 2;
/** The ground to engage over: the enemy's half and this many steps of the middle band. */
const GROUND_BAND = 8;
/** A post is at most this many steps from the spawn: two turns of a standard unit's moves. */
const POST_REACH = 2 * 2 * STANDARD_SHOOTER.mobility;
/**
 * How much the ground's fire at a post weighs against the post's fire at the ground: more than
 * one, so of two posts that trade evenly the one in cover wins.
 */
const DANGER_WEIGHT = 1.5;
/**
 * Two posts are at least this far apart (a grenade's radius plus one: a throw at one post's feet
 * misses the other) and at most `SUPPORT_RANGE`: the squad fights together, one lane at a time.
 */
export const POST_SPACING = GRENADE_RADIUS + 1;
export const SUPPORT_RANGE = 7;
/** A ground tile within this many steps of a shortest route between the spawns is on the enemy's way. */
const ROUTE_SLACK = 6;
/** What a ground tile off the enemy's way weighs, against one on it. */
const OFF_ROUTE = 0.3;
/** What holding one more post is worth in a group's score, in expected hits. */
const POST_BONUS = 0.5;
/** The posts are chosen among this many best single tiles. */
const GROUP_CANDIDATES = 26;

const HIGH = 2;
const DIRS: { dx: number; dy: number; side: keyof CoverSides; back: keyof CoverSides }[] = [
    { dx: -1, dy: 0, side: "top", back: "bottom" },
    { dx: 1, dy: 0, side: "bottom", back: "top" },
    { dx: 0, dy: -1, side: "left", back: "right" },
    { dx: 0, dy: 1, side: "right", back: "left" },
];
interface CoverSides {
    top: number;
    bottom: number;
    left: number;
    right: number;
}

const sideOf = (tile: Tile, side: keyof CoverSides) => (tile.kind === "cover" ? tile[side] : 0);
const walkable = (tile: Tile | undefined) =>
    tile !== undefined &&
    (tile.kind === "empty" || tile.kind === "cover" || tile.kind === "obstacle");
export const standable = (tile: Tile | undefined) =>
    tile !== undefined && (tile.kind === "empty" || tile.kind === "cover");

/**
 * Steps from `sources` to every tile, as a unit walks: through obstacles (never two in a row),
 * never through a wall, an unwalkable tile or a high cover edge. Units are left out: this is the
 * ground, not the moment. Unreached tiles are absent.
 */
export function walkSteps(state: GameState, sources: Spot[]): Map<string, number> {
    const steps = new Map<string, number>();
    let frontier: Spot[] = [];
    for (const spot of sources) {
        if (!steps.has(spotKey(spot))) {
            steps.set(spotKey(spot), 0);
            frontier.push(spot);
        }
    }
    for (let distance = 1; frontier.length > 0; distance++) {
        const next: Spot[] = [];
        for (const [x, y] of frontier) {
            const from = state.tiles[x][y];
            for (const { dx, dy, side, back } of DIRS) {
                const [nx, ny] = [x + dx, y + dy];
                const to = state.tiles[nx]?.[ny];
                if (!walkable(to) || steps.has(spotKey([nx, ny]))) continue;
                if (from.kind === "obstacle" && to!.kind === "obstacle") continue;
                if (sideOf(from, side) === HIGH || sideOf(to!, back) === HIGH) continue;
                steps.set(spotKey([nx, ny]), distance);
                next.push([nx, ny]);
            }
        }
        frontier = next;
    }
    return steps;
}

/** A post: where it is, and what it is worth to the side that holds it. */
export interface Post {
    at: Spot;
    /** Expected hits a standard rifle lands from here over the ground it watches (one shot per tile). */
    fire: number;
    /** Expected hits the same rifle lands on this tile from that ground. */
    danger: number;
    /** Steps from the side's spawn, and from the enemy's. */
    depth: number;
    reach: number;
    /** Ground tiles watched from here at a chance of 40 or better. */
    watches: number;
    /** The mean distance to the ground it watches: a long-range post wants the long rifle. */
    meanRange: number;
}

/** A side's plan for a level: its posts in the order they were chosen (most valuable first). */
export interface SidePlan {
    side: number;
    home: Spot[];
    enemyHome: Spot[];
    posts: Post[];
    /** Steps from the side's spawn and from the enemy's, for every walkable tile. */
    fromHome: Map<string, number>;
    fromEnemy: Map<string, number>;
    /** The ground the plan was made on, and the steps to each post from every tile (filled on use). */
    ground: Pick<GameState, "rows" | "cols" | "tiles">;
    toPost: Map<string, Map<string, number>>;
}

/** Steps to `post` from every tile of the plan's ground, kept in the plan. */
export function stepsToPost(plan: SidePlan, post: Spot): Map<string, number> {
    let steps = plan.toPost.get(spotKey(post));
    if (!steps) {
        steps = walkSteps(plan.ground as GameState, [post]);
        plan.toPost.set(spotKey(post), steps);
    }
    return steps;
}

/**
 * The chance `shooter` (a standard rifle by default) hits a target standing on `to` from `from`,
 * cover counted; 0 out of sight or reach.
 */
export function groundChance(
    state: GameState,
    from: Spot,
    to: Spot,
    shooter: Stats = STANDARD_SHOOTER,
): number {
    const range = manhattan(...from, ...to);
    if (range === 0 || range > shooter.range + PAST_RANGE) return 0;
    if (!lineOfSight(state, ...from, ...to)) return 0;
    return hitChance(shooter, range, coverBonus(state, ...from, ...to)) / 100;
}

/**
 * The plan of `side` on the ground of `state` with the spawn positions `positions` (the level's,
 * first half the first mover's, side 0): up to `count` posts, for the side's rifle (`shooter`: a
 * sharpshooter's range 5 sees posts a standard rifle's 4 does not), against standard rifles.
 */
export function planSide(
    state: GameState,
    side: number,
    positions: Spot[],
    count: number,
    shooter: Stats = STANDARD_SHOOTER,
): SidePlan {
    const half = positions.length / 2;
    const home = side === 0 ? positions.slice(0, half) : positions.slice(half);
    const enemyHome = side === 0 ? positions.slice(half) : positions.slice(0, half);
    const fromHome = walkSteps(state, home);
    const fromEnemy = walkSteps(state, enemyHome);

    // the ground: the enemy's half and the middle band, each tile weighed by whether the enemy
    // crosses it on its way to us (within `ROUTE_SLACK` of a shortest route) or not
    const ground: { at: Spot; weight: number }[] = [];
    const candidates: Spot[] = [];
    let shortest = Infinity;
    for (const [key, mine] of fromHome) {
        const theirs = fromEnemy.get(key);
        if (theirs !== undefined) shortest = Math.min(shortest, mine + theirs);
    }
    for (let x = 0; x < state.rows; x++) {
        for (let y = 0; y < state.cols; y++) {
            const key = spotKey([x, y]);
            if (!standable(state.tiles[x][y])) continue;
            const mine = fromHome.get(key);
            const theirs = fromEnemy.get(key);
            if (mine === undefined || theirs === undefined) continue;
            if (theirs <= mine + GROUND_BAND) {
                const onRoute = mine + theirs <= shortest + ROUTE_SLACK;
                ground.push({ at: [x, y], weight: onRoute ? 1 : OFF_ROUTE });
            }
            if (mine + POST_DEPTH <= theirs && mine <= POST_REACH) candidates.push([x, y]);
        }
    }

    // what every candidate sees of the ground (weighed), and what the ground sees of it
    const views = candidates.map((at) => {
        const out = new Map<string, number>();
        let fire = 0;
        let danger = 0;
        for (const { at: q, weight } of ground) {
            const chance = groundChance(state, at, q, shooter);
            if (chance > 0) out.set(spotKey(q), chance);
            fire += weight * chance;
            danger += weight * groundChance(state, q, at);
        }
        return { at, out, fire, danger, value: fire - DANGER_WEIGHT * danger };
    });
    const weightOf = new Map(ground.map(({ at, weight }) => [spotKey(at), weight]));

    // the best few candidates, then the best group of `count` of them that support each other
    const top = views
        .filter((view) => view.value > 0)
        .sort((a, b) => b.value - a.value || a.at[0] - b.at[0] || a.at[1] - b.at[1])
        .slice(0, GROUP_CANDIDATES);
    const size = Math.min(count, top.length);
    const fits = (group: typeof top, next: (typeof top)[number]) =>
        group.every((member) => {
            const apart = manhattan(...member.at, ...next.at);
            return apart >= POST_SPACING && apart <= SUPPORT_RANGE;
        });
    const groupScore = (group: typeof top) => {
        // the chance that at least one post hits each ground tile, weighed, less the danger
        const miss = new Map<string, number>();
        for (const member of group) {
            for (const [key, chance] of member.out)
                miss.set(key, (miss.get(key) ?? 1) * (1 - chance));
        }
        let score = 0;
        for (const [key, missed] of miss) score += (weightOf.get(key) ?? 0) * (1 - missed);
        return score - DANGER_WEIGHT * group.reduce((sum, member) => sum + member.danger, 0);
    };
    // every size of group up to `count`: a smaller group of better posts beats a full one of poor
    // ones, its spare units roving; of two near equal, the larger (`POST_BONUS` a post)
    let chosen: typeof top = [];
    let bestScore = -Infinity;
    const group: typeof top = [];
    const search = (from: number) => {
        if (group.length > 0) {
            const score = groupScore(group) + POST_BONUS * group.length;
            if (score > bestScore + 1e-9) [bestScore, chosen] = [score, [...group]];
        }
        if (group.length === size) return;
        for (let i = from; i < top.length; i++) {
            if (!fits(group, top[i])) continue;
            group.push(top[i]);
            search(i + 1);
            group.pop();
        }
    };
    search(0);

    const posts: Post[] = chosen.map((view) => {
        const watched = [...view.out].filter(([, chance]) => chance >= 0.4);
        const ranges = [...view.out.keys()].map((key) => {
            const [x, y] = key.split(",").map(Number);
            return manhattan(x, y, ...view.at);
        });
        return {
            at: view.at,
            fire: view.fire,
            danger: view.danger,
            depth: fromHome.get(spotKey(view.at))!,
            reach: fromEnemy.get(spotKey(view.at))!,
            watches: watched.length,
            meanRange: ranges.length ? ranges.reduce((s, r) => s + r, 0) / ranges.length : 0,
        };
    });
    const snapshot = { rows: state.rows, cols: state.cols, tiles: structuredClone(state.tiles) };
    return {
        side,
        home,
        enemyHome,
        posts,
        fromHome,
        fromEnemy,
        ground: snapshot,
        toPost: new Map(),
    };
}
