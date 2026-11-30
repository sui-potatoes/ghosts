// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * What a stakes squad wears. A hire carries a Standard Rifle and nothing else; a seat that
 * names loadouts (`GHOSTS_LOADOUTS`) has `setup` requisition and equip them on its recruits
 * at home before each game, so its units take the field in armor, with sharpshooter and
 * plasma rifles and every kind of grenade. Items are free to requisition; what a recruit
 * took off goes to the `Account`.
 */

import { ARMOR_NAMES, parseSquad, RIFLE_NAMES, UTILITY_NAMES, type Loadout } from "./ranked.ts";

/** A recruit at home as `outfitPlan` reads it: what each slot holds, by its on-chain name. */
export interface HomeKit<R> {
    ref: R;
    id: string;
    weapon: string | null;
    armor: string | null;
    utilities: { id: string; name: string }[];
}

/** A recruit's changes, slot by slot: only what differs from its loadout. */
export interface Outfit<R> {
    recruit: R;
    rifle?: number;
    armor?: number;
    /** The utility kind to fit, and the ids of those it carries now, to take off first. */
    utility?: { kind: number; replace: string[] };
}

/** `items::utility` names, by kind. */
const UTILITY_ITEM_NAMES = ["Frag Grenade", "Flashbang", "Smoke Grenade"] as const;

/**
 * A squad of four with a role each, varied by `seed` (the seat number) so matches differ:
 * a heavy (plasma rifle, heavy or medium armor, flashbang), a sniper (sharpshooter rifle,
 * light or medium armor, smoke), an assault (standard rifle, medium armor, frag or flashbang)
 * and a runner (light armor, frag; a sharpshooter rifle on every fourth seat).
 */
export function seatLoadouts(seed: number): Loadout[] {
    const s = Math.abs(Math.trunc(seed));
    return [
        { rifle: 3, armor: s % 3 === 2 ? 2 : 3, utility: 1 },
        { rifle: 2, armor: s % 2 ? 1 : 2, utility: 2 },
        { rifle: 1, armor: 2, utility: s % 2 ? 0 : 1 },
        { rifle: s % 4 === 3 ? 2 : 1, armor: 1, utility: 0 },
    ];
}

/**
 * `GHOSTS_LOADOUTS`: unset is none (recruits keep what they have); `auto` is `seatLoadouts` of
 * the seat its key file names (`agent-7.key` is seat 7); anything else a squad as `parseSquad`
 * reads it (`heavy sniper assault runner`, `3/3/flashbang 2/1/smoke ...`).
 */
export function loadoutsFromEnv(value: string | undefined, keyFile: string): Loadout[] | null {
    if (!value) return null;
    if (value.trim() === "auto") {
        const seat = /agent-(\d+)\.key$/.exec(keyFile)?.[1];
        return seatLoadouts(seat ? Number(seat) : 0);
    }
    const squad = parseSquad(value);
    for (const unit of squad) {
        if (!RIFLE_NAMES[unit.rifle - 1] || !ARMOR_NAMES[unit.armor - 1]) {
            throw new Error(`GHOSTS_LOADOUTS: rifle and armor tiers are 1 to 3.`);
        }
        if (unit.utility !== null && !UTILITY_NAMES[unit.utility]) {
            throw new Error(`GHOSTS_LOADOUTS: unknown utility ${unit.utility}.`);
        }
    }
    return squad;
}

/** The rifle tier a weapon name stands for; 0 for none or an unknown one. */
export const rifleTier = (name: string | null) => RIFLE_NAMES.indexOf(name as never) + 1;

function matches<R>(kit: HomeKit<R>, loadout: Loadout): boolean {
    const utility = loadout.utility === null ? null : UTILITY_ITEM_NAMES[loadout.utility];
    return (
        kit.weapon === RIFLE_NAMES[loadout.rifle - 1] &&
        kit.armor === ARMOR_NAMES[loadout.armor - 1] &&
        (utility === null
            ? kit.utilities.length === 0
            : kit.utilities.length === 1 && kit.utilities[0].name === utility)
    );
}

/**
 * Which recruit wears which loadout, and what each must change. A recruit that already wears
 * one keeps it; the others take the rest in order (by object id, so a plan is stable), a
 * loadout past the squad's size is left out and a recruit past the loadouts is left as it is.
 * Empty when everyone is dressed.
 */
export function outfitPlan<R>(kits: HomeKit<R>[], loadouts: Loadout[]): Outfit<R>[] {
    const sorted = [...kits].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const open = loadouts.map((_, i) => i);
    const assigned = new Map<HomeKit<R>, Loadout>();
    for (const kit of sorted) {
        const at = open.findIndex((i) => matches(kit, loadouts[i]));
        if (at >= 0) assigned.set(kit, loadouts[open.splice(at, 1)[0]]);
    }
    for (const kit of sorted) {
        if (!assigned.has(kit) && open.length) assigned.set(kit, loadouts[open.shift()!]);
    }
    const plan: Outfit<R>[] = [];
    for (const [kit, loadout] of assigned) {
        const outfit: Outfit<R> = { recruit: kit.ref };
        if (kit.weapon !== RIFLE_NAMES[loadout.rifle - 1]) outfit.rifle = loadout.rifle;
        if (kit.armor !== ARMOR_NAMES[loadout.armor - 1]) outfit.armor = loadout.armor;
        const want = loadout.utility === null ? null : UTILITY_ITEM_NAMES[loadout.utility];
        const fits =
            want === null
                ? kit.utilities.length === 0
                : kit.utilities.length === 1 && kit.utilities[0].name === want;
        if (!fits && loadout.utility !== null) {
            outfit.utility = {
                kind: loadout.utility,
                replace: kit.utilities.map((u) => u.id),
            };
        }
        if (outfit.rifle || outfit.armor || outfit.utility) plan.push(outfit);
    }
    return plan;
}
