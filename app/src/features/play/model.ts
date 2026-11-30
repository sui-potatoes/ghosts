// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * Play's pure rules, tested in `tests/play-screen.test.ts`: the four modes as
 * sibling sections of one screen (Training · Ranked · Friendly · Spectate),
 * each its own route, the way Headquarters splits Squad and Armory. The
 * header's switch and the triggers (LT / RT, PageUp / PageDown) step through
 * them; `/play` opens the first. Also the training operations the Training
 * section lists.
 */

export type PlayTabId = "training" | "ranked" | "friendly" | "spectate";

export type PlayTab = { id: PlayTabId; label: string; route: string };

/** The sections, left to right. */
export const PLAY_TABS: readonly PlayTab[] = [
    { id: "training", label: "Training", route: "/play/training" },
    { id: "ranked", label: "Ranked", route: "/play/ranked" },
    { id: "friendly", label: "Friendly", route: "/play/friendly" },
    { id: "spectate", label: "Spectate", route: "/play/spectate" },
];

/** What `/play` and the retired mode routes open. */
export const DEFAULT_PLAY_TAB: PlayTabId = "training";

export const playTab = (id: PlayTabId): PlayTab => PLAY_TABS.find((t) => t.id === id)!;

export const playRoute = (id: PlayTabId): string => playTab(id).route;

/** The section a path is, or null when it is none of them. */
export function playTabOf(pathname: string): PlayTabId | null {
    const path = pathname.replace(/\/+$/, "");
    return PLAY_TABS.find((t) => t.route === path)?.id ?? null;
}

/** The next section over, wrapping at either end. */
export function stepPlayTab(id: PlayTabId, step: 1 | -1): PlayTabId {
    const i = PLAY_TABS.findIndex((t) => t.id === id);
    return PLAY_TABS[(i + step + PLAY_TABS.length) % PLAY_TABS.length].id;
}

/** A single-player operation the Training section lists, with the route it deploys to. */
export type DemoScenario = { id: string; name: string; place: string; route: string };

/** The training operations. */
export const DEMO_SCENARIOS: DemoScenario[] = [
    { id: "basics", name: "Basics", place: "Kōra / Training yard", route: "/demo-basics" },
    { id: "black-rain", name: "Black Rain", place: "Tokyo / Shinjuku", route: "/demo" },
    {
        id: "night-shift",
        name: "Night Shift",
        place: "Tokyo / Nakano",
        route: "/demo-night-shift",
    },
    { id: "paper-trail", name: "Paper Trail", place: "Kōra HQ / Floor 07", route: "/demo-2" },
];
