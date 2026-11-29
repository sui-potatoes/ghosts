// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * Whether anyone may watch a game: the one rule the live list, the recent games,
 * the player's own games and a watch link all go by. A game is watched only when
 * it is on a level this build still has and both players were at the table:
 *
 * - its map is not from a retired revision of a level (`LEVELS.retired`: presets the
 *   package made before the level was re-created, whose scene this build no longer has);
 * - while it runs, both squads are on the map (`Playing`; `Deploying` still waits for a
 *   side to deploy or, in a ranked game, to reveal);
 * - once over, a turn was played: never a no-show (`NoShow`, `NobodyShowed`: a side never
 *   deployed or revealed), nor an abandon or a forfeit before the first `next_turn`
 *   (`turn` 0). An ending on the field (`Won`, `Draw`, `Stalemate`) always counts.
 *
 * `game` is the game as last read: now, or the version its wrap-up read. `ending` is how
 * it ended when its `Over` state was never written (deleted in the transaction that ended
 * it) or is known otherwise, as `GameEnded` says. Plain TypeScript: tested in
 * `tests/watch-recent.test.ts`.
 */

import type { ChainGame } from "../../../chain/bcs.ts";
import type { GameEnding } from "../../../chain/ending.ts";
import { LEVELS } from "../../../constants.ts";

/** As much of a game as the rule reads. */
export type WatchedGame = Pick<ChainGame, "state" | "turn"> & {
    map: Pick<ChainGame["map"], "id">;
};

const sameId = (a: string, b: string) => {
    try {
        return BigInt(a) === BigInt(b);
    } catch {
        return false;
    }
};

/** Whether anyone may watch `game`, live or as a replay. */
export function watchable(
    game: WatchedGame,
    ending: GameEnding | null = null,
    retired: readonly string[] = LEVELS.retired,
): boolean {
    if (retired.some((id) => sameId(id, game.map.id))) return false;
    const end = ending ?? (game.state.$kind === "Over" ? game.state.Over : null);
    if (!end) return game.state.$kind === "Playing";
    switch (end.$kind) {
        case "Won":
        case "Draw":
        case "Stalemate":
            return true;
        case "Abandoned":
        case "Forfeited":
            return game.turn > 0;
        case "NoShow":
        case "NobodyShowed":
            return false;
    }
}
