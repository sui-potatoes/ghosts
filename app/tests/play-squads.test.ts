// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict";
import { test } from "node:test";

import {
    itemsFor,
    priceOf,
    squadSize,
    TIERS,
    validateSquad,
    type Mode,
} from "../src/features/play/economy/index.ts";
import { emptySaved, squadFor } from "../src/features/play/ranked/model.ts";
import {
    leastLeftover,
    presetCards,
    presetSquad,
    SQUAD_PRESETS,
    startingSquad,
} from "../src/features/play/ranked/squads.ts";
import { CREDIT_MARK, creditsDelta, creditsLabel, creditsText } from "../src/ui/credits-model.ts";

const MODES: Mode[] = ["3x3", "4x4"];

/** No preset may leave more than this unspent, whatever the tier or size. */
const LEFTOVER_BOUND = 5;

/**
 * The least a squad can leave unspent, worked out apart from `squads.ts`:
 * every distinct unit cost the tier allows, every multiset of them.
 */
function bruteLeast(rating: number, size: number, budget: number): number {
    const weapons = itemsFor(rating, "weapon").map((i) => i.price);
    const armors = itemsFor(rating, "armor").map((i) => i.price);
    const utils = [0, ...itemsFor(rating, "utility").map((i) => i.price)];
    const unit = [
        ...new Set(weapons.flatMap((w) => armors.flatMap((a) => utils.map((u) => w + a + u)))),
    ].sort((a, b) => a - b);
    let best = -1;
    const walk = (from: number, left: number, sum: number) => {
        if (left === 0) {
            if (sum <= budget) best = Math.max(best, sum);
            return;
        }
        for (let i = from; i < unit.length; i++) walk(i, left - 1, sum + unit[i]);
    };
    walk(0, size, 0);
    return best < 0 ? budget : budget - best;
}

/** What the cheapest squad costs: below it no squad fits any budget. */
const cheapest = (rating: number, mode: Mode): number =>
    squadSize(mode) *
    (Math.min(...itemsFor(rating, "weapon").map((i) => i.price)) +
        Math.min(...itemsFor(rating, "armor").map((i) => i.price)));

/** A rating inside each tier: its floor and its top. */
const ratings = () =>
    TIERS.flatMap((tier) => [
        { tier, rating: tier.min },
        { tier, rating: tier.max === null ? tier.min + 500 : tier.max - 1 },
    ]);

test("every preset at every tier and size: legal, within budget, the least leftover", () => {
    for (const { tier, rating } of ratings())
        for (const mode of MODES) {
            const budget = tier.budget[mode];
            const least = bruteLeast(rating, squadSize(mode), budget);
            assert.equal(leastLeftover(rating, mode, budget), least, `${tier.id} ${mode}`);
            assert.ok(least <= LEFTOVER_BOUND, `${tier.id} ${mode}: the grid allows ${least}`);
            for (const card of presetCards(rating, mode, budget)) {
                const at = `${card.preset.id} at ${tier.id} ${mode}`;
                if (card.locked) {
                    assert.ok(card.preset.needs, at);
                    assert.ok(!tier.items.includes(card.preset.needs!), at);
                    assert.match(card.locked, /^Unlocks at /, at);
                    continue;
                }
                assert.equal(card.units.length, squadSize(mode), at);
                assert.deepEqual(validateSquad(card.units, rating, mode), [], at);
                assert.equal(
                    card.cost,
                    card.units.reduce((n, u) => n + priceOf(u), 0),
                    at,
                );
                assert.ok(card.cost <= budget, at);
                assert.equal(card.left, budget - card.cost, at);
                assert.equal(card.left, least, `${at}: leaves ${card.left}, least is ${least}`);
            }
        }
});

test("presets follow the budget, not one tier's number", () => {
    for (const { tier, rating } of ratings())
        for (const mode of MODES)
            for (let budget = cheapest(rating, mode); budget <= 400; budget += 5)
                for (const preset of SQUAD_PRESETS) {
                    const units = presetSquad(preset, rating, mode, budget);
                    const cost = units.reduce((n, u) => n + priceOf(u), 0);
                    const at = `${preset.id} at ${tier.id} ${mode}, budget ${budget}`;
                    assert.deepEqual(validateSquad(units, rating, mode, budget), [], at);
                    assert.equal(budget - cost, bruteLeast(rating, squadSize(mode), budget), at);
                }
});

test("each tier offers at least three presets, and no two build the same squad", () => {
    for (const { tier, rating } of ratings())
        for (const mode of MODES) {
            const open = presetCards(rating, mode, tier.budget[mode]).filter((c) => !c.locked);
            assert.ok(open.length >= 3, `${tier.id} ${mode}`);
            const squads = open.map((c) =>
                JSON.stringify(c.units.map((u) => [u.weapon, u.armor, u.utility]).sort()),
            );
            assert.equal(new Set(squads).size, squads.length, `${tier.id} ${mode}`);
        }
});

test("every preset has a name and a description of a sentence or two", () => {
    assert.ok(SQUAD_PRESETS.length >= 3 && SQUAD_PRESETS.length <= 4);
    for (const preset of SQUAD_PRESETS) {
        assert.ok(preset.name.length > 0);
        const sentences = preset.description.split(/(?<=\.)\s+/).filter(Boolean);
        assert.ok(sentences.length >= 1 && sentences.length <= 2, preset.id);
        assert.ok(preset.roles.length >= 4, preset.id);
    }
});

test("Marksmen waits for the sharpshooter rifle; the others are always offered", () => {
    const rookie = TIERS[0];
    const cards = presetCards(rookie.min, "3x3", rookie.budget["3x3"]);
    assert.equal(
        cards.find((c) => c.preset.id === "marksmen")?.locked,
        `Unlocks at ${TIERS[1].name}`,
    );
    for (const tier of TIERS.slice(1))
        assert.ok(presetCards(tier.min, "3x3", tier.budget["3x3"]).every((c) => !c.locked));
});

test("with nothing remembered the builder starts from the Balanced preset", () => {
    for (const tier of TIERS)
        for (const mode of MODES) {
            const budget = tier.budget[mode];
            const squad = squadFor(emptySaved(), tier.min, mode, budget);
            assert.deepEqual(squad, startingSquad(tier.min, mode, budget));
            assert.deepEqual(squad, presetSquad(SQUAD_PRESETS[0], tier.min, mode, budget));
        }
});

test("credits read as the mark and the figure", () => {
    assert.equal(CREDIT_MARK, "¤");
    assert.equal(creditsText(150), "¤150");
    assert.equal(creditsDelta(15), "+¤15");
    assert.equal(creditsDelta(-10), "−¤10");
    assert.equal(creditsDelta(0), "+¤0");
    assert.equal(creditsLabel(55), "55 credits");
    assert.equal(creditsLabel(1), "1 credit");
});
