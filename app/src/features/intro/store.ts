// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

import { createElement, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

import { ScreenHelp, type Command } from "../../ui";
import type { IntroId } from "./intros";
import {
    accept,
    anyAccepted,
    readAccepted,
    resetAccepted,
    screenIntro,
    shownIntro,
    type Accepted,
    type IntroStore,
} from "./model";

const device: IntroStore | null = (() => {
    try {
        return window.localStorage;
    } catch {
        return null;
    }
})();

// Read once; acceptance is held here too, so a device that will not store it
// still accepts for the session. `asked`: an intro the player opened again.
type State = { accepted: Accepted; asked: IntroId | null };
let state: State = { accepted: readAccepted(device), asked: null };
const listeners = new Set<() => void>();

function set(next: State) {
    state = next;
    for (const fn of listeners) fn();
}

export function acceptIntro(id: IntroId) {
    set({
        accepted: accept(device, state.accepted, id).accepted,
        asked: state.asked === id ? null : state.asked,
    });
}

/** Show `id` again (a screen's Help). It closes like a first visit's, or with Back. */
export function askIntro(id: IntroId) {
    if (state.asked !== id) set({ ...state, asked: id });
}

/** Close an intro opened again without changing what was accepted. */
export function closeIntro() {
    if (state.asked !== null) set({ ...state, asked: null });
}

/** Forget every accepted intro: each screen explains itself again, the welcome first. */
export function resetIntros() {
    set({ accepted: resetAccepted(device).accepted, asked: null });
}

function subscribe(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
}

const EMPTY: State = { accepted: {}, asked: null };

function useIntroState(): State {
    return useSyncExternalStore(
        subscribe,
        () => state,
        () => EMPTY,
    );
}

/** The intro due on this screen, or null. Other first-run prompts wait while it is not. */
export function useDueIntro(): IntroId | null {
    const { pathname } = useLocation();
    const current = useIntroState();
    return shownIntro(pathname, current.accepted, current.asked)?.id ?? null;
}

/** What the shell's intro host shows on this screen: the intro, and whether it was asked for again. */
export function useShownIntro(): { id: IntroId; again: boolean } | null {
    const { pathname } = useLocation();
    const current = useIntroState();
    // An intro asked for on another screen is dropped once the player is elsewhere.
    const stale = current.asked !== null && screenIntro(pathname) !== current.asked;
    useEffect(() => {
        if (stale) closeIntro();
    }, [stale]);
    return shownIntro(pathname, current.accepted, current.asked);
}

/** Whether any instruction has been seen: what Settings' reset would clear. */
export function useIntrosSeen(): boolean {
    return anyAccepted(useIntroState().accepted);
}

/** The Help command for the screen on the current route, or null where it has no intro. */
function useScreenHelp(): Command | null {
    const { pathname } = useLocation();
    const id = screenIntro(pathname);
    return useMemo(
        () => (id ? { action: "help", label: "Help", run: () => askIntro(id) } : null),
        [id],
    );
}

/**
 * Wraps the routes: every screen with an intro offers Help, which opens it
 * again (`FocusRoot` reads it from `ScreenHelp`).
 */
export function IntroHelp({ children }: { children: ReactNode }) {
    return createElement(ScreenHelp.Provider, { value: useScreenHelp() }, children);
}
