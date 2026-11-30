// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * The first-visit intros' pure rules, tested in `tests/intro.test.ts`: which
 * intro a route is due, in what order, which one a screen's Help opens, and
 * how acceptance is kept on the device and cleared. No React.
 */

import { menuRoute } from "../name-step/rules.ts";
import { INTROS, INTRO_ORDER, type IntroId } from "./intros.ts";

/** The device's record: a map of intro id to the version accepted. */
export const INTRO_KEY = "ghosts:intros";
/** The key the site welcome used alone, read only until the map exists, so nobody is asked twice. */
const LEGACY_WELCOME_KEY = "ghosts:welcome";

export type Accepted = Partial<Record<IntroId, number>>;

export interface IntroStore {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

/** Each screen's own route; the welcome belongs to every menu screen instead. */
const SCREENS: Record<Exclude<IntroId, "welcome">, string> = {
    training: "/play/training",
    ranked: "/play/ranked",
    friendly: "/play/friendly",
    spectate: "/play/spectate",
    headquarters: "/headquarters",
    armory: "/headquarters/armory",
    leaderboard: "/leaderboard",
};

const clean = (pathname: string) => pathname.replace(/\/+$/, "") || "/";

/** Whether `pathname` is the screen an intro belongs to. */
export function introRoute(id: IntroId, pathname: string): boolean {
    const path = clean(pathname);
    if (id === "welcome") return menuRoute(path);
    return path === SCREENS[id];
}

/**
 * The intro a screen's Help opens: the screen's own, or the welcome on the
 * title. Null where there is none (Settings, a match, the editor).
 */
export function screenIntro(pathname: string): IntroId | null {
    const path = clean(pathname);
    if (path === "/") return "welcome";
    return INTRO_ORDER.find((id) => id !== "welcome" && introRoute(id, path)) ?? null;
}

export function readAccepted(store: IntroStore | null): Accepted {
    const out: Accepted = {};
    try {
        const raw = store?.getItem(INTRO_KEY);
        if (raw === null || raw === undefined) {
            // Before the map: the welcome's own key. The first write carries it over.
            const legacy = store?.getItem(LEGACY_WELCOME_KEY);
            if (legacy && /^\d+$/.test(legacy)) out.welcome = Number(legacy);
            return out;
        }
        const map: unknown = raw ? JSON.parse(raw) : null;
        if (map && typeof map === "object") {
            for (const id of INTRO_ORDER) {
                const v = (map as Record<string, unknown>)[id];
                if (typeof v === "number" && Number.isInteger(v) && v >= 0) out[id] = v;
            }
        }
    } catch {
        // unreadable: nothing accepted
    }
    return out;
}

function write(store: IntroStore | null, next: Accepted): { accepted: Accepted; saved: boolean } {
    try {
        if (!store) return { accepted: next, saved: false };
        store.setItem(INTRO_KEY, JSON.stringify(next));
        return { accepted: next, saved: true };
    } catch {
        return { accepted: next, saved: false };
    }
}

/** `id` accepted at its current text's version. `saved` is false when the device would not keep it. */
export function accept(
    store: IntroStore | null,
    accepted: Accepted,
    id: IntroId,
): { accepted: Accepted; saved: boolean } {
    return write(store, { ...accepted, [id]: INTROS[id].version });
}

/** Every intro shows again, the welcome first: an empty map (the old welcome key no longer counts). */
export function resetAccepted(store: IntroStore | null): { accepted: Accepted; saved: boolean } {
    return write(store, {});
}

const done = (accepted: Accepted, id: IntroId) => (accepted[id] ?? -1) >= INTROS[id].version;

/** Whether any intro has been accepted at its current text: something for a reset to clear. */
export function anyAccepted(accepted: Accepted): boolean {
    return INTRO_ORDER.some((id) => done(accepted, id));
}

/**
 * The one intro to show on `pathname`, or null. The site welcome always comes
 * first (on any menu screen); a screen's own intro waits for it. Never two at
 * once. Not a menu screen (a match, the viewer, training scenes, the editor,
 * QA): nothing.
 */
export function dueIntro(pathname: string, accepted: Accepted): IntroId | null {
    for (const id of INTRO_ORDER) {
        // Welcome is first in the order: while it is due on a menu screen, nothing else is.
        if (introRoute(id, pathname) && !done(accepted, id)) return id;
    }
    return null;
}

/**
 * What the shell shows: an intro the player asked for again (Help) while they
 * are still on its screen, else the one due. Still one at a time.
 */
export function shownIntro(
    pathname: string,
    accepted: Accepted,
    asked: IntroId | null,
): { id: IntroId; again: boolean } | null {
    if (asked && screenIntro(pathname) === asked) return { id: asked, again: true };
    const due = dueIntro(pathname, accepted);
    return due ? { id: due, again: false } : null;
}
