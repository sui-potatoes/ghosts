// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * The Night Shift strategy: open by taking the level's posts as one group, let the enemy come
 * across the ground those posts watch, smoke the squad before the enemy's turn when it carries
 * smoke, and field the squad the plan wants. It is a `Policy`, like `referencePolicy`, and leans on
 * it for the shot-by-shot fighting once the enemy is in reach (targets, flashbangs, frags, cover).
 *
 * - **Posts** (`night-shift-map.ts`): tiles in the side's own half that see the ground the enemy
 *   must cross while that ground sees them poorly, chosen as one group of mutually supporting
 *   tiles (3 to 7 apart). Computed from the level's tiles and spawn positions, for whichever side
 *   the seat plays. On Night Shift the south (first mover) takes the high cover along the car
 *   park's south edge, facing north over it; the north takes the doorway tile in the wall that
 *   closes its yard, high cover to the west and south, which sees the whole car park.
 * - **Roles:** the long rifle goes to the post that watches the longest lines (overwatch), the
 *   toughest unit (armor, health) to the post the ground shoots at most (anchor), the rest to
 *   the others; more units than posts and the spare one roves a few steps behind the nearest post.
 * - **Opening:** until the enemy is within a turn's walk and shot of the squad (round the walls),
 *   every unit walks its route to its post, both AP on the move, never ending on a tile open to
 *   an enemy on the way. Measured against the reference bot, this is where the edge is: the
 *   reference closes in by straight-line distance, which on Night Shift walks it through the
 *   car park and the doorway into a squad already set.
 * - **Contact:** the reference bot fights. Posts can be held (`hold`: never leave the post while
 *   in contact, until flanked, outnumbering or `RELEASE_QUIET`), but holding loses to the
 *   reference in the sandbox (46% against 66% without), so it is off by default.
 * - **Smoke:** a smoke grenade lasts through the enemy's next turn only, so it is thrown last, by
 *   a unit kept back from the fighting for it, on the tile that takes most expected damage off the
 *   squad (+30 defense on mine, -30 aim on enemies in the cloud), when that is worth `SMOKE_MIN`.
 * - **Squad** (`nightShiftSquad`): sharpshooter rifles first (range 5 over the car park's long
 *   lines), then medium armor, then a smoke grenade and a flashbang, within the tier's budget.
 *
 * Nothing is random: the same state gives the same orders. On a level it has no data for (an
 * unknown `Preset`), it plays `referencePolicy`.
 */

import type { GhostsAgent } from "./agent.ts";
import { referencePolicy, type Policy, type PolicyInput } from "./bot.ts";
import { levelMap, TESTNET_LEVELS, type LevelMap } from "./maps.ts";
import {
    planSide,
    STANDARD_SHOOTER,
    spotKey,
    stepsToPost,
    walkSteps,
    type Post,
    type SidePlan,
    type Spot,
} from "./night-shift-map.ts";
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
    coverBonus,
    damageRange,
    effectiveStats,
    GRENADE_RADIUS,
    hasAction,
    manhattan,
    reachable,
    shotChance,
    type LegalAction,
} from "./rules.ts";
import { SANDBOX_LEVELS } from "./sandbox.ts";
import type { GameState, Stats, Unit } from "./types.ts";

/** Turn changes without a hit after which the posts let their units go and press. */
export const RELEASE_QUIET = 6;
/** A smoke grenade is thrown when it takes at least this many expected hit points off the squad. */
export const SMOKE_MIN = 1.5;
/** A post worth less fire than this over the ground (expected hits) is not held: its unit roves. */
const MIN_POST_FIRE = 0.5;
/** The enemy is in contact once a walk of this many steps past its mobility brings a shot. */
const CONTACT_MARGIN = 3;
/** A rover keeps this close to the post it follows during the opening. */
const ROVER_LEASH = 3;

/** A side's assignment: each of its units' post (or none), by recruit ID. */
export type Roles = Map<string, Post | null>;

export interface NightShiftOptions {
    /** Levels it knows by `Preset` ID; testnet's and the sandbox's by default. */
    levels?: Readonly<Record<string, LevelMap>>;
    /** Experiments: leave out the posts (the opening), or the smoke. */
    posts?: boolean;
    smoke?: boolean;
    /** Hold the posts once in contact; off by default (see above). */
    hold?: boolean;
    /** Experiments: the opening lasts until a shot is open to either side, not until contact. */
    ambush?: boolean;
}

const KNOWN_LEVELS: Readonly<Record<string, LevelMap>> = { ...TESTNET_LEVELS, ...SANDBOX_LEVELS };

// === The plan for the level ===

const plans = new Map<string, SidePlan>();

/** The tiles as one string: a frag that blows cover away changes the ground, and the plan with it. */
const groundKey = (state: GameState) =>
    state.tiles.map((row) => row.map((tile) => tile.kind[0]).join("")).join("/");

/**
 * The plan of `side` for the game's level, or null when the level is unknown. Computed once per
 * level, side and ground, and kept.
 */
export function sidePlan(
    state: GameState,
    side: number,
    levels: Readonly<Record<string, LevelMap>> = KNOWN_LEVELS,
): SidePlan | null {
    const level = state.level ? levelMap(state.level, levels) : null;
    if (!level) return null;
    const positions = level.positions;
    if (positions.some(([x, y]) => x >= state.rows || y >= state.cols)) return null;
    // as many posts as the side fields: the ranked size, or the level's positions a side
    const count = state.mode.kind === "ranked" ? state.mode.size : positions.length / 2;
    // the posts suit the squad's rifles: the most common range among its units
    const ranges = state.units.filter((u) => u.side === side).map((u) => u.stats.range);
    const range = mostCommon(ranges) ?? STANDARD_SHOOTER.range;
    const key = `${state.level}|${side}|${count}|${range}|${groundKey(state)}`;
    let plan = plans.get(key);
    if (!plan) {
        const shooter = { ...STANDARD_SHOOTER, range };
        const posts = planSide(state, side, positions, count, shooter);
        plan = { ...posts, posts: posts.posts.filter((post) => post.fire >= MIN_POST_FIRE) };
        if (plans.size > 64) plans.clear();
        plans.set(key, plan);
    }
    return plan;
}

/** The value that occurs most in `values`, the larger of a tie; undefined for none. */
function mostCommon(values: number[]): number | undefined {
    const counts = new Map<number, number>();
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    let best: number | undefined;
    for (const [value, n] of counts) {
        if (
            best === undefined ||
            n > counts.get(best)! ||
            (n === counts.get(best)! && value > best)
        ) {
            best = value;
        }
    }
    return best;
}

/** How much a unit can take, by its loadout (not its wounds: a hit never swaps the posts). */
const toughness = (unit: Unit) => unit.stats.armor * 2 + unit.hpMax / 5;

/**
 * Who holds which post: the assignment of the side's units to the plan's posts with the best fit,
 * tried in full (four units at most). The long rifle goes where the lines are long, the toughest
 * unit where the ground shoots back most, and of two equal fits the post nearer the unit wins.
 */
export function assignRoles(plan: SidePlan, units: Unit[]): Roles {
    const ordered = [...units].sort((a, b) => (a.recruit < b.recruit ? -1 : 1));
    const posts = plan.posts;
    const fit = (unit: Unit, post: Post) => {
        const reach = walkStepsCached(plan, post).get(spotKey([unit.x, unit.y])) ?? 99;
        return (
            (unit.stats.range - 4) * post.meanRange + toughness(unit) * post.danger - 0.05 * reach
        );
    };
    let best: { score: number; order: (Post | null)[] } = { score: -Infinity, order: [] };
    const used = new Set<number>();
    const order: (Post | null)[] = [];
    const search = (i: number, score: number) => {
        if (i === ordered.length) {
            if (score > best.score + 1e-9) best = { score, order: [...order] };
            return;
        }
        let placed = false;
        for (let p = 0; p < posts.length; p++) {
            if (used.has(p)) continue;
            placed = true;
            used.add(p);
            order.push(posts[p]);
            search(i + 1, score + fit(ordered[i], posts[p]));
            order.pop();
            used.delete(p);
        }
        // more units than posts: some rove
        if (!placed || ordered.length - i > posts.length - used.size) {
            order.push(null);
            search(i + 1, score);
            order.pop();
        }
    };
    search(0, 0);
    return new Map(ordered.map((unit, i) => [unit.recruit, best.order[i] ?? null]));
}

/** Steps to a post from every tile. */
const walkStepsCached = (plan: SidePlan, post: Post) => stepsToPost(plan, post.at);

// === Reading the fight ===

/** Turn changes since the last hit of either side, from the history. */
export function quietTurns(state: GameState): number {
    let quiet = 0;
    for (let i = state.history.length - 1; i >= 0; i--) {
        const kind = state.history[i].kind;
        if (kind === "damage" || kind === "critical_hit") break;
        if (kind === "next_turn") quiet += 1;
    }
    return quiet;
}

const shooters = (units: Unit[]) =>
    units.filter((u) => hasAction(u, "attack") && effectiveStats(u).aim > 0);

/**
 * Whether the enemy is in contact: one of them can walk to within a shot of one of mine on its
 * next turn (its mobility plus its range plus `CONTACT_MARGIN`, round the walls), or one of
 * mine can shoot one of them now.
 */
export function inContact(state: GameState, side: number): boolean {
    const mine = state.units.filter((u) => u.side === side);
    const enemies = state.units.filter((u) => u.side !== side);
    if (!mine.length || !enemies.length) return false;
    for (const enemy of enemies) {
        const steps = walkSteps(state, [[enemy.x, enemy.y]]);
        const reach = enemy.stats.mobility + enemy.stats.range + CONTACT_MARGIN;
        if (mine.some((u) => (steps.get(spotKey([u.x, u.y])) ?? Infinity) <= reach)) return true;
    }
    return mine.some((u) =>
        enemies.some((e) => shotChance(state, effectiveStats(u), u.x, u.y, e.x, e.y, 0) !== null),
    );
}

/** Whether either side has a shot from where its units stand: the fight has started. */
export function shotsOpen(state: GameState, side: number): boolean {
    const mine = state.units.filter((u) => u.side === side);
    const enemies = state.units.filter((u) => u.side !== side);
    const sees = (from: Unit, to: Unit) =>
        hasAction(from, "attack") &&
        shotChance(state, effectiveStats(from), from.x, from.y, to.x, to.y, 0) !== null;
    return mine.some((u) => enemies.some((e) => sees(u, e) || sees(e, u)));
}

/** Whether `unit` standing on `at` is open: an enemy that can shoot it there gets no cover from it. */
export function isOpenTo(state: GameState, unit: Unit, at: Spot): boolean {
    const { defense } = effectiveStats(unit);
    return shooters(state.units.filter((u) => u.side !== unit.side)).some((enemy) => {
        const sees = shotChance(state, effectiveStats(enemy), enemy.x, enemy.y, ...at, defense);
        return sees !== null && coverBonus(state, enemy.x, enemy.y, ...at) === 0;
    });
}

/**
 * The expected damage the enemy deals on its next turn, as it stands or after a move: each enemy
 * that can shoot takes its best shot at one of mine, from where it is or any tile it can reach.
 * `smoke` puts a smoke cloud on a tile first: +30 defense to every unit within its radius, -30 aim
 * to the enemies in it.
 */
export function enemyThreat(state: GameState, side: number, smoke?: Spot): number {
    const mine = state.units.filter((u) => u.side === side);
    const enemies = shooters(state.units.filter((u) => u.side !== side));
    const smoked = new Set(smoke ? blastUnits(state, ...smoke, GRENADE_RADIUS) : []);
    let total = 0;
    for (const enemy of enemies) {
        const base = effectiveStats(enemy);
        const stats: Stats = smoked.has(enemy)
            ? { ...base, aim: Math.max(0, base.aim - 30) }
            : base;
        if (stats.aim === 0) continue;
        const tiles: Spot[] = [[enemy.x, enemy.y]];
        if (enemy.ammo > 0 && hasAction(enemy, "move")) {
            for (const key of reachable(state, enemy).keys()) {
                tiles.push(key.split(",").map(Number) as Spot);
            }
        }
        let best = 0;
        for (const target of mine) {
            const theirs = effectiveStats(target);
            const defense = theirs.defense + (smoked.has(target) ? 30 : 0);
            const { min, max } = damageRange(stats, target);
            const dodged = stats.canBeDodged ? 1 - Math.min(100, theirs.dodge) / 100 : 1;
            const worth = Math.min(target.hp, (min + max) / 2) * dodged;
            for (const [x, y] of tiles) {
                if (manhattan(x, y, target.x, target.y) > stats.range + 3) continue;
                const chance = shotChance(state, stats, x, y, target.x, target.y, defense) ?? 0;
                best = Math.max(best, (chance / 100) * worth);
            }
        }
        total += best;
    }
    return total;
}

/** The smoke throw among `legal` that takes most expected damage off `side`, and how much. */
export function bestSmoke(
    state: GameState,
    side: number,
    legal: LegalAction[],
): { id: string; value: number } | null {
    const throws = legal.filter((a) => a.kind === "smoke_grenade");
    if (!throws.length) return null;
    const before = enemyThreat(state, side);
    let best: { id: string; value: number } | null = null;
    const seen = new Map<string, number>();
    for (const action of throws) {
        const key = spotKey(action.to!);
        let value = seen.get(key);
        if (value === undefined) {
            value = before - enemyThreat(state, side, action.to!);
            seen.set(key, value);
        }
        if (!best || value > best.value + 1e-9) best = { id: action.id, value };
    }
    return best;
}

// === The turn ===

const at = (unit: Unit): Spot => [unit.x, unit.y];
const owns = (unit: Unit) => (action: LegalAction) =>
    action.unit !== undefined && action.unit[0] === unit.x && action.unit[1] === unit.y;

/**
 * The opening move of `unit` toward `target`: the reachable tile with the fewest steps left to it,
 * off tiles open to an enemy (unless the target itself is reached). Null when standing is as good.
 */
function stepToward(
    state: GameState,
    unit: Unit,
    steps: Map<string, number>,
    legal: LegalAction[],
    stopWithin = 0,
): string | null {
    const here = steps.get(spotKey(at(unit))) ?? Infinity;
    if (here <= stopWithin) return null;
    const moves = legal.filter((a) => a.kind === "move" && owns(unit)(a));
    let best: { id: string; score: number } | null = null;
    for (const move of moves) {
        const left = steps.get(spotKey(move.to!));
        if (left === undefined || left >= here) continue;
        const open = left > stopWithin && isOpenTo(state, unit, move.to!) ? 6 : 0;
        const score = -Math.max(left, stopWithin) - open;
        if (!best || score > best.score) best = { id: move.id, score };
    }
    return best?.id ?? null;
}

/** The reload of a unit whose weapon is not full, if it has the AP: never a turn passed with AP and an empty clip. */
function topUp(units: Unit[], legal: LegalAction[]): string | null {
    for (const unit of units) {
        if (unit.ammo >= unit.ammoMax) continue;
        const reload = legal.find((a) => a.kind === "reload" && owns(unit)(a));
        if (reload) return reload.id;
    }
    return null;
}

/** The Night Shift strategy, as a `Policy`. */
export function nightShiftPolicyWith(options: NightShiftOptions = {}): Policy {
    return (input: PolicyInput) => decide(input, options);
}

export const nightShiftPolicy: Policy = nightShiftPolicyWith();

function decide(input: PolicyInput, options: NightShiftOptions): string[] | Promise<string[]> {
    const { state, side, legal } = input;
    const lifecycle = legal.find((a) => a.kind === "deploy" || a.kind === "complete");
    if (lifecycle) return [lifecycle.id];
    if (!legal.some((a) => a.kind === "next_turn")) return referencePolicy(input);

    const plan = sidePlan(state, side, options.levels ?? KNOWN_LEVELS);
    if (!plan) return referencePolicy(input);

    const mine = state.units.filter((u) => u.side === side);
    const enemies = state.units.filter((u) => u.side !== side);
    const active = mine.filter((u) => u.ap > 0).sort((a, b) => (a.recruit < b.recruit ? -1 : 1));
    const roles =
        options.posts === false ? new Map<string, Post | null>() : assignRoles(plan, mine);
    const postOf = (unit: Unit) => roles.get(unit.recruit) ?? null;
    const onPost = (unit: Unit) => {
        const post = postOf(unit);
        return !!post && post.at[0] === unit.x && post.at[1] === unit.y;
    };

    // the opening: everyone to their post
    const opening = options.ambush ? !shotsOpen(state, side) : !inContact(state, side);
    if (options.posts !== false && opening) {
        for (const unit of active) {
            const post = postOf(unit);
            if (post) {
                const id = stepToward(state, unit, walkStepsCached(plan, post), legal);
                if (id) return [id];
                continue;
            }
            // a rover follows the nearest post of the squad
            const leader = mine
                .map(postOf)
                .filter((p): p is Post => !!p)
                .sort(
                    (a, b) =>
                        manhattan(...a.at, unit.x, unit.y) - manhattan(...b.at, unit.x, unit.y),
                )[0];
            if (leader) {
                const id = stepToward(
                    state,
                    unit,
                    walkStepsCached(plan, leader),
                    legal,
                    ROVER_LEASH,
                );
                if (id) return [id];
            }
        }
        return [topUp(active, legal) ?? "next_turn"];
    }

    // contact: posts hold, the rest of the fight is the reference bot's
    const pressing =
        options.hold !== true || mine.length > enemies.length || quietTurns(state) >= RELEASE_QUIET;
    const held = new Set(
        mine
            .filter((u) => !pressing && onPost(u) && !isOpenTo(state, u, at(u)))
            .map((u) => u.recruit),
    );

    // a unit on its way steps onto its post when it can and the post is not open
    if (!pressing) {
        for (const unit of active) {
            const post = postOf(unit);
            if (!post || onPost(unit) || unit.ap < 1) continue;
            const move = legal.find(
                (a) =>
                    a.kind === "move" &&
                    owns(unit)(a) &&
                    a.to![0] === post.at[0] &&
                    a.to![1] === post.at[1],
            );
            if (move && !isOpenTo(state, unit, post.at)) return [move.id];
        }
    }

    // a smoke carrier is kept back while its smoke is worth more than its shot
    const smoke = options.smoke === false ? null : bestSmoke(state, side, legal);
    const reserved = new Set<string>();
    if (smoke && smoke.value >= SMOKE_MIN) {
        const thrower = active.find((u) => owns(u)(legal.find((a) => a.id === smoke.id)!));
        const ownShot = legal
            .filter((a) => a.kind === "attack" && thrower && owns(thrower)(a))
            .reduce((top, a) => {
                const { min, max } = a.damage!;
                return Math.max(top, (a.hitChance! / 100) * Math.min(a.targetHp!, (min + max) / 2));
            }, 0);
        if (thrower && ownShot < smoke.value) reserved.add(thrower.recruit);
    }

    const keep = (action: LegalAction) => {
        const unit = state.units.find((u) => owns(u)(action));
        if (!unit) return true;
        if (reserved.has(unit.recruit)) return false;
        return !(action.kind === "move" && held.has(unit.recruit));
    };
    const filtered = legal.filter(keep);
    const view = reserved.size
        ? {
              ...state,
              units: state.units.map((u) => (reserved.has(u.recruit) ? { ...u, ap: 0 } : u)),
          }
        : state;
    const ids = referencePolicy({ ...input, state: view, legal: filtered }) as string[];
    if (ids.length && ids[0] !== "next_turn") return ids;

    // the end of the turn: the smoke, then whatever the kept-back unit would have done
    const last = options.smoke === false ? null : bestSmoke(state, side, legal);
    if (last && last.value >= SMOKE_MIN) return [last.id];
    if (reserved.size) {
        const rest = referencePolicy({
            ...input,
            legal: legal.filter(
                (a) =>
                    !(
                        a.kind === "move" &&
                        held.has(state.units.find((u) => owns(u)(a))?.recruit ?? "")
                    ),
            ),
        }) as string[];
        if (rest.length) return rest;
    }
    return [topUp(active, legal) ?? "next_turn"];
}

// === The squad ===

const FLASHBANG = UTILITY_NAMES.indexOf("flashbang");
const SMOKE = UTILITY_NAMES.indexOf("smoke");

/**
 * The ranked squad for the plan, the same every time for a tier and a size: standard rifles and
 * light armor, then, while the budget lasts and the tier unlocks it, a sharpshooter rifle for
 * every unit (unit 0 first: the overwatch), medium armor for every unit, a smoke grenade for unit 0
 * and a flashbang for unit 1, then plasma rifles and heavy armor. Measured in the sandbox on Night
 * Shift against auto squads: at Contractor, three sharpshooters win 68%, the same money with smoke
 * 37-48%; at Rookie, two medium armors 62%, with smoke 40-52%. Throws if the base squad does not fit.
 */
export function nightShiftSquad(rules: RankedRules, tier: number, size: number): Loadout[] {
    const budget = budgetOf(rules, tier, size);
    if (budget === null) throw new Error(`No ranked squads of ${size} at tier ${tier}.`);
    const squad: Loadout[] = Array.from({ length: size }, () => ({
        rifle: 1,
        armor: 1,
        utility: null,
    }));
    if (squadPrice(rules, squad) > budget)
        throw new Error(`A squad of ${size} does not fit ${budget}.`);
    const every = (change: Partial<Loadout>) => squad.map((_, unit) => ({ unit, change }));
    const steps: { unit: number; change: Partial<Loadout> }[] = [
        ...every({ rifle: 2 }),
        ...every({ armor: 2 }),
        { unit: 0, change: { utility: SMOKE } },
        { unit: 1, change: { utility: FLASHBANG } },
        ...every({ rifle: 3 }),
        ...every({ armor: 3 }),
    ];
    for (const { unit, change } of steps) {
        const next = { ...squad[unit], ...change };
        const trial = squad.map((loadout, i) => (i === unit ? next : loadout));
        if (!loadoutUnlocked(rules, tier, next) || squadPrice(rules, trial) > budget) continue;
        squad[unit] = next;
    }
    const problem = checkSquad(rules, size, tier, encodeSquad(squad));
    if (problem) throw new Error(problem.message);
    return squad;
}

/**
 * Make `agent` queue ranked with `nightShiftSquad` for its tier and the size, in place of an auto
 * squad (`playGames` calls `findRanked` with the size alone). A squad passed explicitly still wins.
 */
export function useNightShiftSquad(agent: GhostsAgent): GhostsAgent {
    const findRanked = agent.findRanked.bind(agent);
    agent.findRanked = async (options = {}) => {
        if (options.squad && options.squad !== "auto") return findRanked(options);
        const size = options.size ?? (agent.mode.kind === "ranked" ? agent.mode.size : 3);
        const { rules, tier } = await agent.rankedStanding();
        return findRanked({ ...options, size, squad: nightShiftSquad(rules, tier, size) });
    };
    return agent;
}
