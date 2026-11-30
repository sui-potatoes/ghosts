// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * The Play header every mode screen shares, built the way Settings builds its
 * categories: Training · Ranked · Friendly · Spectate as the header's `Tabs`
 * (top middle, `ScreenFrame`'s `tabs`), stepped by the tab keys and the
 * bumpers (`FocusRoot`'s `onTab`) and wrapping at either end. A switch
 * replaces the history entry, so Back still leaves for the menu.
 */

import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";

import { uiTick } from "../../audio";
import { Tabs, useGlyphSet } from "../../ui";
import { PLAY_TABS, playRoute, stepPlayTab, type PlayTabId } from "./model";

export type PlayNav = {
    /** The breadcrumb: `["Menu", "Play"]`; the section is the active tab. */
    location: string[];
    /** The sections as the header's tab strip. */
    tabs: ReactNode;
    /** The tab keys and bumpers: the next section over, wrapping. */
    onTab: (step: 1 | -1) => void;
};

const SECTIONS = PLAY_TABS.map(({ id, label }) => ({ id, label }));

export const PLAY_LOCATION = ["Menu", "Play"];

export function usePlayNav(tab: PlayTabId): PlayNav {
    const navigate = useNavigate();
    const glyphs = useGlyphSet();
    const select = (id: PlayTabId) => {
        if (id === tab) return;
        uiTick(null);
        navigate(playRoute(id), { replace: true });
    };
    return {
        location: PLAY_LOCATION,
        tabs: (
            <Tabs
                tabs={SECTIONS}
                active={tab}
                onSelect={(id) => select(id as PlayTabId)}
                glyphs={glyphs}
            />
        ),
        onTab: (step) => select(stepPlayTab(tab, step)),
    };
}
