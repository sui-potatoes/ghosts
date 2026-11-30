// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * The Play header every mode screen shares: the breadcrumb's last step as the
 * Training · Ranked · Friendly · Spectate switch (`ScreenFrame`'s `siblings`,
 * as Headquarters does Squad · Armory) and the triggers stepping through it
 * (`FocusRoot`'s `onSection`). A switch replaces the history entry, so Back
 * still leaves for the menu.
 */

import type { ComponentProps } from "react";
import { useNavigate } from "react-router-dom";

import { ScreenFrame, useGlyphSet } from "../../ui";
import { PLAY_TABS, playRoute, playTab, stepPlayTab, type PlayTabId } from "./model";

export type PlayNav = {
    /** The breadcrumb: `["Play", <section>]`. */
    location: string[];
    siblings: NonNullable<ComponentProps<typeof ScreenFrame>["siblings"]>;
    onSection: (step: 1 | -1) => void;
};

const SECTIONS = PLAY_TABS.map(({ id, label }) => ({ id, label }));

export function usePlayNav(tab: PlayTabId): PlayNav {
    const navigate = useNavigate();
    const glyphs = useGlyphSet();
    const go = (id: PlayTabId) => {
        if (id !== tab) navigate(playRoute(id), { replace: true });
    };
    return {
        location: ["Play", playTab(tab).label],
        siblings: {
            sections: SECTIONS,
            active: tab,
            onSelect: (id) => go(id as PlayTabId),
            glyphs,
        },
        onSection: (step) => go(stepPlayTab(tab, step)),
    };
}
