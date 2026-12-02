// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * The Night Shift strategy: the posts it reads off the level, who takes which, the opening walk,
 * the smoke, the squad it fields, then whole sandbox games against the reference bot from both
 * sides with every order checked.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { GhostsAgent, playGames } from "../src/agent.ts";
import { referencePolicy, type Policy } from "../src/bot.ts";
import { decodeTiles, gridSize, MapPresetBcs } from "../src/bcs.ts";
import { NIGHT_SHIFT, NIGHT_SHIFT_POSITIONS } from "../src/maps.ts";
import {
    assignRoles,
    bestSmoke,
    enemyThreat,
    inContact,
    isOpenTo,
    nightShiftPolicy,
    nightShiftSquad,
    sidePlan,
} from "../src/night-shift.ts";
import {
    groundChance,
    planSide,
    POST_SPACING,
    SUPPORT_RANGE,
    spotKey,
    standable,
    stepsToPost,
    type Spot,
} from "../src/night-shift-map.ts";
import { checkSquad, describeSquad, encodeSquad, unitFromLoadout } from "../src/ranked.ts";
import {
    applyDeterministic,
    coverBonus,
    legalActions,
    manhattan,
    parseAction,
    refusal,
} from "../src/rules.ts";
import { createSandbox, SANDBOX_NIGHT_SHIFT, SANDBOX_RULES } from "../src/sandbox.ts";
import type { GameState, Tile, Unit, UnitActionEntry } from "../src/types.ts";
import { pollingWake } from "../src/wake.ts";

/** Night Shift's ground as a game state with nobody on it, on the sandbox's level ID. */
function nightShift(): GameState {
    const map = MapPresetBcs.parse(Uint8Array.from(Buffer.from(NIGHT_SHIFT, "hex")));
    return {
        id: "0x1",
        version: "1",
        level: SANDBOX_NIGHT_SHIFT,
        ...gridSize(map),
        turn: 0,
        active: 0,
        players: ["0xa", "0xb"],
        squads: [[], []],
        fallen: [],
        positions: [[], []],
        history: [],
        missed: [0, 0],
        abandonedBy: null,
        deadlineMs: 1_000_000,
        status: { kind: "active" },
        mode: { kind: "ranked", size: 3, tier: 1 },
        tiles: decodeTiles(map),
        units: [],
    };
}

const SHARPSHOOTER = { rifle: 2, armor: 1, utility: null };

function unitAt(
    state: GameState,
    side: number,
    [x, y]: Spot,
    loadout: { rifle: number; armor: number; utility: number | null } = SHARPSHOOTER,
    extra: Partial<Unit> = {},
): Unit {
    const built = unitFromLoadout(loadout)!;
    const unit: Unit = {
        recruit: `0x${side}${String(x).padStart(2, "0")}${String(y).padStart(2, "0")}`,
        owner: state.players[side],
        side,
        x,
        y,
        ap: 2,
        apMax: 2,
        hp: built.hp,
        hpMax: built.hp,
        ammo: built.ammo,
        ammoMax: built.ammo,
        stats: built.stats,
        actions: built.actions,
        effects: [],
        ...extra,
    };
    state.units.push(unit);
    return unit;
}

/** Each side's units on the spawns a ranked squad of 3 takes: the last three of its half. */
function deployed(state = nightShift()): GameState {
    const half = NIGHT_SHIFT_POSITIONS.length / 2;
    const sides = [NIGHT_SHIFT_POSITIONS.slice(0, half), NIGHT_SHIFT_POSITIONS.slice(half)];
    sides.forEach((spawns, side) => spawns.slice(-3).forEach((at) => unitAt(state, side, at)));
    return state;
}

test("posts: standable, in the side's own half, 3 to 7 apart, watching more than they are watched", () => {
    const state = nightShift();
    for (const side of [0, 1]) {
        const plan = planSide(state, side, NIGHT_SHIFT_POSITIONS, 3);
        assert.ok(
            plan.posts.length >= 1 && plan.posts.length <= 3,
            `side ${side}: ${plan.posts.length}`,
        );
        for (const post of plan.posts) {
            const [x, y] = post.at;
            assert.ok(standable(state.tiles[x][y]), `side ${side} post ${post.at} is standable`);
            assert.ok(
                post.depth + 2 <= post.reach,
                `side ${side} post ${post.at} is in its own half`,
            );
            assert.ok(
                post.fire > post.danger,
                `side ${side} post ${post.at}: ${post.fire} > ${post.danger}`,
            );
        }
        for (const a of plan.posts) {
            for (const b of plan.posts) {
                if (a === b) continue;
                const apart = manhattan(...a.at, ...b.at);
                assert.ok(
                    apart >= POST_SPACING && apart <= SUPPORT_RANGE,
                    `${a.at} and ${b.at}: ${apart}`,
                );
            }
        }
    }
});

test("on Night Shift each post has cover toward the enemy's spawn", () => {
    const state = nightShift();
    const half = NIGHT_SHIFT_POSITIONS.length / 2;
    for (const side of [0, 1]) {
        const plan = planSide(state, side, NIGHT_SHIFT_POSITIONS, 3);
        const enemy = (
            side === 0 ? NIGHT_SHIFT_POSITIONS.slice(half) : NIGHT_SHIFT_POSITIONS.slice(0, half)
        )[0];
        // cover counts for a shot coming from the enemy's side of the map
        const [ex] = enemy;
        const covered = plan.posts.filter((post) => {
            const from: Spot = [ex < post.at[0] ? post.at[0] - 4 : post.at[0] + 4, post.at[1]];
            return coverBonus(state, ...from, ...post.at) > 0;
        });
        assert.ok(covered.length >= 1, `side ${side}: ${plan.posts.map((p) => p.at).join(" ")}`);
    }
});

test("the plan is the same every time, and reads the level from the game's preset", () => {
    const state = deployed();
    const first = sidePlan(state, 0);
    assert.ok(first, "Night Shift is known by its preset");
    const fresh = planSide(
        nightShift(),
        0,
        NIGHT_SHIFT_POSITIONS,
        3,
        first.posts.length ? state.units[0].stats : undefined,
    );
    assert.deepEqual(
        fresh.posts.map((p) => p.at),
        first.posts.map((p) => p.at),
    );
    assert.equal(sidePlan({ ...state, level: "0x1234" }, 0), null, "an unknown level has no plan");
});

test("roles: the long rifle takes the post with the longest lines, the heavy the most exposed", () => {
    const state = deployed();
    const plan = sidePlan(state, 0)!;
    assert.ok(plan.posts.length >= 2);
    const mine = state.units.filter((u) => u.side === 0);
    // one sharpshooter among standard rifles: it gets the longest mean range
    const standard = unitFromLoadout({ rifle: 1, armor: 1, utility: null })!;
    for (const unit of mine.slice(1)) unit.stats = { ...standard.stats };
    const roles = assignRoles(plan, mine);
    const longest = [...plan.posts].sort((a, b) => b.meanRange - a.meanRange)[0];
    assert.deepEqual(roles.get(mine[0].recruit)?.at, longest.at);
    // every unit a post, none shared
    const taken = mine
        .map((u) => roles.get(u.recruit))
        .filter(Boolean)
        .map((p) => spotKey(p!.at));
    assert.equal(new Set(taken).size, taken.length);
});

test("the opening walks every unit toward its post, never into a tile open to an enemy", () => {
    for (const side of [0, 1]) {
        let state = deployed();
        state.active = side;
        const plan = sidePlan(state, side)!;
        assert.ok(!inContact(state, side), "nobody is in reach at the start");
        const roles = assignRoles(
            plan,
            state.units.filter((u) => u.side === side),
        );
        const left = (s: GameState) =>
            s.units
                .filter((u) => u.side === side)
                .reduce((sum, u) => {
                    const post = roles.get(u.recruit);
                    return sum + (post ? stepsToPost(plan, post.at).get(spotKey([u.x, u.y]))! : 0);
                }, 0);
        const before = left(state);
        for (let i = 0; i < 8; i++) {
            const legal = legalActions(state, side, 0);
            const [id] = nightShiftPolicy({ state, side, legal, nowMs: 0 }) as string[];
            if (id === "next_turn") break;
            const action = parseAction(id);
            assert.equal(action.kind, "move", id);
            assert.equal(refusal(state, side, action, 0), null, `${id} is legal`);
            state = applyDeterministic(state, action);
        }
        assert.ok(left(state) < before, `side ${side}: ${left(state)} steps left of ${before}`);
        for (const unit of state.units.filter((u) => u.side === side)) {
            const post = roles.get(unit.recruit)!;
            const there = post.at[0] === unit.x && post.at[1] === unit.y;
            assert.ok(there || unit.ap === 0, `${unit.recruit}: on its post or out of AP`);
            assert.ok(
                there || !isOpenTo(state, unit, [unit.x, unit.y]),
                `${unit.recruit} off open ground`,
            );
        }
    }
});

const acts = (...kinds: UnitActionEntry["kind"][]): UnitActionEntry[] =>
    kinds.map((kind) => ({ kind, uses: ["move", "attack", "reload"].includes(kind) ? null : 1 }));

/** An open floor, side 0 to act. */
function arena(rows = 12, cols = 14): GameState {
    const state = nightShift();
    return {
        ...state,
        level: undefined,
        rows,
        cols,
        tiles: Array.from({ length: rows }, () =>
            Array.from({ length: cols }, (): Tile => ({ kind: "empty" })),
        ),
        units: [],
    };
}

test("smoke over two exposed squadmates takes expected damage off, and is worth it", () => {
    const state = arena();
    const a = unitAt(state, 0, [5, 4], { rifle: 1, armor: 1, utility: 2 });
    unitAt(state, 0, [6, 5], { rifle: 1, armor: 1, utility: null });
    unitAt(state, 1, [5, 9], { rifle: 1, armor: 1, utility: null });
    unitAt(state, 1, [7, 9], { rifle: 1, armor: 1, utility: null });
    const without = enemyThreat(state, 0);
    const smoked = enemyThreat(state, 0, [5, 5]);
    assert.ok(smoked < without, `${smoked} < ${without}`);
    const legal = legalActions(state, 0, 0);
    const smoke = bestSmoke(state, 0, legal)!;
    assert.ok(smoke.value > 0);
    const target = parseAction(smoke.id);
    assert.equal(target.kind, "smoke_grenade");
    // the cloud covers both of mine
    const [tx, ty] = smoke.id.split(":")[2].split(",").map(Number);
    for (const unit of state.units.filter((u) => u.side === 0)) {
        assert.ok(
            manhattan(unit.x, unit.y, tx, ty) <= 2,
            `${unit.x},${unit.y} in the cloud at ${tx},${ty}`,
        );
    }
    assert.ok(a.actions.some((x) => x.kind === "smoke_grenade"));
});

test("smoke goes last: the squad acts first, then the carrier throws before the turn passes", () => {
    const state = arena();
    unitAt(
        state,
        0,
        [5, 4],
        { rifle: 1, armor: 1, utility: 2 },
        { actions: acts("move", "attack", "reload", "smoke_grenade") },
    );
    unitAt(state, 0, [6, 5], { rifle: 1, armor: 1, utility: null }, { ap: 0 });
    unitAt(state, 1, [5, 9]);
    unitAt(state, 1, [7, 9]);
    const legal = legalActions(state, 0, 0);
    // a policy whose other units have nothing left to do: the carrier throws, it does not pass
    const ids = nightShiftPolicy({
        state: { ...state, level: SANDBOX_NIGHT_SHIFT },
        side: 0,
        legal,
        nowMs: 0,
    }) as string[];
    assert.ok(ids.length === 1 && ids[0] !== "next_turn", ids.join(" "));
});

test("on a level it does not know, it plays the reference bot", () => {
    const state = arena();
    unitAt(state, 0, [5, 4]);
    unitAt(state, 1, [5, 8]);
    const legal = legalActions(state, 0, 0);
    assert.deepEqual(
        nightShiftPolicy({ state, side: 0, legal, nowMs: 0 }),
        referencePolicy({ state, side: 0, legal, nowMs: 0 }),
    );
});

test("the squad: sharpshooters first, then medium armor, always within the tier's budget", () => {
    assert.equal(describeSquad(nightShiftSquad(SANDBOX_RULES, 0, 3)), "1/2/- 1/2/- 1/1/-");
    assert.equal(describeSquad(nightShiftSquad(SANDBOX_RULES, 1, 3)), "2/1/- 2/1/- 2/1/-");
    assert.equal(describeSquad(nightShiftSquad(SANDBOX_RULES, 1, 4)), "2/1/- 2/1/- 2/1/- 2/1/-");
    for (let tier = 0; tier < SANDBOX_RULES.tiers.length; tier++) {
        for (const size of [3, 4]) {
            const squad = nightShiftSquad(SANDBOX_RULES, tier, size);
            assert.equal(squad.length, size);
            assert.equal(
                checkSquad(SANDBOX_RULES, size, tier, encodeSquad(squad)),
                null,
                `tier ${tier} size ${size}`,
            );
        }
    }
});

test("the plan follows the rifle: a sharpshooter sees at least as much from its posts", () => {
    const state = nightShift();
    const plan = planSide(state, 0, NIGHT_SHIFT_POSITIONS, 3);
    const post = plan.posts[0].at;
    const far: Spot = [post[0] - 6, post[1]];
    if (standable(state.tiles[far[0]]?.[far[1]])) {
        assert.ok(
            groundChance(state, post, far, { ...unitFromLoadout(SHARPSHOOTER)!.stats }) >=
                groundChance(state, post, far),
        );
    }
});

/** Whole sandbox games on Night Shift, ranked 3, the strategy against the reference bot. */
async function versus(seed: number, firstMover: "you" | "opponent") {
    const rules = {
        ...SANDBOX_RULES,
        sizes: SANDBOX_RULES.sizes.map((s) => ({ ...s, level: SANDBOX_NIGHT_SHIFT })),
    };
    const checked =
        (policy: Policy): Policy =>
        (input) => {
            const started = Date.now();
            const ids = policy(input) as string[];
            assert.ok(Date.now() - started < 5_000, "a decision takes seconds, not the turn");
            let state = structuredClone(input.state);
            for (const id of ids) {
                const action = parseAction(id);
                assert.equal(
                    refusal(state, input.side, action, input.nowMs),
                    null,
                    `seed ${seed}: ${id}`,
                );
                state = applyDeterministic(state, action);
            }
            return ids;
        };
    const squad = nightShiftSquad(rules, 1, 3);
    const backend = createSandbox({
        seed,
        rules,
        firstMover,
        opponentSquad: squad,
        opponent: referencePolicy,
        rating: 1500,
    });
    const agent = new GhostsAgent(backend, {
        wake: pollingWake(1),
        mode: { kind: "ranked", size: 3 },
    });
    await agent.setName("night-seat");
    await agent.setup();
    const find = agent.findRanked.bind(agent);
    agent.findRanked = (options = {}) => find({ ...options, squad });
    const { results } = await playGames(agent, checked(nightShiftPolicy), {
        games: 1,
        sleep: async () => {},
    });
    return results[0];
}

test("whole games against the reference bot from both sides: every order legal, every game decided", async () => {
    const results: string[] = [];
    for (const seed of [11, 12, 13]) {
        for (const first of ["you", "opponent"] as const) {
            const result = await versus(seed, first);
            assert.ok(result === "won" || result === "lost", `seed ${seed} ${first}: ${result}`);
            results.push(result!);
        }
    }
    assert.equal(results.length, 6);
});
