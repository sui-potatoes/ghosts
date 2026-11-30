// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * The ranked standing as the app reads it from the `Account` (`features/play/rating.ts`)
 * and the rating reset's gate (`chain/ranked-core.ts`, `account::reset_rating`'s checks in
 * its order). No rating is stored on the device any more.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { availableIn, resetDeny } from "../src/chain/ranked-core.ts";
import {
    applyRules,
    DEFAULT_RULES,
    economyRules,
    standingRating,
} from "../src/features/play/economy/index.ts";
import {
    bandProgress,
    progressText,
    rankOf,
    rankShift,
    shiftText,
    tierNameOf,
} from "../src/features/play/rank.ts";
import {
    DEFAULT_RATING,
    NEW_PLAYER,
    ratingChange,
    standingOf,
} from "../src/features/play/rating.ts";

const DAY = 86_400_000;

const account = (rating: number, wins = 0, losses = 0, draws = 0, resets = 0, lastResetMs = 0) => ({
    ...NEW_PLAYER,
    rating: { rating: String(rating), deviation: "120" },
    score: { wins: String(wins), losses: String(losses), draws: String(draws) },
    resets,
    lastResetMs: String(lastResetMs),
});

test("the standing reads the account: rating, ranked games, tier, budgets, resets", () => {
    applyRules(DEFAULT_RULES);
    const s = standingOf(account(1720, 7, 4, 1, 2, 5 * DAY));
    assert.equal(s.rating, 1720);
    assert.equal(s.deviation, 120);
    assert.equal(s.games, 12);
    assert.deepEqual([s.wins, s.losses, s.draws], [7, 4, 1]);
    assert.equal(s.tier.name, "Operative");
    assert.deepEqual(s.budgets, { "3x3": 190, "4x4": 255 });
    assert.equal(s.placementLeft, 0);
    assert.equal(s.resets, 2);
    assert.equal(s.lastResetMs, 5 * DAY);
});

test("the placement floor: fewer than 5 ranked games stand at Contractor at least", () => {
    applyRules(DEFAULT_RULES);
    const fresh = standingOf(NEW_PLAYER);
    assert.equal(fresh.rating, DEFAULT_RATING);
    assert.equal(fresh.tier.name, "Contractor");
    assert.equal(fresh.placementLeft, 5);
    // A placing player below Contractor's floor still builds to Contractor's budget.
    const low = standingOf(account(1340, 1, 2));
    assert.equal(low.tier.name, "Contractor");
    assert.equal(low.budgets["3x3"], 150);
    assert.equal(low.placementLeft, 2);
    // Placed, the rating alone decides.
    assert.equal(standingOf(account(1340, 3, 2)).tier.name, "Freelancer");
    assert.equal(standingRating(1340, 5), 1340);
    assert.equal(standingRating(1340, 4), 1400);
    assert.equal(standingRating(1800, 0), 1800);
});

test("the live rules move the standing without a new app", () => {
    applyRules({
        ...DEFAULT_RULES,
        version: 3,
        placement: { games: 2, tier: 0 },
        tiers: DEFAULT_RULES.tiers.map((t, i) => (i === 2 ? { ...t, min: 1700 } : t)),
    });
    assert.equal(standingOf(account(1680, 5, 5)).tier.name, "Contractor");
    assert.equal(standingOf(NEW_PLAYER).tier.name, "Contractor");
    assert.equal(standingOf(account(1300, 1, 0)).tier.name, "Freelancer");
    applyRules(DEFAULT_RULES);
    assert.equal(economyRules().version, 0);
});

test("a ranked game's change: the rating and the tier, the placement floor at each end", () => {
    applyRules(DEFAULT_RULES);
    const up = ratingChange({ rating: 1640, games: 10 }, { rating: 1656, games: 11 });
    assert.deepEqual(
        { before: up.before, after: up.after, delta: up.delta, tier: up.tier },
        {
            before: 1640,
            after: 1656,
            delta: 16,
            tier: { before: "Contractor", after: "Operative" },
        },
    );
    assert.equal(up.shift.kind, "promoted");
    assert.equal(ratingChange({ rating: 1500, games: 3 }, { rating: 1484, games: 4 }).tier, null);
    // The fifth game lifts the floor: the tier falls with it.
    assert.deepEqual(ratingChange({ rating: 1380, games: 4 }, { rating: 1370, games: 5 }).tier, {
        before: "Contractor",
        after: "Freelancer",
    });
});

const gate = (patch: Partial<Parameters<typeof resetDeny>[0]>) =>
    resetDeny({
        rating: 1720,
        busy: null,
        resets: 0,
        lastResetMs: 0,
        cooldownMs: 7 * DAY,
        now: 100 * DAY,
        ...patch,
    });

const AT_START = "Nothing to reset: no progress past where new players start";

test("the reset: from above 1500 only, never in a game or a search, once a week", () => {
    assert.equal(gate({}), undefined);
    assert.equal(gate({ rating: 1500 }), AT_START);
    assert.equal(gate({ rating: 1320 }), AT_START);
    assert.equal(gate({ rating: 1501 }), undefined);
    assert.equal(gate({ busy: "match" }), "Not during a match");
    assert.equal(gate({ busy: "search" }), "Not during a search");
    // The first reset has no cooldown; the next waits for it.
    assert.equal(gate({ resets: 0, lastResetMs: 99 * DAY }), undefined);
    assert.equal(gate({ resets: 1, lastResetMs: 96 * DAY }), "Available in 3 days");
    assert.equal(gate({ resets: 1, lastResetMs: 93 * DAY }), undefined);
    assert.equal(gate({ resets: 1, lastResetMs: 100 * DAY - 7 * DAY + 1 }), "Available in 1 min");
    // At or below the default wins over every other reason, as the contract checks it first.
    assert.equal(gate({ rating: 1500, busy: "match", resets: 1, lastResetMs: 99 * DAY }), AT_START);
});

test("available-in lines carry their unit", () => {
    assert.equal(availableIn(3 * DAY), "Available in 3 days");
    assert.equal(availableIn(DAY), "Available in 1 day");
    assert.equal(availableIn(DAY - 1), "Available in 24 hours");
    assert.equal(availableIn(5 * 3_600_000 + 1), "Available in 6 hours");
    assert.equal(availableIn(90_000), "Available in 2 min");
});

test("no rating is kept on the device any more", () => {
    const source = readFileSync(new URL("../src/features/play/rating.ts", import.meta.url), "utf8");
    assert.doesNotMatch(source, /localStorage|sessionStorage/);
});

// === Ranks ==================================================================

test("tierOf through the rank: the contract's bands, each from its lowest rating", () => {
    applyRules(DEFAULT_RULES);
    const placed = Infinity;
    const at = (rating: number) => rankOf(rating, placed).tier.name;
    assert.equal(at(0), "Freelancer");
    assert.equal(at(1399), "Freelancer");
    assert.equal(at(1400), "Contractor");
    assert.equal(at(1649), "Contractor");
    assert.equal(at(1650), "Operative");
    assert.equal(at(1899), "Operative");
    assert.equal(at(1900), "Elite");
    assert.equal(at(5000), "Elite");
    // Every tier name is its own, and none is a recruit's rank.
    const names = [0, 1400, 1650, 1900].map(at);
    assert.equal(new Set(names).size, 4);
    assert.ok(!names.includes("Rookie"));
    assert.equal(rankOf(1900, placed).top, true);
    assert.equal(rankOf(1899, placed).index, 2);
    assert.equal(rankOf(1899, placed).next?.name, "Elite");
    // A new player starts in the default tier; placing keeps the floor.
    assert.equal(rankOf(DEFAULT_RATING, 0).tier.name, "Contractor");
    assert.equal(rankOf(1338, 1).tier.name, "Contractor");
    assert.equal(rankOf(1338, 5).tier.name, "Freelancer");
    assert.equal(tierNameOf(1338), "Freelancer");
    assert.equal(tierNameOf(1338, 4), "Contractor");
});

test("progress runs through the band to the next tier; the first band is as wide as the second", () => {
    applyRules(DEFAULT_RULES);
    const bands = [{ min: 0 }, { min: 1400 }, { min: 1650 }, { min: 1900 }];
    assert.equal(bandProgress(bands, 1, 1400), 0);
    assert.equal(bandProgress(bands, 1, 1525), 0.5);
    assert.equal(bandProgress(bands, 2, 1899), 249 / 250);
    assert.equal(bandProgress(bands, 3, 2400), null);
    // 1150 to 1400: the width of Contractor; anything lower reads 0.
    assert.equal(bandProgress(bands, 0, 1275), 0.5);
    assert.equal(bandProgress(bands, 0, 900), 0);
    assert.equal(progressText(rankOf(1500, 10)), "40% to Operative");
    assert.equal(progressText(rankOf(2100, 10)), "Top rank");
    // Placing below the floor: at the floor of Contractor, not below it.
    assert.equal(rankOf(1338, 2).progress, 0);
});

test("a ranked game's shift: promotion, demotion, and moves within the tier", () => {
    applyRules(DEFAULT_RULES);
    const shift = (a: number, b: number, ga = 10, gb = ga + 1) =>
        rankShift({ rating: a, games: ga }, { rating: b, games: gb });
    assert.equal(shift(1640, 1656).kind, "promoted");
    assert.equal(shiftText(shift(1640, 1656)), "Promoted to Operative");
    assert.equal(shift(1652, 1640).kind, "demoted");
    assert.equal(shiftText(shift(1652, 1640)), "Demoted to Contractor");
    assert.equal(shift(1500, 1516).kind, "up");
    assert.equal(shiftText(shift(1500, 1516)), "Closer to Operative");
    assert.equal(shiftText(shift(1516, 1500)), "Further from Operative");
    assert.equal(shiftText(shift(1950, 1960)), "Holding Elite");
    assert.equal(shiftText(shift(1960, 1950)), "Slipping within Elite");
    // Exactly on a boundary is the upper tier.
    assert.equal(shift(1899, 1900).kind, "promoted");
    assert.equal(shift(1900, 1899).kind, "demoted");
    // Placing: a loss under the floor holds the tier; the fifth game lifts the floor.
    assert.equal(shift(1500, 1338, 0, 1).kind, "down");
    assert.equal(shiftText(shift(1500, 1338, 0, 1)), "Further from Operative");
    assert.equal(shift(1360, 1340, 2, 3).kind, "held");
    assert.equal(shift(1380, 1370, 4, 5).kind, "demoted");
    assert.equal(shiftText(shift(1380, 1370, 4, 5)), "Demoted to Freelancer");
});
