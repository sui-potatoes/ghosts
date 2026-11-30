// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict";
import { test } from "node:test";

import {
    itemsFor,
    priceOf,
    squadSize,
    TIERS,
    unitStats,
    validateSquad,
    type Loadout,
    type Mode,
} from "../src/features/play/economy/index.ts";
import {
    emptySaved,
    serializeSaved,
    squadCost,
    squadFor,
} from "../src/features/play/ranked/model.ts";
import {
    firstChoice,
    pickChoices,
    rememberedFor,
    PROFILE,
    profileField,
    squadProfile,
    squadStrengths,
    UTILITY_WORD,
    YOURS,
    type SquadProfile,
} from "../src/features/play/ranked/pick.ts";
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

test("every preset has a name and roles for four places", () => {
    assert.ok(SQUAD_PRESETS.length >= 3 && SQUAD_PRESETS.length <= 4);
    for (const preset of SQUAD_PRESETS) {
        assert.ok(preset.name.length > 0);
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

/* === The starting-squad screen (pick.ts) ============================== */

const ARMOR_RANK: Record<string, number> = { "armor-1": 1, "armor-2": 2, "armor-3": 3 };

test("each preset builds what it is for at every tier and size", () => {
    for (const { tier, rating } of ratings())
        for (const mode of MODES) {
            const cards = presetCards(rating, mode, tier.budget[mode]);
            const units = (id: string): Loadout[] => cards.find((c) => c.preset.id === id)!.units;
            const at = (id: string) => `${id} at ${tier.id} ${mode}`;
            const longRifle = tier.items.some((id) => id === "rifle-2" || id === "rifle-3");

            // Balanced: a runner with a grenade; a third with range once a longer rifle unlocks;
            // at four a side the fourth in the heaviest armor.
            const balanced = units("balanced");
            assert.ok(
                balanced.some((u) => u.armor === "armor-1" && u.utility === "frag-grenade"),
                at("balanced"),
            );
            if (longRifle) assert.notEqual(balanced[1].weapon, "rifle-1", at("balanced"));
            if (mode === "4x4") {
                const heaviest = Math.max(...balanced.map((u) => ARMOR_RANK[u.armor]));
                assert.equal(ARMOR_RANK[balanced[3].armor], heaviest, at("balanced"));
            }

            // Assault: frag grenades first.
            const frags = units("assault").filter((u) => u.utility === "frag-grenade").length;
            assert.ok(frags >= 2, at("assault"));

            // Marksmen, wherever it is offered: a sharpshooter rifle or better on every unit.
            if (!cards.find((c) => c.preset.id === "marksmen")!.locked)
                for (const u of units("marksmen"))
                    assert.notEqual(u.weapon, "rifle-1", at("marksmen"));

            // Bulwark: heavy plates once unlocked, medium before.
            const best = tier.items.includes("armor-3") ? 3 : 2;
            assert.ok(
                units("bulwark").some((u) => ARMOR_RANK[u.armor] === best),
                at("bulwark"),
            );
        }
});

test("every preset has a one-line tagline", () => {
    for (const preset of SQUAD_PRESETS) {
        assert.ok(preset.tagline.length > 0 && preset.tagline.length <= 32, preset.id);
        assert.ok(!preset.tagline.endsWith("."), preset.id);
    }
});

test("strengths add up armor, health, damage and grenades, and average range and mobility", () => {
    const a: Loadout = {
        preset: "assault",
        weapon: "rifle-1",
        armor: "armor-2",
        utility: "frag-grenade",
    };
    const b: Loadout = { preset: "sniper", weapon: "rifle-2", armor: "armor-1", utility: null };
    const [sa, sb] = [unitStats(a), unitStats(b)];
    const got = squadStrengths([a, b, null]);
    const mid = (s: typeof sa) => (s.damage[0] + s.damage[1]) / 2;
    assert.equal(got.armor, sa.armor + sb.armor);
    assert.equal(got.hp, sa.hp + sb.hp);
    assert.equal(got.damage, Math.round((mid(sa) + mid(sb)) * 10) / 10);
    assert.equal(got.grenades, sa.grenades + sb.grenades);
    assert.equal(got.range, Math.round(((sa.range + sb.range) / 2) * 10) / 10);
    assert.equal(got.mobility, Math.round(((sa.mobility + sb.mobility) / 2) * 10) / 10);
    assert.deepEqual(Object.values(squadStrengths([])), [0, 0, 0, 0, 0, 0]);
});

/** Average range, armor per unit and mobility, and the units' ranges, as the profile reads them. */
function profile(units: Loadout[]) {
    const stats = units.map(unitStats);
    const avg = (f: (s: (typeof stats)[number]) => number) =>
        stats.reduce((n, s) => n + f(s), 0) / stats.length;
    return {
        range: avg((s) => s.range),
        armor: avg((s) => s.armor),
        mobility: avg((s) => s.mobility),
        ranges: stats.map((s) => s.range),
    };
}

/**
 * Whether `got` is true for `units` against the field `others` (the offered
 * presets): every value checked against the units' own numbers, worked out
 * apart from `pick.ts`.
 */
function assertProfileHolds(
    got: SquadProfile | null,
    units: Loadout[],
    others: Loadout[][],
    at: string,
) {
    assert.ok(got, `${at}: has a profile`);
    const me = profile(units);
    const field = others.map(profile);
    const shortest = Math.min(...field.flatMap((p) => p.ranges));
    const long = me.ranges.filter((r) => r > shortest).length;
    const eps = 0.051; // the strengths are compared at one decimal
    const most = (k: "range" | "mobility") =>
        field.every((p) => p[k] <= me[k] + eps) && field.some((p) => p[k] < me[k] - eps);
    const least = (k: "range" | "mobility") =>
        field.every((p) => p[k] >= me[k] - eps) && field.some((p) => p[k] > me[k] + eps);

    // Every category has a value, one or two plain words, no figures.
    for (const { key } of PROFILE) {
        const value = got[key];
        assert.ok(value.length > 0, `${at}: ${key}`);
        assert.doesNotMatch(value, /\d/, `${at}: ${key}`);
        assert.ok(value.split(" · ").length <= 2, `${at}: ${key} "${value}"`);
    }

    const said = (key: keyof SquadProfile) => `${at}: ${key} "${got[key]}"`;
    switch (got.range) {
        case "Long":
            assert.ok(most("range") && long * 2 >= units.length, said("range"));
            break;
        case "Close":
            assert.ok(least("range") && long * 2 < units.length, said("range"));
            break;
        case "Mixed":
            assert.ok(long > 0 && long < units.length, said("range"));
            break;
        case "Standard":
            // Nothing to say: not past the field with most units long, not short of it.
            assert.ok(!(long > 0 && long < units.length), said("range"));
            assert.ok(!(most("range") && long * 2 >= units.length), said("range"));
            assert.ok(!(least("range") && long * 2 < units.length), said("range"));
            break;
    }

    const band = me.armor >= 2.5 ? "Heavy" : me.armor >= 1.5 ? "Medium" : "Light";
    assert.equal(got.armor, band, said("armor"));

    const counts = new Map<string, number>();
    for (const u of units) if (u.utility) counts.set(u.utility, (counts.get(u.utility) ?? 0) + 1);
    const words = got.utility.split(" · ");
    if (counts.size === 0) assert.equal(got.utility, "None", said("utility"));
    else if (counts.size === Object.keys(UTILITY_WORD).length)
        assert.equal(got.utility, "Mixed", said("utility"));
    else {
        // Every kind carried is named, the most carried first.
        assert.deepEqual(
            [...words].sort(),
            [...counts.keys()].map((id) => UTILITY_WORD[id]).sort(),
            said("utility"),
        );
        const n = (word: string) =>
            counts.get(Object.keys(UTILITY_WORD).find((id) => UTILITY_WORD[id] === word)!)!;
        for (let i = 1; i < words.length; i++)
            assert.ok(n(words[i - 1]) >= n(words[i]), said("utility"));
    }

    if (got.pace === "Fast") assert.ok(most("mobility"), said("pace"));
    else if (got.pace === "Slow") assert.ok(least("mobility"), said("pace"));
    else assert.ok(!most("mobility") && !least("mobility"), said("pace"));
}

test("each squad's profile is a value per category, true to its units at every tier and size", () => {
    for (const { tier, rating } of ratings())
        for (const mode of MODES) {
            const budget = tier.budget[mode];
            const choices = pickChoices(null, rating, mode, budget);
            const offered = choices.filter((c) => !c.locked).map((c) => c.stands as Loadout[]);
            for (const c of choices) {
                const at = `${c.id} at ${tier.id} ${mode}`;
                if (c.locked) {
                    assert.equal(c.profile, null, at);
                    continue;
                }
                assertProfileHolds(c.profile, c.stands as Loadout[], offered, at);
            }
            // The remembered squad is read against the same field, whatever it is:
            // any preset's squad, or one of its own past every preset (over budget too).
            const own: Loadout[] = Array.from({ length: squadSize(mode) }, () => ({
                preset: "heavy",
                weapon: "rifle-1",
                armor: "armor-2",
                utility: "flashbang",
            }));
            for (const [label, mine] of [
                ...SQUAD_PRESETS.map((p) => [p.id, presetSquad(p, rating, mode, budget)] as const),
                ["its own", own] as const,
            ]) {
                const raw = serializeSaved({ ...emptySaved(), squads: { [mode]: mine } });
                const [yours] = pickChoices(
                    rememberedFor(raw, rating, mode, budget),
                    rating,
                    mode,
                    budget,
                );
                assertProfileHolds(
                    yours.profile,
                    mine,
                    offered,
                    `yours as ${label} at ${tier.id} ${mode}`,
                );
            }
        }
});

test("presets with a clear lean say it", () => {
    for (const { tier, rating } of ratings())
        for (const mode of MODES) {
            const choices = pickChoices(null, rating, mode, tier.budget[mode]);
            const of = (id: string) => choices.find((c) => c.id === id)!.profile!;
            const where = `${tier.id} ${mode}`;
            // Marksmen, wherever offered: the longest reach and light armor.
            if (!choices.find((c) => c.id === "marksmen")!.locked) {
                assert.equal(of("marksmen").range, "Long", where);
                assert.equal(of("marksmen").armor, "Light", where);
            }
            // Assault throws frag grenades; Bulwark carries flashbangs when it carries anything.
            assert.ok(of("assault").utility.includes("Grenades"), where);
            const bulwark = presetSquad(SQUAD_PRESETS[3], rating, mode, tier.budget[mode]);
            if (bulwark.some((u) => u.utility === "flashbang"))
                assert.ok(of("bulwark").utility.includes("Flashbangs"), where);
        }
});

test("a profile is standard where the field does not differ", () => {
    const squad: Loadout[] = [
        { preset: "assault", weapon: "rifle-1", armor: "armor-1", utility: "frag-grenade" },
        { preset: "assault", weapon: "rifle-1", armor: "armor-1", utility: null },
    ];
    // Alone, nothing stands out: the armor's band and what it carries.
    assert.deepEqual(squadProfile(squad, profileField([squad])), {
        range: "Standard",
        armor: "Light",
        utility: "Grenades",
        pace: "Standard",
    });
    const bare = squad.map((u) => ({ ...u, utility: null }));
    assert.equal(squadProfile(bare, profileField([bare]))?.utility, "None");
    assert.equal(squadProfile([null, null], profileField([squad])), null);
    // Beyond every preset, a remembered squad stands out where the presets are level.
    const plated = squad.map((u) => ({ ...u, armor: "armor-3" }));
    const got = squadProfile(plated, profileField([squad]));
    assert.equal(got?.armor, "Heavy");
    assert.equal(got?.pace, "Slow");
    // All three utilities: one word for them.
    const all: Loadout[] = ["frag-grenade", "flashbang", "smoke-grenade"].map((utility) => ({
        ...squad[0],
        utility,
    }));
    assert.equal(squadProfile(all, profileField([all]))?.utility, "Mixed");
});

test("the choices: the remembered squad first when there is one, then every preset", () => {
    for (const tier of TIERS)
        for (const mode of MODES) {
            const budget = tier.budget[mode];
            const fresh = pickChoices(null, tier.min, mode, budget);
            assert.deepEqual(
                fresh.map((c) => c.id),
                SQUAD_PRESETS.map((p) => p.id),
            );
            assert.equal(firstChoice(fresh)?.id, fresh.find((c) => !c.locked)?.id);
            for (const c of fresh) {
                assert.equal(c.stands.length, squadSize(mode), `${c.id} ${tier.id} ${mode}`);
                assert.equal(c.profile === null, !!c.locked, c.id);
            }

            const mine: Loadout[] = presetSquad(SQUAD_PRESETS[1], tier.min, mode, budget);
            const raw = serializeSaved({ ...emptySaved(), squads: { [mode]: mine } });
            const stands = rememberedFor(raw, tier.min, mode, budget);
            assert.deepEqual(stands, mine);
            const withMine = pickChoices(stands, tier.min, mode, budget);
            assert.equal(withMine[0].id, YOURS);
            assert.equal(withMine[0].name, "Your squad");
            assert.equal(withMine[0].tagline, "The squad you built last");
            assert.deepEqual(
                withMine.slice(1).map((c) => c.profile),
                fresh.map((c) => c.profile),
                "a remembered squad does not change the presets' words",
            );
            assert.equal(withMine[0].issue, undefined);
            assert.equal(firstChoice(withMine)?.id, YOURS);
            assert.equal(withMine.length, SQUAD_PRESETS.length + 1);
        }
});

test("switching size: the cards follow the size and its budget, and only that size's squad is offered", () => {
    const tier = TIERS[1];
    const three = presetSquad(SQUAD_PRESETS[0], tier.min, "3x3", tier.budget["3x3"]);
    const raw = serializeSaved({ ...emptySaved(), squads: { "3x3": three } });
    assert.ok(rememberedFor(raw, tier.min, "3x3", tier.budget["3x3"]));
    assert.equal(rememberedFor(raw, tier.min, "4x4", tier.budget["4x4"]), null);
    assert.equal(rememberedFor(null, tier.min, "3x3", tier.budget["3x3"]), null);
    for (const mode of MODES) {
        const choices = pickChoices(
            rememberedFor(raw, tier.min, mode, tier.budget[mode]),
            tier.min,
            mode,
            tier.budget[mode],
        );
        assert.equal(choices[0].kind === "yours", mode === "3x3", mode);
        for (const c of choices.filter((c) => c.kind === "preset")) {
            assert.equal(c.stands.length, squadSize(mode), `${c.id} ${mode}`);
            assert.ok(squadCost(c.stands) <= tier.budget[mode], `${c.id} ${mode}`);
        }
    }
});

test("a remembered squad that no longer fits says why, and is still offered", () => {
    const top = TIERS[TIERS.length - 1];
    const low = TIERS[0];
    const rich = presetSquad(SQUAD_PRESETS[0], top.min, "3x3", top.budget["3x3"]);
    const raw = serializeSaved({ ...emptySaved(), squads: { "3x3": rich } });
    const stands = rememberedFor(raw, low.min, "3x3", low.budget["3x3"]);
    const [mine] = pickChoices(stands, low.min, "3x3", low.budget["3x3"]);
    assert.equal(mine.kind, "yours");
    assert.ok(mine.issue && mine.issue.length > 0);
    assert.ok(squadCost(mine.stands) > low.budget["3x3"]);

    const gap = serializeSaved({ ...emptySaved(), squads: { "3x3": [rich[0], null, rich[2]] } });
    const [holed] = pickChoices(
        rememberedFor(gap, top.min, "3x3", top.budget["3x3"]),
        top.min,
        "3x3",
        top.budget["3x3"],
    );
    assert.equal(holed.stands[1], null);
    assert.match(holed.issue ?? "", /type/i);
});
