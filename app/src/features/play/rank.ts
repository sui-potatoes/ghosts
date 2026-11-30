// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * The player's rank as the interface shows it: the tier the contract puts them
 * in (`rules::tier_of`, the placement floor included), how far they are toward
 * the next one, and what a ranked game did to it. The ranked tiers, their
 * lowest ratings and budgets are the contract's `Rules` (`economy/index.ts`,
 * live once read); this only names and measures them, so no rating number has
 * to be shown. Pure; tested in `tests/play-rating.test.ts`.
 */

import { TIERS, standingRating, tierOf, type Tier } from "./economy/index.ts";

/** A band of the rules: its lowest rating, inclusive. */
export type Band = { min: number };

/**
 * How far `rating` is through band `index` toward the next one, 0 to 1; null in
 * the top band, which has no next. The first band runs from 0 (anything below
 * the second band is in it), so it is measured over the width of the band above
 * it instead: a player far below the second band reads 0, never a share of a
 * span nobody plays in.
 */
export function bandProgress(bands: readonly Band[], index: number, rating: number): number | null {
    const next = bands[index + 1];
    if (!next) return null;
    let floor = bands[index].min;
    if (index === 0) {
        const span = bands[2] ? bands[2].min - next.min : next.min - floor;
        floor = Math.max(floor, next.min - span);
    }
    if (next.min <= floor) return 1;
    return Math.max(0, Math.min(1, (rating - floor) / (next.min - floor)));
}

export type Rank = {
    tier: Tier;
    /** The tier's index in the rules, 0 for the lowest. */
    index: number;
    /** The highest tier. */
    top: boolean;
    next: Tier | null;
    /** 0 to 1 through the tier toward `next`; null at the top. */
    progress: number | null;
};

/** The rank of a player with `rating` after `games` ranked games (`Infinity`: placed). */
export function rankOf(rating: number, games: number): Rank {
    const standing = standingRating(rating, games);
    const tier = tierOf(standing);
    const index = Math.max(0, TIERS.indexOf(tier));
    return {
        tier,
        index,
        top: index === TIERS.length - 1,
        next: TIERS[index + 1] ?? null,
        progress: bandProgress(TIERS, index, standing),
    };
}

/** The tier's name for a rating; `games` omitted, the rating alone decides. */
export const tierNameOf = (rating: number, games = Infinity): string =>
    rankOf(rating, games).tier.name;

/** `40% to Operative`, or `Top rank`. */
export function progressText(rank: {
    next: { name: string } | null;
    progress: number | null;
}): string {
    if (!rank.next || rank.progress === null) return "Top rank";
    return `${Math.floor(rank.progress * 100)}% to ${rank.next.name}`;
}

export type RankShiftKind = "promoted" | "demoted" | "up" | "down" | "held";

/** What a ranked game did to the rank. */
export type RankShift = { kind: RankShiftKind; from: Rank; to: Rank };

/**
 * A ranked game's effect: a new tier up or down, or within the tier closer to
 * the next one or further from it, each end read with its own games played (the
 * placement floor holds while they are few).
 */
export function rankShift(
    before: { rating: number; games: number },
    after: { rating: number; games: number },
): RankShift {
    const from = rankOf(before.rating, before.games);
    const to = rankOf(after.rating, after.games);
    const a = standingRating(before.rating, before.games);
    const b = standingRating(after.rating, after.games);
    const kind: RankShiftKind =
        to.index > from.index
            ? "promoted"
            : to.index < from.index
              ? "demoted"
              : b > a
                ? "up"
                : b < a
                  ? "down"
                  : "held";
    return { kind, from, to };
}

/** `Promoted to Operative`, `Closer to Operative`, `Holding Elite`. */
export function shiftText(shift: RankShift): string {
    const { kind, to } = shift;
    if (kind === "promoted") return `Promoted to ${to.tier.name}`;
    if (kind === "demoted") return `Demoted to ${to.tier.name}`;
    if (kind === "up") return to.next ? `Closer to ${to.next.name}` : `Holding ${to.tier.name}`;
    if (kind === "down")
        return to.next ? `Further from ${to.next.name}` : `Slipping within ${to.tier.name}`;
    return `Holding ${to.tier.name}`;
}

/** The rank on an `Account` as it decodes: its rating and its ranked games. */
export function accountRank(account: {
    rating: { rating: string | number };
    score: { wins: string | number; losses: string | number; draws: string | number };
}): Rank {
    const { wins, losses, draws } = account.score;
    return rankOf(Number(account.rating.rating), Number(wins) + Number(losses) + Number(draws));
}
