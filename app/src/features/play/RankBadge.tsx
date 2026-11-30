// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * The rank as the interface draws it: an insignia of chevrons (one per tier
 * climbed, a bar over three for the top) and the tier's name, and a thin bar of
 * the way to the next tier. Numbers come from `rank.ts`.
 */

import "./rank.css";

import { progressText, type Rank } from "./rank";

/** What the badge needs: any tier with a name, where it stands, whether it is the top. */
type BadgeRank = { tier: { name: string }; index: number; top: boolean };
type ProgressRank = { next: { name: string } | null; progress: number | null };

/** Chevrons stacked from the bottom, then a bar for every tier past three. */
export function TierMark({ index, top }: { index: number; top?: boolean }) {
    const chevrons = Math.min(index + 1, 3);
    const bars = Math.max(0, index - 2);
    return (
        <svg
            className="rank-mark"
            data-top={top || undefined}
            viewBox="0 0 10 13"
            aria-hidden
            focusable="false"
        >
            {Array.from({ length: chevrons }, (_, i) => {
                const y = 10.5 - i * 3;
                return <path key={`c${i}`} d={`M1.2 ${y + 1.8} L5 ${y} L8.8 ${y + 1.8}`} />;
            })}
            {Array.from({ length: bars }, (_, i) => {
                const y = 10.5 - chevrons * 3 + 0.6 - i * 2;
                return <path key={`b${i}`} d={`M1.2 ${y} H8.8`} />;
            })}
        </svg>
    );
}

/** Insignia and name: `^^ Contractor`. */
export function RankBadge({ rank }: { rank: BadgeRank }) {
    return (
        <span className="rank-badge" data-top={rank.top || undefined}>
            <TierMark index={rank.index} top={rank.top} />
            <span className="rank-name">{rank.tier.name}</span>
        </span>
    );
}

/** The way through the tier to the next one; nothing at the top. */
export function RankProgress({ rank }: { rank: ProgressRank }) {
    if (rank.progress === null) return null;
    const text = progressText(rank);
    return (
        <span className="rank-progress" role="img" aria-label={text} title={text}>
            <i style={{ width: `${Math.round(rank.progress * 100)}%` }} />
        </span>
    );
}

/** Badge and, below the top, a short bar toward the next tier: a status chip's value. */
export function RankStanding({ rank }: { rank: Rank }) {
    return (
        <span className="rank-standing">
            <RankBadge rank={rank} />
            <RankProgress rank={rank} />
        </span>
    );
}
