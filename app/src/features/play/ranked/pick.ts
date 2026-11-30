// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * What the starting-squad screen shows, apart from the screen: the choices
 * for a size (the squad the device remembers for it first, then the squad
 * presets of `squads.ts`), and each squad's profile in plain words, worked out
 * from the numbers a match would use (`unitStats` in the economy) against the
 * presets offered beside it. Nothing here prices, unlocks or rates anything on
 * its own. Tested in `tests/play-squads.test.ts`.
 */

import { unitStats, type Loadout, type Mode } from "../economy/index.ts";
import { fitSquad, parseSaved, savedSquadRefusal, type Stand } from "./model.ts";
import { presetCards, type SquadPresetId } from "./squads.ts";

/* === Strengths ======================================================== */

export type StrengthKey = "armor" | "hp" | "damage" | "range" | "mobility" | "grenades";

export type Strengths = Record<StrengthKey, number>;

/** How each number is made from the units' own, and whether it adds up or averages. */
const STRENGTHS: {
    key: StrengthKey;
    of: (stats: ReturnType<typeof unitStats>) => number;
    total: boolean;
}[] = [
    { key: "armor", of: (s) => s.armor, total: true },
    { key: "hp", of: (s) => s.hp, total: true },
    // The middle of a normal hit, added up over the squad: one shot from each unit.
    { key: "damage", of: (s) => (s.damage[0] + s.damage[1]) / 2, total: true },
    { key: "range", of: (s) => s.range, total: false },
    { key: "mobility", of: (s) => s.mobility, total: false },
    { key: "grenades", of: (s) => s.grenades, total: true },
];

const round1 = (n: number) => Math.round(n * 10) / 10;

const unitsOf = (stands: Stand[]): Loadout[] => stands.filter((u): u is Loadout => !!u);

/**
 * The squad's strengths: armor, health, damage and grenades added up over
 * the units, range and mobility as the squad's average. Empty places count
 * for nothing; with no unit at all every number is 0.
 */
export function squadStrengths(units: Stand[]): Strengths {
    const stats = unitsOf(units).map(unitStats);
    return Object.fromEntries(
        STRENGTHS.map(({ key, of, total }) => {
            const sum = stats.reduce((n, s) => n + of(s), 0);
            return [key, round1(total || stats.length === 0 ? sum : sum / stats.length)];
        }),
    ) as Strengths;
}

/* === Profile ========================================================== */

/** A squad's general character: one or two plain words per category. */
export type SquadProfile = {
    range: "Long" | "Close" | "Mixed" | "Standard";
    armor: "Heavy" | "Medium" | "Light";
    /** The utilities carried, the most carried first; "Mixed" for all three, "None" for none. */
    utility: string;
    pace: "Fast" | "Slow" | "Standard";
};

/** The categories in the order the screen shows them, with their labels. */
export const PROFILE: { key: keyof SquadProfile; label: string }[] = [
    { key: "range", label: "Range" },
    { key: "armor", label: "Armor" },
    { key: "utility", label: "Utility" },
    { key: "pace", label: "Pace" },
];

/** The word for each utility a unit can carry. */
export const UTILITY_WORD: Record<string, string> = {
    "frag-grenade": "Grenades",
    flashbang: "Flashbangs",
    "smoke-grenade": "Smoke",
};

/** Armor per unit, as the three armors give it (1, 2, 3): the bands the words stand for. */
const armorBand = (perUnit: number): SquadProfile["armor"] =>
    perUnit >= 2.5 ? "Heavy" : perUnit >= 1.5 ? "Medium" : "Light";

/** What a profile compares a squad against: the presets offered beside it. */
export type ProfileField = {
    /** The lowest and highest of each strength over the offered presets. */
    low: Strengths;
    high: Strengths;
    /** The shortest range any of their units has: a standard rifle's. */
    shortest: number;
};

/** The field of the offered presets (locked ones are not what they will be: left out). */
export function profileField(squads: Stand[][]): ProfileField {
    const lists = squads.map(squadStrengths);
    const keys = STRENGTHS.map((s) => s.key);
    const of = (pick: (...n: number[]) => number) =>
        Object.fromEntries(
            keys.map((k) => [k, lists.length ? pick(...lists.map((l) => l[k])) : 0]),
        ) as Strengths;
    const ranges = squads.flatMap((s) => unitsOf(s).map((u) => unitStats(u).range));
    return {
        low: of(Math.min),
        high: of(Math.max),
        shortest: ranges.length ? Math.min(...ranges) : 0,
    };
}

/**
 * A squad's general character, true for these units against the presets
 * offered beside them, one value per category:
 *
 * - range: "Long" for the longest average range of the field when most
 *   units outrange a standard rifle; "Close" for the shortest when most
 *   carry the standard rifle's range; "Mixed" when some units outrange a
 *   standard rifle and some do not; else "Standard";
 * - armor: the band of the armor per unit ("Light", "Medium", "Heavy");
 * - utility: what the units carry, by name, the most carried first ("Grenades",
 *   "Grenades · Smoke"); "Mixed" when all three kinds are carried, "None" for none;
 * - pace: "Fast" for the highest mobility of the field, "Slow" for the lowest,
 *   else "Standard".
 *
 * "Highest" and "lowest" need a difference: where the presets are level a
 * preset is "Standard" in it (a remembered squad beyond all of them still
 * stands out), so the words stay true at every tier and size. Empty places
 * count for nothing; with no unit at all there is no profile.
 */
export function squadProfile(stands: Stand[], field: ProfileField): SquadProfile | null {
    const units = unitsOf(stands);
    if (units.length === 0) return null;
    const s = squadStrengths(units);
    const { low, high } = field;
    // The most (or least) of the field and not level with all of it: a remembered
    // squad beyond every preset stands out even where the presets do not differ.
    const top = (k: StrengthKey) => s[k] >= high[k] && s[k] > low[k];
    const bottom = (k: StrengthKey) => s[k] <= low[k] && s[k] < high[k];
    const long = units.filter((u) => unitStats(u).range > field.shortest).length;

    const range: SquadProfile["range"] =
        top("range") && long * 2 >= units.length
            ? "Long"
            : bottom("range") && long * 2 < units.length
              ? "Close"
              : long > 0 && long < units.length
                ? "Mixed"
                : "Standard";

    const carried = new Map<string, number>();
    for (const u of units)
        if (u.utility && UTILITY_WORD[u.utility])
            carried.set(UTILITY_WORD[u.utility], (carried.get(UTILITY_WORD[u.utility]) ?? 0) + 1);
    // The most carried first; level counts keep the catalog's order.
    const order = Object.values(UTILITY_WORD);
    const kinds = [...carried]
        .sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]))
        .map(([word]) => word);
    const utility =
        kinds.length === 0 ? "None" : kinds.length >= order.length ? "Mixed" : kinds.join(" · ");

    return {
        range,
        armor: armorBand(s.armor / units.length),
        utility,
        pace: top("mobility") ? "Fast" : bottom("mobility") ? "Slow" : "Standard",
    };
}

/* === Choices ========================================================== */

export const YOURS = "yours";

export type PickChoice = {
    /** `yours` or the squad preset's id. */
    id: typeof YOURS | SquadPresetId;
    kind: "yours" | "preset";
    name: string;
    /** One line on how it plays. */
    tagline: string;
    /** One per place; null is a place with no unit (only on the remembered squad). */
    stands: Stand[];
    /** Why it cannot be picked at this rank. */
    locked?: string;
    /** What the builder will flag on the remembered squad: over the budget, locked gear, an empty place. */
    issue?: string;
    /** Its general character (`squadProfile`); none on a locked preset or an empty squad. */
    profile: SquadProfile | null;
};

const YOURS_TAGLINE = "The squad you built last";

/** The squad the device remembers for this size, fitted to it; null when none is. */
export function rememberedFor(
    raw: string | null,
    rating: number,
    mode: Mode,
    budget: number | null,
): Stand[] | null {
    const own = parseSaved(raw).squads[mode];
    return own ? fitSquad(own, rating, mode, budget) : null;
}

/**
 * The choices for a size, in order: the remembered squad (`stands`, when
 * there is one), then every squad preset worked out for the tier, size and
 * budget, locked ones included with their reason. Every squad's profile is
 * read against the presets on offer, so a preset's words do not change with
 * what the device remembers.
 */
export function pickChoices(
    stands: Stand[] | null,
    rating: number,
    mode: Mode,
    budget: number | null,
): PickChoice[] {
    const cards = presetCards(rating, mode, budget);
    const field = profileField(cards.filter((c) => !c.locked).map((c) => c.units));
    const out: PickChoice[] = [];
    if (stands) {
        const issue = savedSquadRefusal(stands, rating, mode, budget);
        out.push({
            id: YOURS,
            kind: "yours",
            name: "Your squad",
            tagline: YOURS_TAGLINE,
            stands,
            ...(issue ? { issue } : {}),
            profile: squadProfile(stands, field),
        });
    }
    for (const card of cards)
        out.push({
            id: card.preset.id,
            kind: "preset",
            name: card.preset.name,
            tagline: card.preset.tagline,
            stands: card.units,
            ...(card.locked ? { locked: card.locked } : {}),
            // A locked preset's units are not what it will be: no profile for it.
            profile: card.locked ? null : squadProfile(card.units, field),
        });
    return out;
}

/** Where the cursor starts: the remembered squad, else the first preset the rank allows. */
export function firstChoice(choices: PickChoice[]): PickChoice | undefined {
    return choices.find((c) => c.kind === "yours") ?? choices.find((c) => !c.locked) ?? choices[0];
}
