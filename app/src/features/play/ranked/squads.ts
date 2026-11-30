// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * Whole-squad presets for ranked: the step a player sees before the builder.
 * A preset is a plan, not a fixed list of units: each place in the squad has a
 * role that says what it values, and the squad is worked out for the tier,
 * the size and the budget at hand. The search spends the budget first (the
 * fullest spend the price grid allows) and only then follows the roles, so a
 * preset never leaves credits it could have spent. Everything about prices and
 * unlocks comes from the economy (the contract's `Rules`); nothing here
 * changes them. Tested in `tests/play-squads.test.ts`.
 */

import {
    budgetOf,
    itemsFor,
    presetsFor,
    priceOf,
    squadSize,
    tierOf,
    TIERS,
    type Loadout,
    type Mode,
} from "../economy/index.ts";

export type SquadPresetId = "balanced" | "assault" | "marksmen" | "bulwark";

/** What one place in a squad values, item by item (catalog id; `""` is no utility). */
type Role = {
    /** The unit preset the place is named after, when its gear allows nothing closer. */
    base: string;
    values: Record<string, number>;
};

export type SquadPreset = {
    id: SquadPresetId;
    name: string;
    /** How the squad plays, for the card. */
    description: string;
    /** The roles of a 4x4 squad; a 3x3 squad takes the first three. */
    roles: Role[];
    /** An item the preset is built around: before the tier unlocks it, the preset is not offered. */
    needs?: string;
    /** How strongly the units' costs are kept even (0: the roles alone decide). */
    even: number;
};

/* === Roles ============================================================ */

const LINE: Role = {
    base: "assault",
    values: {
        "rifle-1": 2,
        "rifle-2": 3,
        "rifle-3": 5,
        "armor-1": -3,
        "armor-2": 6,
        "armor-3": 8,
        "frag-grenade": 5,
        flashbang: 2,
        "smoke-grenade": 1,
        "": 0,
    },
};

const MARKSMAN: Role = {
    base: "sniper",
    values: {
        "rifle-1": 0,
        "rifle-2": 9,
        "rifle-3": 12,
        "armor-1": 3,
        "armor-2": 2,
        "armor-3": 0,
        "smoke-grenade": 3,
        flashbang: 1,
        "frag-grenade": 1,
        "": 2,
    },
};

const RUNNER: Role = {
    base: "runner",
    values: {
        "rifle-1": 3,
        "rifle-2": 4,
        "rifle-3": 4,
        "armor-1": 6,
        "armor-2": 3,
        "armor-3": 0,
        "frag-grenade": 6,
        flashbang: 4,
        "smoke-grenade": 3,
        "": 0,
    },
};

const HEAVY: Role = {
    base: "heavy",
    values: {
        "rifle-1": 1,
        "rifle-2": 2,
        "rifle-3": 4,
        "armor-1": -10,
        "armor-2": 6,
        "armor-3": 14,
        flashbang: 4,
        "frag-grenade": 2,
        "smoke-grenade": 2,
        "": 0,
    },
};

/* === The presets ====================================================== */

export const SQUAD_PRESETS: readonly SquadPreset[] = [
    {
        id: "balanced",
        name: "Balanced",
        description:
            "A line unit holds the middle, a marksman covers from range and a runner flanks with a grenade; four a side adds a heavy. Ready for any map, weak at none.",
        roles: [LINE, MARKSMAN, RUNNER, HEAVY],
        even: 0.004,
    },
    {
        id: "assault",
        name: "Assault",
        description:
            "Frag grenades and armor first, rifles after. Close the distance, blow open the cover and win the trade up close.",
        roles: [LINE, LINE, LINE, LINE],
        even: 0.02,
    },
    {
        id: "marksmen",
        name: "Marksmen",
        description:
            "The longest rifles the rank allows on every unit, in light armor, with smoke where the credits stretch. Hold the long lanes and end the fight before it gets close.",
        roles: [MARKSMAN, MARKSMAN, MARKSMAN, MARKSMAN],
        needs: "rifle-2",
        even: 0.02,
    },
    {
        id: "bulwark",
        name: "Bulwark",
        description:
            "Armor before anything else, heavy where the rank allows, and flashbangs to stall a push. Slow to move, hard to put down.",
        roles: [HEAVY, HEAVY, HEAVY, HEAVY],
        even: 0.02,
    },
];

export const squadPresetOf = (id: string): SquadPreset | undefined =>
    SQUAD_PRESETS.find((p) => p.id === id);

/* === The search ======================================================= */

/** Every loadout the tier allows, in a fixed order. */
function loadoutsFor(rating: number): Omit<Loadout, "preset">[] {
    const weapons = itemsFor(rating, "weapon").map((i) => i.id);
    const armors = itemsFor(rating, "armor").map((i) => i.id);
    const utilities = [null, ...itemsFor(rating, "utility").map((i) => i.id)];
    const out: Omit<Loadout, "preset">[] = [];
    for (const weapon of weapons)
        for (const armor of armors)
            for (const utility of utilities) out.push({ weapon, armor, utility });
    return out;
}

const value = (role: Role, unit: Omit<Loadout, "preset">): number =>
    (role.values[unit.weapon] ?? 0) +
    (role.values[unit.armor] ?? 0) +
    (role.values[unit.utility ?? ""] ?? 0);

const cost = (unit: Omit<Loadout, "preset">): number => priceOf({ preset: "", ...unit });

/**
 * The unit preset a loadout is named after: one it is exactly, else the role's
 * own, else the open preset it shares most slots with. Every slot can be
 * swapped on every preset, so the name never limits the gear.
 */
function baseOf(unit: Omit<Loadout, "preset">, role: Role, rating: number): string {
    const open = presetsFor(rating);
    const same = (p: (typeof open)[number]) =>
        (["weapon", "armor", "utility"] as const).filter((s) => p.loadout[s] === unit[s]).length;
    const exact = open.find((p) => same(p) === 3);
    if (exact) return exact.id;
    if (open.some((p) => p.id === role.base)) return role.base;
    return [...open].sort((a, b) => same(b) - same(a))[0]?.id ?? role.base;
}

type State = { score: number; picks: Omit<Loadout, "preset">[] };

/** The largest sum of unit costs that `places` units can reach within `limit`. */
function fullestSpend(costs: number[], places: number, limit: number): number | null {
    let sums = new Set([0]);
    for (let i = 0; i < places; i++) {
        const next = new Set<number>();
        for (const s of sums) for (const c of costs) if (s + c <= limit) next.add(s + c);
        sums = next;
    }
    return sums.size ? Math.max(...sums) : null;
}

/**
 * The squad for these roles: the fullest spend within `budget` first (`null`
 * is no limit), then the roles' values, less a penalty for units whose cost
 * strays from an even share (`even`). Places keep the roles' order.
 */
function search(roles: Role[], rating: number, budget: number | null, even: number): Loadout[] {
    const options = loadoutsFor(rating);
    const costs = options.map(cost);
    const limit = budget ?? costs.reduce((a, b) => Math.max(a, b), 0) * roles.length;
    const target = fullestSpend(costs, roles.length, limit);
    const name = (picks: Omit<Loadout, "preset">[]) =>
        picks.map((unit, i) => ({ preset: baseOf(unit, roles[i], rating), ...unit }));
    // Nothing fits (a budget below the cheapest squad): the cheapest units, over budget.
    if (target === null) {
        const cheapest = options[costs.indexOf(Math.min(...costs))];
        return name(roles.map(() => cheapest));
    }
    const share = target / roles.length;
    let states = new Map<number, State>([[0, { score: 0, picks: [] }]]);
    for (const role of roles) {
        const next = new Map<number, State>();
        for (const [spent, state] of states)
            options.forEach((unit, k) => {
                const total = spent + costs[k];
                if (total > target) return;
                const score = state.score + value(role, unit) - even * (costs[k] - share) ** 2;
                const have = next.get(total);
                if (!have || score > have.score)
                    next.set(total, { score, picks: [...state.picks, unit] });
            });
        states = next;
    }
    return name(states.get(target)!.picks);
}

/* === What the step shows ============================================== */

/** Why the preset is not offered at this rating, or undefined when it is. */
export function presetLock(preset: SquadPreset, rating: number): string | undefined {
    if (!preset.needs || tierOf(rating).items.includes(preset.needs)) return undefined;
    const tier = TIERS.find((t) => t.items.includes(preset.needs!));
    return tier ? `Unlocks at ${tier.name}` : "Not available at this rank";
}

/** The preset's squad for a tier, size and budget (the tier's when none is given). */
export function presetSquad(
    preset: SquadPreset,
    rating: number,
    mode: Mode,
    budget: number | null = budgetOf(rating, mode),
): Loadout[] {
    return search(preset.roles.slice(0, squadSize(mode)), rating, budget, preset.even);
}

/** The squad the builder starts from when nothing is remembered: the first preset, Balanced. */
export const startingSquad = (rating: number, mode: Mode, budget: number | null): Loadout[] =>
    presetSquad(SQUAD_PRESETS[0], rating, mode, budget);

export type PresetCard = {
    preset: SquadPreset;
    units: Loadout[];
    cost: number;
    /** Credits the squad leaves unspent; null without a limit. */
    left: number | null;
    /** Why it cannot be picked at this rank. */
    locked?: string;
};

/** The cards of the preset step, in order. */
export function presetCards(rating: number, mode: Mode, budget: number | null): PresetCard[] {
    return SQUAD_PRESETS.map((preset) => {
        const units = presetSquad(preset, rating, mode, budget);
        const spent = units.reduce((sum, unit) => sum + priceOf(unit), 0);
        const locked = presetLock(preset, rating);
        return {
            preset,
            units,
            cost: spent,
            left: budget === null ? null : budget - spent,
            ...(locked ? { locked } : {}),
        };
    });
}

/** The least a squad of this size can leave unspent at this tier: the bound every preset meets. */
export function leastLeftover(rating: number, mode: Mode, budget: number): number {
    const spend = fullestSpend(loadoutsFor(rating).map(cost), squadSize(mode), budget);
    return spend === null ? budget : budget - spend;
}
