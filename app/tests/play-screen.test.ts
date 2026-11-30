// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
    DEFAULT_PLAY_TAB,
    DEMO_SCENARIOS,
    PLAY_TABS,
    playRoute,
    playTabOf,
    stepPlayTab,
} from "../src/features/play/model.ts";
import { parentOf } from "../src/routes.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Play's sections in order: training, ranked, friendly, spectate", () => {
    assert.deepEqual(
        PLAY_TABS.map((t) => [t.id, t.label, t.route]),
        [
            ["training", "Training", "/play/training"],
            ["ranked", "Ranked", "/play/ranked"],
            ["friendly", "Friendly", "/play/friendly"],
            ["spectate", "Spectate", "/play/spectate"],
        ],
    );
    assert.equal(DEFAULT_PLAY_TAB, "training");
});

test("the tab keys step through the sections and wrap at either end, as in Settings", () => {
    assert.equal(stepPlayTab("training", 1), "ranked");
    assert.equal(stepPlayTab("ranked", 1), "friendly");
    assert.equal(stepPlayTab("spectate", 1), "training");
    assert.equal(stepPlayTab("training", -1), "spectate");
    assert.equal(stepPlayTab("friendly", -1), "ranked");
});

test("a path is the section it opens, and nothing else is one", () => {
    for (const tab of PLAY_TABS) {
        assert.equal(playTabOf(tab.route), tab.id);
        assert.equal(playTabOf(`${tab.route}/`), tab.id);
        assert.equal(playRoute(tab.id), tab.route);
    }
    for (const p of ["/play", "/play/contract", "/play/factions", "/watch", "/watch/0x1"])
        assert.equal(playTabOf(p), null, p);
});

test("the sections are siblings: Back from any of them goes to the menu", () => {
    for (const tab of PLAY_TABS) assert.equal(parentOf(tab.route), "/", tab.id);
    // A training operation goes back to the training list, a watched match to Spectate.
    for (const p of ["/demo", "/demo-2", "/demo-basics", "/demo-night-shift"])
        assert.equal(parentOf(p), "/play/training");
    assert.equal(parentOf("/watch/0x1"), "/play/spectate");
});

test("the training operations deploy to their routes", () => {
    assert.deepEqual(
        DEMO_SCENARIOS.map((d) => [d.name, d.route]),
        [
            ["Basics", "/demo-basics"],
            ["Black Rain", "/demo"],
            ["Night Shift", "/demo-night-shift"],
            ["Paper Trail", "/demo-2"],
        ],
    );
});

test("every section's screen wears the Play tabs the way Settings wears its categories", () => {
    for (const [file, id] of [
        ["../src/features/play/demo/index.tsx", "training"],
        ["../src/features/play/ranked/RankedView.tsx", "ranked"],
        ["../src/features/play/friendly/FriendlyView.tsx", "friendly"],
        ["../src/features/watch/WatchList.tsx", "spectate"],
    ]) {
        const src = read(file);
        assert.match(src, new RegExp(`usePlayNav\\("${id}"\\)`), file);
        // The header's tabs (top middle) on the tab keys; no sibling switch, no section keys.
        assert.match(src, /tabs[=:]\s*\{?(top \? )?nav\.tabs/, file);
        assert.match(src, /onTab=\{(top \? )?nav\.onTab/, file);
        assert.doesNotMatch(src, /siblings|onSection/, file);
    }
    const nav = read("../src/features/play/nav.tsx");
    assert.match(nav, /<Tabs\b/);
    assert.match(nav, /replace: true/);
});

test("Training flips its board on the screen's Reset, clear of the tab keys", () => {
    const src = read("../src/features/play/demo/index.tsx");
    assert.match(src, /<FocusRoot back=\{back\} onTab=\{nav\.onTab\} reset=\{flip\}>/);
    assert.match(src, /action: "reset"/);
    const board = read("../src/features/missions/OpsBoard.tsx");
    assert.doesNotMatch(board, /<Tabs\b/);
    assert.match(board, /<Glyph action="reset"/);
});

test("the old Play routes land on a section; contract and faction wars are gone", () => {
    const app = read("../src/App.tsx");
    assert.match(app, /path="\/play"\s+element=\{<Navigate to=\{playRoute\(DEFAULT_PLAY_TAB\)\}/);
    assert.match(
        app,
        /path="\/play\/\*"\s+element=\{<Navigate to=\{playRoute\(DEFAULT_PLAY_TAB\)\}/,
    );
    assert.match(app, /path="\/watch"\s+element=\{<Navigate to=\{playRoute\("spectate"\)\}/);
    assert.doesNotMatch(app, /path="\/play\/contract"/);
    assert.doesNotMatch(app, /PlayScreen|screens\/FindMatch/);
    const nav = read("../src/features/play/nav.tsx");
    assert.doesNotMatch(nav, /contract|faction/i);
});
