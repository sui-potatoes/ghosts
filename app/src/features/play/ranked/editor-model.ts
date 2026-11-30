// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * What the unit editor shows, apart from the screen: the few stats that matter
 * for each slot (each with a plain label, a line on what it means and a full
 * scale), the comparison of a focused option against what the unit carries,
 * the line under each option, and the credits a choice leaves. Every number
 * comes from the economy (`unitStats`, the match's own field stats) and the
 * contract's grenade constants; nothing here is tuned by hand.
 */

import { VISIBLE } from "@ghosts/squad/stats";

import { GRENADE_RADIUS, GRENADE_RANGE } from "../../../chain/match-rules.ts";
import { creditsText } from "../../../ui/credits-model.ts";
import { itemOf, unitStats, type Loadout, type Slot } from "../economy/index.ts";
import type { PickOption } from "./model.ts";

/** A stat the editor can show: the economy's, plus the throw of a grenade. */
export type StatKey =
    | "hp"
    | "armor"
    | "mobility"
    | "aim"
    | "damage"
    | "range"
    | "dodge"
    | "critChance"
    | "ammo"
    | "grenades"
    | "throwRange"
    | "blastRadius";

export type StatInfo = {
    label: string;
    /** What the number means, for a player who has never seen it. */
    meaning: string;
    /** The pictogram's key in `STAT_ICON`, when there is one. */
    icon?: string;
    unit?: "%";
};

/** The squad dossier's full scale for a stat (`VISIBLE` in `@ghosts/squad/stats`). */
const dossierMax = (key: string): number | undefined => VISIBLE.find((r) => r.key === key)?.max;

export const STAT_INFO: Record<StatKey, StatInfo> = {
    hp: { label: "Health", meaning: "Damage it takes before it falls", icon: "health" },
    armor: { label: "Armor", meaning: "Taken off the damage of every hit", icon: "armor" },
    mobility: { label: "Mobility", meaning: "Tiles it moves in one action", icon: "mobility" },
    aim: {
        label: "Aim",
        meaning: "Chance to hit, before cover and distance",
        icon: "aim",
        unit: "%",
    },
    damage: { label: "Damage", meaning: "A normal hit, low to high", icon: "damage" },
    range: { label: "Range", meaning: "Tiles it shoots at full aim", icon: "range" },
    dodge: { label: "Dodge", meaning: "Chance an enemy hit misses", icon: "dodge", unit: "%" },
    critChance: {
        label: "Crit chance",
        meaning: "Chance a hit does half again the damage",
        icon: "critChance",
        unit: "%",
    },
    ammo: { label: "Ammo", meaning: "Shots before a reload", icon: "ammo" },
    grenades: { label: "Grenades", meaning: "Throws it has for the match" },
    throwRange: { label: "Throw range", meaning: "Tiles a grenade can be thrown" },
    blastRadius: { label: "Blast radius", meaning: "Tiles around the landing spot it reaches" },
};

/** The stats each step shows first: what that slot changes. */
export const KEY_STATS: Record<PickOption["group"], StatKey[]> = {
    preset: ["armor", "dodge", "damage", "range", "grenades"],
    weapon: ["damage", "critChance", "range"],
    armor: ["armor", "hp", "dodge", "mobility"],
    utility: ["grenades", "throwRange", "blastRadius"],
};

/** Every stat, in the order "All stats" lists them. */
export const ALL_STATS: StatKey[] = [
    "hp",
    "armor",
    "mobility",
    "dodge",
    "aim",
    "damage",
    "critChance",
    "range",
    "ammo",
    "grenades",
    "throwRange",
    "blastRadius",
];

/** The full scale of a stat's bar; null where it is the largest value shown. */
const SCALE: Record<StatKey, number | null> = {
    hp: dossierMax("health") ?? 20,
    armor: dossierMax("armor") ?? 5,
    mobility: dossierMax("mobility") ?? 12,
    aim: dossierMax("aim") ?? 100,
    damage: dossierMax("damage") ?? 12,
    range: dossierMax("range") ?? 10,
    dodge: dossierMax("dodge") ?? 50,
    critChance: dossierMax("critChance") ?? 100,
    ammo: dossierMax("ammo") ?? 6,
    grenades: null,
    throwRange: GRENADE_RANGE,
    blastRadius: GRENADE_RADIUS,
};

export type StatValue = {
    /** `65%`, `2–7`, `5`. */
    text: string;
    /** One number to compare and draw by: the middle of a range. */
    value: number;
};

/** Every stat a unit with this loadout takes into a match. */
export function statValues(unit: Loadout): Record<StatKey, StatValue> {
    const s = unitStats(unit);
    const throws = s.grenades > 0;
    const plain = (key: StatKey, n: number): StatValue => ({
        text: STAT_INFO[key].unit === "%" ? `${n}%` : String(n),
        value: n,
    });
    const [lo, hi] = s.damage;
    return {
        hp: plain("hp", s.hp),
        armor: plain("armor", s.armor),
        mobility: plain("mobility", s.mobility),
        aim: plain("aim", s.aim),
        damage: { text: lo === hi ? String(lo) : `${lo}–${hi}`, value: (lo + hi) / 2 },
        range: plain("range", s.range),
        dodge: plain("dodge", s.dodge),
        critChance: plain("critChance", s.critChance),
        ammo: plain("ammo", s.ammo),
        grenades: plain("grenades", s.grenades),
        throwRange: plain("throwRange", throws ? GRENADE_RANGE : 0),
        blastRadius: plain("blastRadius", throws ? GRENADE_RADIUS : 0),
    };
}

export type Trend = "buff" | "nerf" | "even";

export type BoardRow = StatInfo & {
    key: StatKey;
    /** What the unit would have: the option's, or the unit's own with nothing to compare. */
    text: string;
    value: number;
    /** What the unit has now, when an option is being compared. */
    was: StatValue | null;
    /** `▲ +10`, `▼ −1`, `▲ from 2–7`; empty when nothing changes. Higher is better for every stat. */
    change: string;
    trend: Trend;
    /** The bar's full scale. */
    max: number;
};

const round = (n: number) => Math.round(n * 10) / 10;

/**
 * The stats panel: the step's key stats (or every stat with `all`), each the
 * unit's value after the option, its change from now, and its bar's scale.
 * `next` null shows the unit as it is.
 */
export function statBoard(
    group: PickOption["group"],
    now: Loadout,
    next: Loadout | null,
    all = false,
): BoardRow[] {
    const before = statValues(now);
    const after = next ? statValues(next) : before;
    return (all ? ALL_STATS : KEY_STATS[group]).map((key) => {
        const a = after[key];
        const b = before[key];
        const delta = round(a.value - b.value);
        const trend: Trend = !next || delta === 0 ? "even" : delta > 0 ? "buff" : "nerf";
        const arrow = trend === "buff" ? "▲" : "▼";
        const change =
            trend === "even"
                ? ""
                : key === "damage"
                  ? `${arrow} from ${b.text}`
                  : `${arrow} ${delta > 0 ? "+" : "−"}${Math.abs(delta)}`;
        return {
            key,
            ...STAT_INFO[key],
            text: a.text,
            value: a.value,
            was: next ? b : null,
            change,
            trend,
            max: Math.max(SCALE[key] ?? 1, a.value, b.value, 1),
        };
    });
}

/* === The line under an option ========================================= */

/**
 * What each ranked item is good for, in a few plain words, by catalog id.
 * Each claim is checked against the economy's numbers in
 * `tests/play-ranked.test.ts`; an item without a line shows the catalog's.
 */
export const ITEM_LINES: Record<string, string> = {
    "rifle-1": "Basic rifle: shortest reach, fewest crits",
    "rifle-2": "Steadier damage and more crits at longer reach",
    "rifle-3": "Hits hardest and crits most often",
    "armor-1": "Least armor, but the only one that dodges",
    "armor-2": "More armor at the same speed; no dodge",
    "armor-3": "Most armor and health; a tile slower, no dodge",
    "frag-grenade": "Damages everyone in the blast and breaks cover",
    flashbang: "Dazes the blast: their aim and dodge drop to 0",
    "smoke-grenade": "Smokes the blast: harder to hit, worse aim",
    none: "Nothing to throw; costs nothing",
};

/** The catalog id an option stands for: `rifle-2`, `none`; null for a unit type. */
export const optionItem = (option: PickOption): string | null =>
    option.group === "preset" ? null : option.key.slice(option.group.length + 1);

/** The first sentence of a catalog description. */
const firstSentence = (text: string) => text.split(/\.\s/)[0].replace(/\.$/, "");

/** Why a choice does not fit what the squad has left, or null when it does (or there is no limit). */
export function budgetRefusal(option: PickOption): string | null {
    if (option.current || option.leftAfter === null) return null;
    if (option.leftAfter >= 0 || option.delta <= 0) return null;
    return `Over the budget by ${creditsText(-option.leftAfter)}`;
}

export type OptionLine = { text: string; tone: "default" | "warn" | "dim" };

/** The row's second line: why it cannot be chosen, else what it is good for. */
export function optionLine(option: PickOption, fixed?: string): OptionLine {
    if (option.locked) return { text: option.locked, tone: "dim" };
    if (fixed && !option.current) return { text: fixed, tone: "dim" };
    const refusal = budgetRefusal(option);
    if (refusal) return { text: refusal, tone: "warn" };
    const id = optionItem(option);
    if (id === null) return { text: option.role || gearLine(option.unit), tone: "default" };
    return {
        text: ITEM_LINES[id] ?? (option.description ? firstSentence(option.description) : ""),
        tone: "default",
    };
}

/** `Standard Rifle · Light Armor · No utility`. */
function gearLine(unit: Loadout): string {
    const name = (id: string | null) => (id ? (itemOf(id)?.name ?? id) : null);
    return [name(unit.weapon), name(unit.armor), name(unit.utility) ?? "No utility"].join(" · ");
}

/** What the squad has left: `¤25`, `¤20 over`, `No limit`. */
export const leftText = (left: number | null): string =>
    left === null ? "No limit" : left >= 0 ? creditsText(left) : `${creditsText(-left)} over`;

/** The slot names a newcomer reads: the economy's `weapon` is a rifle in every case. */
export const SLOT_LABEL: Record<Slot, string> = {
    weapon: "Rifle",
    armor: "Armor",
    utility: "Grenade",
};
