// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * The bots a seat can run, by name, for `ghosts-bot --strategy` and `ghosts-fleet bots|run
 * --strategy`. `lanes` is the default: the Night Shift lane bot and its role squad on Night Shift
 * (every ranked game), the reference bot on any other level. `reference` forces the reference bot
 * and its auto squads everywhere; `posts` is the earlier Night Shift post strategy.
 */

import type { GhostsAgent } from "./agent.ts";
import { referencePolicy, type Policy } from "./bot.ts";
import { nightShiftLanesPolicy, useLanesSquad } from "./night-shift-lanes.ts";
import { nightShiftPolicy, useNightShiftSquad } from "./night-shift.ts";

export interface Strategy {
    policy: Policy;
    /** Fits the agent for the strategy: its ranked squads. */
    prepare: (agent: GhostsAgent) => GhostsAgent;
}

export const STRATEGIES: Readonly<Record<string, Strategy>> = {
    lanes: { policy: nightShiftLanesPolicy, prepare: useLanesSquad },
    "night-shift": { policy: nightShiftLanesPolicy, prepare: useLanesSquad },
    posts: { policy: nightShiftPolicy, prepare: useNightShiftSquad },
    reference: { policy: referencePolicy, prepare: (agent) => agent },
};

export const DEFAULT_STRATEGY = "lanes";

/** The strategy called `name`; throws, naming the choices, for an unknown one. */
export function strategyOf(name: string = DEFAULT_STRATEGY): Strategy {
    const strategy = STRATEGIES[name];
    if (!strategy) {
        throw new Error(`--strategy is one of ${Object.keys(STRATEGIES).join(", ")}, not ${name}.`);
    }
    return strategy;
}
