// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { test } from "node:test";

import * as T from "three";

import { stagePose, UNARMED_STILL_TIME, SMOKING_DURATION } from "@ghosts/squad/motion/smoking";
import { fromPreset, normalize, presets } from "@ghosts/squad/appearance/editor-state";
import { schema } from "@ghosts/squad/appearance/schema";
import { DEFAULT_ARMOR_COLORS } from "@ghosts/squad/armor-colors";

import {
    pruneDrafts,
    sameDraft,
    settleSaved,
    unsavedIds,
    withoutDraft,
    type Draft,
} from "../src/features/headquarters/squad/drafts.ts";
import {
    dismissalNote,
    hireOffer,
    issuePlan,
    requisitionHint,
    slotOrder,
    SUPPLY_PREFIX,
    SUPPLY_TAB,
    supplyIdOf,
} from "../src/features/headquarters/squad/rules.ts";
import { rankIcon, rankProgress } from "../src/features/headquarters/squad/ranks.ts";
import { unarmedMode } from "../src/features/headquarters/squad/unarmed-mode.ts";

const look = (i = 0, voice = 0): Draft => ({
    appearance: normalize(fromPreset(presets[i]), schema),
    armorColors: { ...DEFAULT_ARMOR_COLORS },
    voice,
});

test("a draft equal to its baseline is not unsaved", () => {
    const base = look();
    assert.deepEqual(
        unsavedIds({ a: look() }, () => base),
        [],
    );
});

test("a voice change alone makes a draft unsaved", () => {
    const base = look(0, 0);
    assert.deepEqual(
        unsavedIds({ a: look(0, 2) }, () => base),
        ["a"],
    );
});

test("a nudge below one quantization step is not a change", () => {
    const base = look();
    const nudged = look();
    nudged.appearance = { ...nudged.appearance, warmth: nudged.appearance.warmth + 1e-6 };
    assert.ok(sameDraft(base, nudged));
});

test("a real look change is unsaved; a recruit with no baseline is ignored", () => {
    const base = look(0);
    const changed = look(0);
    changed.appearance = {
        ...changed.appearance,
        hair: changed.appearance.hair === "bald" ? "buzz" : "bald",
    };
    assert.deepEqual(
        unsavedIds({ a: changed, gone: changed }, (id) => (id === "a" ? base : null)),
        ["a"],
    );
});

test("pruning drops drafts the chain matches and recruits no longer on file", () => {
    const base = look(0, 0);
    const kept = look(0, 3);
    const drafts = { same: look(0, 0), gone: kept, kept };
    const pruned = pruneDrafts(drafts, (id) => (id === "gone" ? null : base));
    assert.deepEqual(Object.keys(pruned), ["kept"]);
    // Nothing to drop: the same object comes back, so state does not churn.
    assert.equal(
        pruneDrafts(pruned, () => base),
        pruned,
    );
});

test("a landed save clears its draft unless the player edited on meanwhile", () => {
    const sent = look(0, 1);
    assert.deepEqual(settleSaved({ a: look(0, 1) }, "a", sent), {});
    const later = { a: look(0, 2) };
    assert.equal(settleSaved(later, "a", sent), later);
    assert.deepEqual(withoutDraft({ a: sent, b: sent }, "a"), { b: sent });
});

test("issuing into an empty slot issues; a filled one swaps", () => {
    assert.deepEqual(issuePlan("primary", [], 1), { verb: "Equip" });
    assert.deepEqual(issuePlan("armor", [{ id: "x" }], 1), { verb: "Swap" });
    assert.deepEqual(issuePlan("utility", [], 1), { verb: "Equip" });
    assert.deepEqual(issuePlan("utility", [{ id: "frag" }], 1), {
        verb: "Swap",
        replace: "frag",
    });
    assert.deepEqual(issuePlan("utility", [{ id: "frag" }], 2), { verb: "Equip" });
});

test("the loadout picker requisitions onto the recruit only what the slot takes", () => {
    assert.deepEqual(SUPPLY_TAB, { primary: "weapons", armor: "armor", utility: "utilities" });
    assert.deepEqual(slotOrder("primary", { kind: "rifle", tier: 2 }), { kind: "rifle", tier: 2 });
    assert.deepEqual(slotOrder("armor", { kind: "armor", tier: 3 }), { kind: "armor", tier: 3 });
    assert.deepEqual(slotOrder("utility", { utility: 1 }), { utility: 1 });
    // A mod is fitted on a weapon, never on a recruit; nor does a slot take another's gear.
    assert.equal(slotOrder("primary", { kind: "scope", tier: 1 }), null);
    assert.equal(slotOrder("primary", { kind: "armor", tier: 1 }), null);
    assert.equal(slotOrder("armor", { utility: 0 }), null);
    assert.equal(slotOrder("utility", { kind: "rifle", tier: 1 }), null);
});

test("a supply line's picker id round-trips; stored objects are not supply lines", () => {
    assert.equal(supplyIdOf(`${SUPPLY_PREFIX}rifle-1`), "rifle-1");
    assert.equal(supplyIdOf("0xabc"), undefined);
    assert.equal(supplyIdOf("none"), undefined);
    assert.equal(supplyIdOf(undefined), undefined);
});

test("a requisition onto a filled slot says what goes back to storage", () => {
    assert.equal(
        requisitionHint(issuePlan("primary", [{ id: "w" }], 1), "Assault Rifle"),
        "Requisitioned free; Assault Rifle goes back to the armory",
    );
    assert.equal(
        requisitionHint(issuePlan("primary", [], 1), null),
        "Requisitioned free and equipped",
    );
    assert.equal(
        requisitionHint(issuePlan("utility", [{ id: "f" }], 2), "Frag Grenade"),
        "Requisitioned free and equipped",
    );
});

test("hiring: a free top-up below four, nothing to hire at four", () => {
    assert.deepEqual(hireOffer(0, 4), { kind: "free", open: 4 });
    assert.deepEqual(hireOffer(3, 4), { kind: "free", open: 1 });
    assert.deepEqual(hireOffer(4, 4), { kind: "full" });
});

test("the dismissal note follows the hiring rule", () => {
    assert.match(dismissalNote(4), /refills for free .* up to 4/);
});

test("rank insignia and progress", () => {
    assert.equal(rankIcon("Rookie"), "rank1");
    assert.equal(rankIcon("Corporal"), "rank2");
    assert.equal(rankIcon("Lieutenant"), "rank3");
    assert.deepEqual(rankProgress("Rookie", 2), { xp: 2, next: 3 });
    assert.equal(rankProgress("Colonel", 200).next, undefined);
});

// --- The unarmed pose: an easter egg on the stage -------------------------------

for (const sex of ["female", "male"]) {
    test(`${sex}: the stage holds the rifle with a weapon, smokes without one, holds again once armed`, () => {
        const clip = T.AnimationClip.parse(
            JSON.parse(
                gunzipSync(readFileSync(`public/squad/motions/${sex}-smoking.bin`)).toString(),
            ),
        );
        const armed = stagePose("rifle");
        assert.equal(armed.motion, null, "a weapon keeps the baked rifle hold");
        for (const mode of ["loop", "once", "still"] as const) {
            const bare = stagePose(null, mode);
            assert.equal(bare.motion, "standing_smoking");
            assert.equal(bare.motion, clip.name, "the motion exists for this sex");
        }
        assert.equal(stagePose(undefined).motion, "standing_smoking");
        assert.equal(stagePose("sniper").motion, null, "equipping returns to the hold");
    });
}

test("reduced motion and battery saving settle the unarmed pose on a still frame", () => {
    const flags = (reduceMotion: boolean, batterySaver: boolean) => ({
        reduceMotion,
        batterySaver,
    });
    assert.equal(unarmedMode(flags(false, false), false), "loop");
    assert.equal(unarmedMode(flags(false, true), false), "once");
    assert.equal(unarmedMode(flags(true, false), false), "still");
    assert.equal(unarmedMode(flags(false, false), true), "still", "the OS preference counts");
    const still = stagePose(null, "still");
    assert.ok(still.motion);
    assert.equal(still.time, UNARMED_STILL_TIME);
    assert.ok(still.time > 0 && still.time < SMOKING_DURATION);
    const loop = stagePose(null, "loop");
    assert.ok(loop.motion);
    assert.equal(loop.time, 0);
});
