// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict";
import { test } from "node:test";

import { INTROS, INTRO_ORDER, type IntroId } from "../src/features/intro/intros.ts";
import {
    accept,
    anyAccepted,
    dueIntro,
    INTRO_KEY,
    introRoute,
    readAccepted,
    resetAccepted,
    screenIntro,
    shownIntro,
    type Accepted,
    type IntroStore,
} from "../src/features/intro/model.ts";

function memory(): IntroStore & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return {
        data,
        getItem: (k) => data.get(k) ?? null,
        setItem: (k, v) => void data.set(k, v),
    };
}

const throwing: IntroStore = {
    getItem() {
        throw new Error("blocked");
    },
    setItem() {
        throw new Error("blocked");
    },
};

const welcomed = { welcome: INTROS.welcome.version };
const all = (): Accepted => Object.fromEntries(INTRO_ORDER.map((id) => [id, INTROS[id].version]));

/** Each screen intro and the route it belongs to. */
const SCREENS: [IntroId, string][] = [
    ["training", "/play/training"],
    ["ranked", "/play/ranked"],
    ["friendly", "/play/friendly"],
    ["spectate", "/play/spectate"],
    ["headquarters", "/headquarters"],
    ["armory", "/headquarters/armory"],
    ["leaderboard", "/leaderboard"],
];

test("every intro is in the order once, the welcome first", () => {
    assert.equal(INTRO_ORDER[0], "welcome");
    assert.deepEqual([...INTRO_ORDER].sort(), Object.keys(INTROS).sort());
    assert.equal(new Set(INTRO_ORDER).size, INTRO_ORDER.length);
    for (const id of INTRO_ORDER) assert.equal(INTROS[id].id, id);
});

test("the welcome is due on every menu screen until accepted", () => {
    for (const path of [
        "/",
        "/play",
        "/play/ranked",
        "/play/training",
        "/play/friendly",
        "/play/spectate",
        "/settings",
        "/headquarters",
        "/headquarters/armory",
        "/leaderboard",
        "/watch",
        "/watch/",
    ])
        assert.equal(dueIntro(path, {}), "welcome", path);
});

test("nothing over a match, the viewer, training scenes, the editor or QA routes", () => {
    for (const path of [
        "/match",
        "/watch/0xabc",
        "/demo",
        "/demo-2",
        "/demo-basics",
        "/demo-night-shift",
        "/editor",
        "/sounds",
        "/ui-sample",
        "/qa/name",
        "/qa/ranked",
    ])
        assert.equal(dueIntro(path, {}), null, path);
    // A screen intro never shows there either.
    assert.equal(dueIntro("/match", welcomed), null);
    assert.equal(dueIntro("/watch/0xabc", welcomed), null);
});

test("each screen has its own intro, after the welcome", () => {
    for (const [id, path] of SCREENS) {
        assert.equal(dueIntro(path, {}), "welcome", path);
        assert.equal(dueIntro(path, welcomed), id, path);
        assert.equal(dueIntro(`${path}/`, welcomed), id, `${path}/`);
        assert.equal(introRoute(id, path), true, path);
        for (const [other, otherPath] of SCREENS)
            if (other !== id) assert.equal(introRoute(id, otherPath), false, `${id} ${otherPath}`);
    }
});

test("switching Play sections asks the new section's intro, one at a time", () => {
    let a: Accepted = { ...welcomed };
    assert.equal(dueIntro("/play/training", a), "training");
    a = accept(null, a, "training").accepted;
    assert.equal(dueIntro("/play/training", a), null);
    assert.equal(dueIntro("/play/ranked", a), "ranked");
    a = accept(null, a, "ranked").accepted;
    assert.equal(dueIntro("/play/friendly", a), "friendly");
    assert.equal(dueIntro("/play/spectate", a), "spectate");
    assert.equal(dueIntro("/play/ranked", a), null);
});

test("Settings, the title, classic screens and the Play redirect have no screen intro", () => {
    for (const path of [
        "/",
        "/settings",
        "/settings-classic",
        "/menu-classic",
        "/play",
        "/watch",
        "/headquarters-classic",
        "/headquarters/armory-classic",
    ])
        assert.equal(dueIntro(path, welcomed), null, path);
});

test("Help opens the screen's own intro, the welcome on the title, nothing elsewhere", () => {
    for (const [id, path] of SCREENS) assert.equal(screenIntro(path), id, path);
    assert.equal(screenIntro("/"), "welcome");
    for (const path of ["/settings", "/play", "/match", "/editor", "/watch/0xabc", "/menu-classic"])
        assert.equal(screenIntro(path), null, path);
});

test("an intro asked for again shows on its screen only, even when accepted", () => {
    const a = all();
    assert.equal(shownIntro("/play/ranked", a, null), null);
    assert.deepEqual(shownIntro("/play/ranked", a, "ranked"), { id: "ranked", again: true });
    assert.deepEqual(shownIntro("/", a, "welcome"), { id: "welcome", again: true });
    // Asked on one screen, the player is on another: not shown there.
    assert.equal(shownIntro("/play/friendly", a, "ranked"), null);
    assert.equal(shownIntro("/settings", a, "welcome"), null);
    // Nothing asked: the due one, as a first visit.
    assert.deepEqual(shownIntro("/play/friendly", welcomed, null), {
        id: "friendly",
        again: false,
    });
});

test("each intro is accepted on its own", () => {
    const store = memory();
    let a = accept(store, {}, "welcome").accepted;
    assert.equal(dueIntro("/headquarters", a), "headquarters");
    a = accept(store, a, "headquarters").accepted;
    assert.equal(dueIntro("/headquarters", a), null);
    assert.equal(dueIntro("/headquarters/armory", a), "armory");
    a = accept(store, a, "armory").accepted;
    assert.equal(dueIntro("/headquarters/armory", a), null);
    assert.deepEqual(readAccepted(store), a);
});

test("bumping a version shows that intro again, and only that one", () => {
    const a = all();
    assert.equal(dueIntro("/play/ranked", a), null);
    assert.equal(dueIntro("/play/ranked", { ...a, ranked: INTROS.ranked.version - 1 }), "ranked");
    assert.equal(
        dueIntro("/play/ranked", { ...a, welcome: INTROS.welcome.version - 1 }),
        "welcome",
    );
    assert.equal(dueIntro("/headquarters", { ...a, ranked: -1 }), null);
});

test("a device from before: welcome kept, the old Play intro counts for nothing, Squad asked again", () => {
    const store = memory();
    store.data.set(INTRO_KEY, JSON.stringify({ welcome: 1, play: 1, headquarters: 1 }));
    const a = readAccepted(store);
    // Welcome stays accepted: nobody is walked through it twice.
    assert.equal(dueIntro("/", a), null);
    // The retired Play intro stands in for none of the four sections.
    for (const path of ["/play/training", "/play/ranked", "/play/friendly", "/play/spectate"])
        assert.notEqual(dueIntro(path, a), null, path);
    assert.equal("play" in a, false);
    // Squad was reworded (version 2): asked again; the Armory has its own now.
    assert.equal(INTROS.headquarters.version, 2);
    assert.equal(dueIntro("/headquarters", a), "headquarters");
    assert.equal(dueIntro("/headquarters/armory", a), "armory");
    // The next acceptance drops the retired key from the stored map.
    accept(store, a, "training");
    assert.equal("play" in JSON.parse(store.data.get(INTRO_KEY)!), false);
});

test("acceptance is one stored map", () => {
    const store = memory();
    assert.equal(accept(store, {}, "ranked").saved, true);
    assert.deepEqual(JSON.parse(store.data.get(INTRO_KEY)!), { ranked: INTROS.ranked.version });
});

test("the old welcome key still counts until the map is written, and is carried into it", () => {
    const store = memory();
    store.data.set("ghosts:welcome", "1");
    assert.equal(readAccepted(store).welcome, 1);
    assert.equal(dueIntro("/", readAccepted(store)), null);
    accept(store, readAccepted(store), "ranked");
    assert.equal(readAccepted(store).welcome, 1);
});

test("reset clears every intro, the old welcome key included", () => {
    const store = memory();
    store.data.set("ghosts:welcome", "1");
    let a = accept(store, readAccepted(store), "ranked").accepted;
    a = accept(store, a, "headquarters").accepted;
    assert.equal(anyAccepted(a), true);
    const r = resetAccepted(store);
    assert.equal(r.saved, true);
    assert.deepEqual(r.accepted, {});
    assert.deepEqual(readAccepted(store), {});
    assert.equal(anyAccepted(readAccepted(store)), false);
    // The welcome comes first again, then each screen.
    assert.equal(dueIntro("/play/ranked", readAccepted(store)), "welcome");
    assert.equal(dueIntro("/play/ranked", welcomed), "ranked");
});

test("only current versions count as seen", () => {
    assert.equal(anyAccepted({}), false);
    assert.equal(anyAccepted({ headquarters: 1 }), false);
    assert.equal(anyAccepted({ welcome: 1 }), true);
});

test("junk in storage counts as not accepted", () => {
    const store = memory();
    for (const junk of [
        "",
        "yes",
        "[1]",
        "null",
        '{"ranked":"1"}',
        '{"ranked":-1}',
        '{"ranked":1.5}',
    ]) {
        store.data.set(INTRO_KEY, junk);
        assert.deepEqual(readAccepted(store), {}, junk);
    }
});

test("unavailable storage never throws and still accepts for the session", () => {
    assert.deepEqual(readAccepted(null), {});
    assert.deepEqual(readAccepted(throwing), {});
    for (const store of [null, throwing]) {
        const r = accept(store, {}, "welcome");
        assert.equal(r.saved, false);
        assert.equal(dueIntro("/", r.accepted), null);
        assert.equal(resetAccepted(store).saved, false);
    }
});

test("the texts: title, one lead, three to five short points, no full stops or exclamations", () => {
    for (const intro of Object.values(INTROS)) {
        assert.ok(intro.title && intro.lead, intro.id);
        assert.ok(!intro.lead.endsWith("."), intro.id);
        const all = [intro.title, intro.lead, ...intro.list.flat()];
        for (const text of all) {
            assert.ok(!text.includes("!"), `${intro.id}: ${text}`);
            assert.ok(
                !/contract|faction|preview|mock|coming soon|demo|this device/i.test(text),
                text,
            );
        }
        for (const [label, line] of intro.list) {
            assert.ok(!label.endsWith(".") && !line.endsWith("."), `${intro.id} ${label}`);
            assert.ok(label.length <= 12, `${intro.id} label ${label}`);
            assert.ok(line.length <= 90, `${intro.id} line ${line}`);
        }
        if (intro.id !== "welcome")
            assert.ok(intro.list.length >= 3 && intro.list.length <= 5, intro.id);
    }
});

test("the welcome is Enter, screens Continue", () => {
    assert.equal(INTROS.welcome.command, "Enter");
    for (const id of INTRO_ORDER)
        if (id !== "welcome") assert.equal(INTROS[id].command, "Continue", id);
});
