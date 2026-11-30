// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict";
import { test } from "node:test";

import { loadoutsFromEnv, outfitPlan, seatLoadouts, type HomeKit } from "../src/loadouts.ts";

const hire = (id: string): HomeKit<string> => ({
    ref: id,
    id,
    weapon: "Standard Rifle",
    armor: null,
    utilities: [{ id: `${id}-frag`, name: "Frag Grenade" }],
});

test("every seat fields armor, a sharpshooter and a plasma rifle", () => {
    for (let seat = 1; seat <= 8; seat++) {
        const squad = seatLoadouts(seat);
        assert.equal(squad.length, 4);
        assert.ok(squad.every((u) => u.armor >= 1));
        assert.ok(squad.some((u) => u.rifle === 2));
        assert.ok(squad.some((u) => u.rifle === 3));
    }
    assert.notDeepEqual(seatLoadouts(1), seatLoadouts(2));
});

test("a fresh hire is dressed slot by slot; a grenade is swapped, a matching one kept", () => {
    const plan = outfitPlan(["0x1", "0x2", "0x3", "0x4"].map(hire), seatLoadouts(1));
    assert.equal(plan.length, 4);
    const heavy = plan.find((o) => o.rifle === 3)!;
    assert.equal(heavy.armor, 3);
    assert.deepEqual(heavy.utility, { kind: 1, replace: ["0x1-frag"] });
    // the assault keeps its rifle and its frag grenade
    const assault = plan.find((o) => o.armor === 2 && o.rifle === undefined)!;
    assert.equal(assault.utility, undefined);
});

test("a dressed squad needs nothing; a replaced recruit takes the loadout left over", () => {
    const loadouts = seatLoadouts(2);
    const names = ["Standard Rifle", "Sharpshooter Rifle", "Plasma Rifle"];
    const armors = ["Light Armor", "Medium Armor", "Heavy Armor"];
    const utils = ["Frag Grenade", "Flashbang", "Smoke Grenade"];
    const dressed = loadouts.map((l, i) => ({
        ref: `0x${i + 1}`,
        id: `0x${i + 1}`,
        weapon: names[l.rifle - 1],
        armor: armors[l.armor - 1],
        utilities: [{ id: `u${i}`, name: utils[l.utility!] }],
    }));
    assert.deepEqual(outfitPlan(dressed, loadouts), []);
    // the sniper fell; a hire with an id that sorts first takes its place
    const squad = [hire("0x0"), ...dressed.filter((_, i) => i !== 1)];
    const plan = outfitPlan(squad, loadouts);
    assert.equal(plan.length, 1);
    assert.equal(plan[0].recruit, "0x0");
    assert.equal(plan[0].rifle, 2);
});

test("GHOSTS_LOADOUTS reads auto by the key's seat, or a squad", () => {
    assert.equal(loadoutsFromEnv(undefined, "/x/agent-3.key"), null);
    assert.deepEqual(loadoutsFromEnv("auto", "/x/agent-3.key"), seatLoadouts(3));
    assert.deepEqual(loadoutsFromEnv("sniper 3/3/flashbang", "k"), [
        { rifle: 2, armor: 1, utility: null },
        { rifle: 3, armor: 3, utility: 1 },
    ]);
    assert.throws(() => loadoutsFromEnv("4/1/frag", "k"));
});
