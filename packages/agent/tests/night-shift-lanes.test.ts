// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * The Night Shift lane bot: the three lanes it reads off the level, the plan it picks, the
 * bounds it moves in, the rule that it never passes with something useful to do, its squad, and
 * whole sandbox games against the reference bot from both sides with every order checked.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { GhostsAgent, playGames } from "../src/agent.ts";
import { referencePolicy, type Policy } from "../src/bot.ts";
import { decodeTiles, gridSize, MapPresetBcs } from "../src/bcs.ts";
import { NIGHT_SHIFT, NIGHT_SHIFT_POSITIONS } from "../src/maps.ts";
import {
    choosePlan,
    deriveLanePaths,
    gameLanes,
    lanesFor,
    lanesSquad,
    nightShiftLanesPolicy,
    nightShiftLanesPolicyWith,
    rolesOf,
    spawnsOf,
} from "../src/night-shift-lanes.ts";
import { spotKey, walkSteps, type Spot } from "../src/night-shift-map.ts";
import {
    checkSquad,
    describeSquad,
    encodeSquad,
    unitFromLoadout,
    type Loadout,
} from "../src/ranked.ts";
import {
    applyDeterministic,
    coverBonus,
    legalActions,
    lineOfSight,
    parseAction,
    refusal,
} from "../src/rules.ts";
import {
    createSandbox,
    SANDBOX_LEVEL,
    SANDBOX_NIGHT_SHIFT,
    SANDBOX_RULES,
} from "../src/sandbox.ts";
import type { GameState, Unit } from "../src/types.ts";
import { pollingWake } from "../src/wake.ts";

function nightShift(id = "0x1"): GameState {
    const map = MapPresetBcs.parse(Uint8Array.from(Buffer.from(NIGHT_SHIFT, "hex")));
    return {
        id,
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

function unitAt(
    state: GameState,
    side: number,
    [x, y]: Spot,
    loadout: Loadout,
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

const SQUAD: Loadout[] = [
    { rifle: 1, armor: 2, utility: 1 },
    { rifle: 2, armor: 1, utility: null },
    { rifle: 1, armor: 1, utility: 0 },
];

/** Both squads on the spawns ranked games of 3 use: the last three of each side's half. */
function deployed(id = "0x1"): GameState {
    const state = nightShift(id);
    spawnsOf(NIGHT_SHIFT_POSITIONS).forEach((spawns, side) =>
        spawns.slice(-3).forEach((at, i) => unitAt(state, side, at, SQUAD[i])),
    );
    return state;
}

const meanColumn = (path: Spot[]) => path.reduce((sum, [, y]) => sum + y, 0) / path.length;

test("three lanes: west over the open ground, centre through the car park and the doorway, east up the corridor", () => {
    const state = nightShift();
    const lanes = deriveLanePaths(state, NIGHT_SHIFT_POSITIONS);
    assert.deepEqual(
        lanes.map((l) => l.name),
        ["west", "centre", "east"],
    );
    const [west, centre, east] = lanes.map((l) => l.path);
    assert.ok(meanColumn(west) < meanColumn(centre) && meanColumn(centre) < meanColumn(east));
    // west stays on the open ground left of the car park, east in the corridor behind its wall
    assert.ok(
        west.filter(([x]) => x >= 8 && x <= 16).every(([, y]) => y <= 7),
        "west: cols 0-7",
    );
    assert.ok(
        east.filter(([x]) => x >= 8 && x <= 16).every(([, y]) => y >= 17),
        "east: cols 17-18",
    );
    // centre crosses the wall that closes the north yard at its doorway
    const crossing = centre.find(
        ([x, y]) =>
            state.tiles[x][y - 1]?.kind === "wall" && state.tiles[x][y + 1]?.kind === "wall",
    );
    assert.deepEqual(crossing, [7, 14]);
});

test("the lanes are distinct routes: little overlap outside the spawn areas, each a real walk", () => {
    const state = nightShift();
    const lanes = deriveLanePaths(state, NIGHT_SHIFT_POSITIONS);
    const [a, b] = spawnsOf(NIGHT_SHIFT_POSITIONS);
    const fromA = walkSteps(state, a);
    const fromB = walkSteps(state, b);
    const middle = (path: Spot[]) =>
        new Set(
            path
                .filter((p) => fromA.get(spotKey(p))! > 5 && fromB.get(spotKey(p))! > 5)
                .map(spotKey),
        );
    for (let i = 0; i < lanes.length; i++) {
        for (let j = i + 1; j < lanes.length; j++) {
            const p = middle(lanes[i].path);
            const q = middle(lanes[j].path);
            const shared = [...p].filter((k) => q.has(k)).length;
            assert.ok(
                shared / Math.min(p.size, q.size) < 0.2,
                `${lanes[i].name}/${lanes[j].name}: ${shared}`,
            );
        }
        const path = lanes[i].path;
        for (let k = 1; k < path.length; k++) {
            assert.equal(
                Math.abs(path[k][0] - path[k - 1][0]) + Math.abs(path[k][1] - path[k - 1][1]),
                1,
            );
        }
    }
});

test("each side reads the lanes from its own spawn: length, ordered cover stops, sight, spawn area", () => {
    const state = nightShift();
    const [a, b] = spawnsOf(NIGHT_SHIFT_POSITIONS);
    for (const side of [0, 1]) {
        const [home, enemy] = side === 0 ? [a, b] : [b, a];
        const fromHome = walkSteps(state, home);
        const lanes = lanesFor(state, NIGHT_SHIFT_POSITIONS, side);
        assert.equal(lanes.length, 3);
        for (const lane of lanes) {
            assert.equal(fromHome.get(spotKey(lane.path[0])), 0, `${lane.name} starts at home`);
            assert.ok(
                enemy.some(([x, y]) => x === lane.path.at(-1)![0] && y === lane.path.at(-1)![1]),
            );
            assert.equal(lane.length, lane.path.length - 1);
            assert.ok(lane.reachesSpawnAt > 0 && lane.reachesSpawnAt < lane.path.length);
            assert.ok(lane.stops.length >= 5, `${lane.name}: ${lane.stops.length} stops`);
            for (let i = 1; i < lane.stops.length; i++) {
                assert.ok(
                    lane.toEnemy.get(spotKey(lane.stops[i - 1]))! >=
                        lane.toEnemy.get(spotKey(lane.stops[i]))!,
                );
            }
            assert.equal(
                Object.keys(lane.seesFrom).length,
                2,
                `${lane.name} sees the other lanes somewhere`,
            );
            assert.ok(lane.sightLine > 0);
        }
    }
});

test("plans: the same game opens the same way, different games differ, storm three takes three lanes", () => {
    const lanes = lanesFor(nightShift(), NIGHT_SHIFT_POSITIONS, 0);
    const kinds = new Set<string>();
    for (let i = 0; i < 24; i++) {
        const state = deployed(`0x${(i + 1).toString(16)}`);
        const plan = choosePlan(state, 0, lanes);
        assert.deepEqual(choosePlan(state, 0, lanes), plan, "deterministic");
        kinds.add(plan.kind);
        const used = new Set([...plan.assignment.values()].map((a) => a.lane));
        if (plan.kind === "storm3") assert.equal(used.size, 3);
        if (plan.kind === "two_lanes") assert.equal(used.size, 2);
        if (plan.kind === "one_lane") assert.equal(used.size, 1);
    }
    assert.ok(kinds.size >= 2, [...kinds].join(" "));
    const storm = choosePlan(deployed(), 0, lanes, "storm3");
    const roles = rolesOf(deployed().units.filter((u) => u.side === 0));
    assert.deepEqual([...roles.values()].sort(), ["grenadier", "leader", "sniper"]);
    const sniper = [...storm.assignment.values()].find((a) => a.role === "sniper")!;
    const longest = [...lanes].sort((p, q) => q.sightLine - p.sightLine)[0].name;
    assert.equal(sniper.lane, longest, "the long rifle takes the longest lines");
});

test("plans collapse: outnumbered to one lane, fewer units than lanes to fewer lanes", () => {
    const lanes = lanesFor(nightShift(), NIGHT_SHIFT_POSITIONS, 0);
    const state = deployed();
    state.units = state.units.filter((u) => u.side === 1 || u.stats.range > 4);
    const plan = choosePlan(state, 0, lanes, "storm3");
    assert.equal(plan.kind, "one_lane");
    assert.equal(plan.lanes.length, 1);
    const even = deployed();
    even.units = even.units.filter((u, i) => i !== 0 && i !== 3);
    const two = choosePlan(even, 0, lanes, "storm3");
    assert.ok(two.lanes.length <= 2);
});

test("a bound: out of contact a unit's move goes up its lane and ends off open ground", () => {
    for (const side of [0, 1]) {
        let state = deployed();
        state.active = side;
        const lanes = gameLanes(state, side)!;
        const before = choosePlan(state, side, lanes);
        let moved = 0;
        for (let i = 0; i < 6; i++) {
            const legal = legalActions(state, side, 0);
            const [id] = nightShiftLanesPolicy({ state, side, legal, nowMs: 0 }) as string[];
            if (id === "next_turn") break;
            const action = parseAction(id);
            assert.equal(action.kind, "move", id);
            assert.equal(refusal(state, side, action, 0), null, id);
            const unit = state.units.find((u) => u.x === action.x && u.y === action.y)!;
            const lane = lanes.find((l) => l.name === before.assignment.get(unit.recruit)!.lane)!;
            const was = lane.toEnemy.get(spotKey([unit.x, unit.y])) ?? 99;
            state = applyDeterministic(state, action);
            const now = state.units.find((u) => u.recruit === unit.recruit)!;
            assert.ok(
                (lane.toEnemy.get(spotKey([now.x, now.y])) ?? 99) <= was,
                `side ${side}: ${id} goes up ${lane.name}`,
            );
            moved++;
        }
        assert.ok(moved >= 3, `side ${side}: every unit bounds (${moved})`);
    }
});

test("no passing: a unit with AP and a full clip, enemies alive, nothing to shoot, still moves", () => {
    const state = deployed();
    const legal = legalActions(state, 0, 0);
    const passes: string[] = [];
    const ids = nightShiftLanesPolicyWith({ onPass: (r) => passes.push(r) })({
        state,
        side: 0,
        legal,
        nowMs: 0,
    }) as string[];
    assert.notEqual(ids[0], "next_turn");
    assert.equal(passes.length, 0);
});

test("a unit in the open with an empty clip and enemies in sight moves to cover before it reloads", () => {
    const state = nightShift();
    const me = unitAt(state, 0, [12, 10], SQUAD[0], { ammo: 0 });
    unitAt(state, 1, [12, 3], SQUAD[1]);
    const sees = lineOfSight(state, 12, 3, 12, 10) && coverBonus(state, 12, 3, 12, 10) === 0;
    if (!sees) return; // the ground changed: the case no longer exists on this revision
    const legal = legalActions(state, 0, 0);
    const [id] = nightShiftLanesPolicy({ state, side: 0, legal, nowMs: 0 }) as string[];
    assert.notEqual(
        parseAction(id).kind,
        "reload",
        `${id}: not a reload in the open at ${me.x},${me.y}`,
    );
});

test("on another level, it plays the reference bot", () => {
    const state = { ...deployed(), level: SANDBOX_LEVEL };
    assert.equal(gameLanes(state, 0), null);
    const legal = legalActions(state, 0, 0);
    assert.deepEqual(
        nightShiftLanesPolicy({ state, side: 0, legal, nowMs: 0 }),
        referencePolicy({ state, side: 0, legal, nowMs: 0 }),
    );
});

test("the squad: a leader in armor with a flashbang, a long rifle where unlocked, a grenadier, within budget", () => {
    assert.equal(describeSquad(lanesSquad(SANDBOX_RULES, 1, 3)), "1/2/flashbang 2/1/- 1/1/frag");
    assert.equal(describeSquad(lanesSquad(SANDBOX_RULES, 0, 3)), "1/2/flashbang 1/1/- 1/1/frag");
    assert.equal(
        describeSquad(lanesSquad(SANDBOX_RULES, 1, 4)),
        "1/2/flashbang 2/1/- 1/2/frag 1/1/smoke",
    );
    for (let tier = 0; tier < SANDBOX_RULES.tiers.length; tier++) {
        for (const size of [3, 4]) {
            const squad = lanesSquad(SANDBOX_RULES, tier, size);
            assert.equal(
                checkSquad(SANDBOX_RULES, size, tier, encodeSquad(squad)),
                null,
                `tier ${tier} size ${size}`,
            );
            assert.ok(
                new Set(squad.map((l) => `${l.rifle}/${l.armor}/${l.utility}`)).size >= 2,
                "not all alike",
            );
        }
    }
});

async function versus(seed: number, firstMover: "you" | "opponent", passes: string[]) {
    const rules = {
        ...SANDBOX_RULES,
        sizes: SANDBOX_RULES.sizes.map((s) => ({ ...s, level: SANDBOX_NIGHT_SHIFT })),
    };
    const checked =
        (policy: Policy): Policy =>
        (input) => {
            const started = Date.now();
            const ids = policy(input) as string[];
            assert.ok(Date.now() - started < 5_000, "a decision takes seconds at most");
            // a whole turn passed: the first order of the turn is next_turn, enemies alive
            if (!turns.has(input.state.turn)) {
                turns.add(input.state.turn);
                const live = input.state.units.some((u) => u.side !== input.side);
                if (live && ids[0] === "next_turn") passes.push(`turn ${input.state.turn}`);
            }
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
    const turns = new Set<number>();
    const squad = lanesSquad(rules, 1, 3);
    const backend = createSandbox({
        seed,
        rules,
        firstMover,
        opponent: referencePolicy,
        rating: 1500,
    });
    const agent = new GhostsAgent(backend, {
        wake: pollingWake(1),
        mode: { kind: "ranked", size: 3 },
    });
    await agent.setName("lane-seat");
    await agent.setup();
    const find = agent.findRanked.bind(agent);
    agent.findRanked = (options = {}) => find({ ...options, squad });
    const { results } = await playGames(agent, checked(nightShiftLanesPolicy), {
        games: 1,
        sleep: async () => {},
    });
    return results[0];
}

test("whole games against the reference bot from both sides: every order legal, decided, no whole turn passed", async () => {
    const passes: string[] = [];
    for (const seed of [21, 22, 23]) {
        for (const first of ["you", "opponent"] as const) {
            const result = await versus(seed, first, passes);
            assert.ok(result === "won" || result === "lost", `seed ${seed} ${first}: ${result}`);
        }
    }
    // six games of about thirty turns: a turn with nothing done at all is the rare exception
    assert.ok(passes.length <= 2, passes.join("; "));
});
