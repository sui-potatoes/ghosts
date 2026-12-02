#!/usr/bin/env -S node --experimental-strip-types
// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * Two policies head to head in the sandbox, on Night Shift (or Black Rain), ranked squads of
 * `--size`, every seed played from both sides: once moving first, once second. No key, no gas.
 *
 *   versus --a lanes --b reference --squad-a lanes --squad-b auto --games 100 --size 3
 *
 * Policies: `lanes` (`nightShiftLanesPolicy`, the fleet's default on Night Shift), `posts` (the
 * earlier post strategy, `nightShiftPolicy`), `reference`, and the posts experiments.
 * `--squad-a` and `--squad-b`: `lanes` (`lanesSquad`), `posts` (`nightShiftSquad`), `auto` (the
 * generator, seeded per game) or a squad as text (`1/2/smoke 1/2/- 1/1/frag`). `--tier` sets the
 * tier the squads are built for. Prints a line a game, the tally per side and, for each policy,
 * what its games looked like: turns passed with AP left and nothing done, the turn of the first
 * shot, the turns a game lasts, the share of its units that reached the enemy's half, throws
 * and shots a game. `--trace` prints the board at the start of every turn.
 */

import { parseArgs } from "node:util";

import { GhostsAgent, playGames } from "../agent.ts";
import { referencePolicy, type Policy } from "../bot.ts";
import { levelMap } from "../maps.ts";
import {
    lanesSquad,
    nightShiftLanesPolicyWith,
    spawnsOf,
    type LanesOptions,
} from "../night-shift-lanes.ts";
import { walkSteps } from "../night-shift-map.ts";
import { nightShiftPolicy, nightShiftPolicyWith, nightShiftSquad } from "../night-shift.ts";
import { autoSquad, describeSquad, parseSquad, type Loadout } from "../ranked.ts";
import {
    createSandbox,
    SANDBOX_LEVEL,
    SANDBOX_LEVELS,
    SANDBOX_NIGHT_SHIFT,
    SANDBOX_RULES,
} from "../sandbox.ts";
import type { GameState } from "../types.ts";
import { pollingWake } from "../wake.ts";

const { values } = parseArgs({
    options: {
        a: { type: "string", default: "lanes" },
        b: { type: "string", default: "reference" },
        "squad-a": { type: "string", default: "lanes" },
        "squad-b": { type: "string", default: "auto" },
        games: { type: "string", default: "10" },
        first: { type: "string", default: "1" },
        size: { type: "string", default: "3" },
        tier: { type: "string", default: "1" },
        level: { type: "string", default: "night-shift" },
        quiet: { type: "boolean", default: false },
        /** Print the board at the start of every turn. */
        trace: { type: "boolean", default: false },
    },
});

const passes: string[] = [];
let lastPlan = "";
/** The lane bot with `options`, its passes collected and, in a trace, its plan printed when it changes. */
function lanesWith(options: LanesOptions): Policy {
    return nightShiftLanesPolicyWith({
        ...options,
        onPass: (reason) => passes.push(reason),
        onPlan: (plan, turn) => {
            const roles = [...plan.assignment.values()].map((a) => `${a.role}:${a.lane}`).join(" ");
            const key = `${plan.kind} (${plan.lanes.join(", ")}) ${roles}`;
            if (values.trace && key !== lastPlan) console.log(`plan at turn ${turn}: ${key}`);
            lastPlan = key;
        },
    });
}
const POLICIES: Record<string, Policy> = {
    reference: referencePolicy,
    lanes: lanesWith({}),
    posts: nightShiftPolicy,
    "lanes-storm3": lanesWith({ plan: "storm3" }),
    "lanes-two": lanesWith({ plan: "two_lanes" }),
    "lanes-one": lanesWith({ plan: "one_lane" }),
    "lanes-own": lanesWith({ fight: "own" }),
    "lanes-march": lanesWith({ converge: false }),
    "night-shift": nightShiftPolicy,
    // experiments: the strategy without one of its parts
    "night-shift-no-posts": nightShiftPolicyWith({ posts: false }),
    "night-shift-no-smoke": nightShiftPolicyWith({ smoke: false }),
    "night-shift-hold": nightShiftPolicyWith({ hold: true }),
    "night-shift-ambush": nightShiftPolicyWith({ ambush: true }),
};
const policyOf = (name: string) => {
    const policy = POLICIES[name];
    if (!policy)
        throw new Error(`--a and --b are one of ${Object.keys(POLICIES).join(", ")}, not ${name}.`);
    return policy;
};
const level = values.level === "black-rain" ? SANDBOX_LEVEL : SANDBOX_NIGHT_SHIFT;
const rules = { ...SANDBOX_RULES, sizes: SANDBOX_RULES.sizes.map((size) => ({ ...size, level })) };
const size = Number(values.size);
const tier = Number(values.tier);
const squadOf = (spec: string, seed: number): Loadout[] =>
    spec === "lanes"
        ? lanesSquad(rules, tier, size)
        : spec === "posts" || spec === "night-shift"
          ? nightShiftSquad(rules, tier, size)
          : spec === "auto"
            ? autoSquad(rules, tier, size, { seed }).squad
            : parseSquad(spec);

/** The board: `A`-`D` policy a's units, `w`-`z` policy b's, with their health below. */
function board(state: GameState, sideA: number, labels: Map<string, string>): string {
    const marks = new Map<string, string>();
    const notes: string[] = [];
    for (const side of [sideA, 1 - sideA]) {
        const letters = side === sideA ? "ABCD" : "wxyz";
        const units = state.units.filter((u) => u.side === side);
        for (const unit of [...units].sort((p, q) => (p.recruit < q.recruit ? -1 : 1))) {
            if (!labels.has(unit.recruit)) {
                labels.set(
                    unit.recruit,
                    letters[[...labels.values()].filter((l) => letters.includes(l)).length],
                );
            }
        }
    }
    for (const unit of state.units) {
        const label = labels.get(unit.recruit)!;
        marks.set(`${unit.x},${unit.y}`, label);
        const fx = unit.effects.map((e) => e.kind).join("+");
        notes.push(`${label} ${unit.x},${unit.y} hp ${unit.hp} ap ${unit.ap}${fx ? ` ${fx}` : ""}`);
    }
    const rows = state.tiles.map(
        (row, x) =>
            `${String(x).padStart(3)} ` +
            row
                .map((tile, y) => {
                    const mark = marks.get(`${x},${y}`);
                    if (mark) return mark;
                    if (tile.kind === "cover") {
                        return Math.max(tile.left, tile.top, tile.right, tile.bottom) === 2
                            ? "H"
                            : "c";
                    }
                    return { empty: ".", wall: "#", unwalkable: "~", obstacle: "o" }[tile.kind];
                })
                .join(""),
    );
    return [`turn ${state.turn} (side ${state.active} to move)`, ...rows, notes.join("; ")].join(
        "\n",
    );
}

/** What one policy's games looked like, summed over games. */
interface Behaviour {
    games: number;
    passed: number;
    contact: number;
    contactGames: number;
    turns: number;
    units: number;
    reached: number;
    throws: number;
    shots: number;
}
const blank = (): Behaviour => ({
    games: 0,
    passed: 0,
    contact: 0,
    contactGames: 0,
    turns: 0,
    units: 0,
    reached: 0,
    throws: 0,
    shots: 0,
});
const behaviour = { a: blank(), b: blank() };
const FIRE = new Set(["damage", "critical_hit", "miss", "dodged"]);

const [a, b] = [policyOf(values.a!), policyOf(values.b!)];
const tally = { first: { won: 0, lost: 0, draw: 0 }, second: { won: 0, lost: 0, draw: 0 } };
let turns = 0;
let played = 0;
const from = Number(values.first);
for (let seed = from; seed < from + Number(values.games); seed++) {
    for (const firstMover of ["you", "opponent"] as const) {
        const mine = squadOf(values["squad-a"]!, seed * 2);
        const theirs = squadOf(values["squad-b"]!, seed * 2 + 1);
        const sideA = firstMover === "you" ? 0 : 1;
        let last: GameState | null = null;
        let shown = -1;
        let contact: number | null = null;
        const labels = new Map<string, string>();
        // per policy: the turns it moved in, those it passed, units seen and those past halfway
        const seen = { a: new Map<number, boolean>(), b: new Map<number, boolean>() };
        const units = { a: new Set<string>(), b: new Set<string>() };
        const reached = { a: new Set<string>(), b: new Set<string>() };
        let halves: [Map<string, number>, Map<string, number>] | null = null;
        const watch =
            (policy: Policy, who: "a" | "b"): Policy =>
            (input) => {
                const { state, side } = input;
                last = state;
                if (values.trace && state.turn !== shown) {
                    shown = state.turn;
                    console.log(board(state, sideA, labels));
                }
                if (contact === null && state.history.some((r) => FIRE.has(r.kind)))
                    contact = state.turn;
                const level = state.level ? levelMap(state.level, SANDBOX_LEVELS) : null;
                if (!halves && level) {
                    const [p, q] = spawnsOf(level.positions);
                    halves = [walkSteps(state, p), walkSteps(state, q)];
                }
                for (const unit of state.units.filter((u) => u.side === side)) {
                    units[who].add(unit.recruit);
                    const key = `${unit.x},${unit.y}`;
                    const own = halves?.[side].get(key);
                    const theirs = halves?.[1 - side].get(key);
                    if (own !== undefined && theirs !== undefined && theirs < own)
                        reached[who].add(unit.recruit);
                }
                const ids = policy(input) as string[];
                const firstCall = !seen[who].has(state.turn);
                const withAp = state.units.some((u) => u.side === side && u.ap > 0);
                const live = state.units.some((u) => u.side !== side);
                if (firstCall) seen[who].set(state.turn, withAp && live && ids[0] === "next_turn");
                for (const id of ids) {
                    if (/^(grenade|flashbang|smoke_grenade):/.test(id)) behaviour[who].throws++;
                    if (id.startsWith("attack:")) behaviour[who].shots++;
                }
                return ids;
            };
        const backend = createSandbox({
            seed,
            rules,
            firstMover,
            opponentSquad: theirs,
            opponent: watch(b, "b"),
            // the tier the squads are built for: placement counts the rating as it is
            rating: [1000, 1500, 1700, 2000][tier] ?? 1500,
        });
        const agent = new GhostsAgent(backend, {
            wake: pollingWake(1),
            mode: { kind: "ranked", size },
        });
        await agent.setName("versus-a");
        await agent.setup();
        const find = agent.findRanked.bind(agent);
        agent.findRanked = (options = {}) => find({ ...options, squad: mine });
        const { results } = await playGames(agent, watch(a, "a"), {
            games: 1,
            sleep: async () => {},
        });
        const result = (results[0] ?? "draw") as "won" | "lost" | "draw";
        const row = firstMover === "you" ? tally.first : tally.second;
        row[result in row ? result : "draw"]++;
        const state = last as GameState | null;
        turns += state?.turn ?? 0;
        played++;
        for (const who of ["a", "b"] as const) {
            const m = behaviour[who];
            m.games++;
            m.passed += [...seen[who].values()].filter(Boolean).length;
            m.turns += state?.turn ?? 0;
            m.units += units[who].size;
            m.reached += reached[who].size;
            if (contact !== null) {
                m.contact += contact;
                m.contactGames++;
            }
        }
        if (!values.quiet) {
            const alive = (side: number) => state?.units.filter((u) => u.side === side).length ?? 0;
            console.log(
                `seed ${seed} a ${firstMover === "you" ? "first " : "second"} ${result.padEnd(4)} ` +
                    `turn ${state?.turn ?? "?"} left ${alive(sideA)}v${alive(1 - sideA)} ` +
                    `contact ${contact ?? "-"} a ${describeSquad(mine)} | b ${describeSquad(theirs)}`,
            );
        }
    }
}
const rate = (row: { won: number; lost: number; draw: number }) =>
    `${row.won}-${row.lost}-${row.draw} (${Math.round((100 * row.won) / Math.max(1, row.won + row.lost + row.draw))}%)`;
console.log(
    `${values.a} vs ${values.b} on ${values.level}, size ${size}, tier ${tier}: ` +
        `a first ${rate(tally.first)}, a second ${rate(tally.second)}, ` +
        `total ${rate({
            won: tally.first.won + tally.second.won,
            lost: tally.first.lost + tally.second.lost,
            draw: tally.first.draw + tally.second.draw,
        })}, mean turns ${(turns / Math.max(1, played)).toFixed(1)}`,
);
for (const who of ["a", "b"] as const) {
    const m = behaviour[who];
    const per = (n: number) => (n / Math.max(1, m.games)).toFixed(2);
    console.log(
        `  ${who} ${who === "a" ? values.a : values.b}: passed turns/game ${per(m.passed)}, ` +
            `first contact turn ${(m.contact / Math.max(1, m.contactGames)).toFixed(1)}, ` +
            `turns/game ${per(m.turns)}, reached enemy half ${Math.round((100 * m.reached) / Math.max(1, m.units))}%, ` +
            `throws/game ${per(m.throws)}, shots/game ${per(m.shots)}`,
    );
}
if (passes.length) console.log(`  lanes passed with AP left ${passes.length}x, e.g. ${passes[0]}`);
