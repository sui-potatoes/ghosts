// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

import type { FaucetResult } from "./faucet.ts";
import type { InviteLobbyView, LobbyView, SearchRole } from "./lobby.ts";
import type { Loadout, RankedRules } from "./ranked.ts";
import type { AccountView, Action, GameState, Receipt } from "./types.ts";

/** A `Seat` waiting on the `Account`: in a game, or a notice (`game` null). */
export interface SeatView {
    id: string;
    game: string | null;
}

/**
 * Where a game is played. `sui.ts` is the chain and `sandbox.ts` is an
 * in-memory game against a scripted opponent; `GhostsAgent` cannot tell them
 * apart, so a bot written against the sandbox plays on chain unchanged.
 */
export interface Backend {
    readonly network: string;
    /** The address the agent acts as: it owns the `Account`, holds the name and pays gas. */
    readonly address: string;
    /** The key that signs: the owner's own, or an alias acting as the owner. */
    readonly signer: string;
    /** The package played on, where there is one: what a fleet checks it is current with. */
    readonly packageId?: string;
    /** False where there is no name service (a local network); names then come from addresses. */
    readonly nameService?: boolean;

    balanceMist(): Promise<bigint>;
    /**
     * One request to the testnet faucet for this address, resolved once the balance shows the
     * funds. Testnet only: any other backend throws. Callers go through `GhostsAgent.requestFunds`,
     * which applies the top-up rule.
     */
    requestFaucet(): Promise<FaucetResult>;
    /** The owner's name; null until one is picked. */
    name(): Promise<string | null>;
    /** The name of an `Account`'s owner, which anyone can look up; null if they have none. */
    playerName(accountId: string): Promise<string | null>;
    /** Take a name for the owner, moving it off any earlier one. */
    setName(name: string): Promise<Receipt>;
    /** Name the wallet that can take the `Account` over. The contract allows this once. */
    setRecovery(wallet: string): Promise<Receipt>;
    /** The `Account` this agent plays with; null until one exists. */
    account(): Promise<AccountView | null>;
    /** Any `Account` by ID; null if it does not exist. */
    accountById(id: string): Promise<AccountView | null>;
    /** The game at its latest version; null once it has been completed and deleted. */
    game(id: string): Promise<GameState | null>;

    createAccount(): Promise<Receipt>;
    /** Hire the free squad: tops the account up to its free recruits, each armed with a rifle. */
    hireSquad(): Promise<Receipt>;
    /**
     * Arm the recruits at home who carry no weapon, and give those with a free utility slot
     * a frag grenade, so they can shoot and throw once on the map.
     * Null when everyone at home is fitted already: no transaction is sent.
     */
    armSquad(): Promise<Receipt | null>;
    /**
     * Dress the recruits at home in `loadouts` (`loadouts.ts`: `outfitPlan`), requisitioning
     * and equipping what differs. Null when everyone is dressed already. A network only.
     */
    outfitSquad?(loadouts: Loadout[]): Promise<Receipt | null>;
    /**
     * Find a game for stakes. A waiting player makes it start at once with this account in
     * it; otherwise the account is left on a search.
     */
    findGame(): Promise<Receipt>;
    /**
     * Leave the queue the search is in, stakes or ranked. A search a match answered is left
     * through its game instead, and one the queue dropped by dismissing its notice.
     */
    cancelSearch(): Promise<Receipt>;

    // === Ranked ===

    /** The live `Rules`. Throws `no_rules` on a deployment without them. */
    rules(): Promise<RankedRules>;
    /**
     * `find_ranked` in the queue of `size`: `squad` empty to wait with `commitment`, or the squad
     * in the clear to take a waiting player. The wrong one aborts (`rules::ESquadSize` when
     * someone waits, `ESquadShown` when nobody does): the caller sends the other.
     */
    findRanked(size: number, squad: Uint8Array, commitment: string): Promise<Receipt>;
    /** The `Seat`s waiting on this account: games to take, notices to dismiss. */
    seats(): Promise<SeatView[]>;
    /** Reveal into the game of the waiting ranked seat. Null when there is no such seat. */
    revealSquad(squad: Uint8Array, salt: Uint8Array): Promise<Receipt | null>;
    /** Give up on the reveal: take the ranked seat with nobody, a no-show at the deadline. */
    takeSeat(): Promise<Receipt | null>;
    /** Dismiss the notice of a dropped search: idle again. Null when there is none. */
    dismissNotice(): Promise<Receipt | null>;
    /** Reset the rating to the default: from above it, idle, once per cooldown. */
    resetRating(): Promise<Receipt>;

    // === Friendly lobbies ===

    /**
     * Open a lobby of `size` (3 or 4 recruits a side): listed without a `code`, invite-only with
     * the 8-byte invite code. This account is on its search in it until the game starts or it closes.
     */
    openLobby(size: number, code?: Uint8Array): Promise<Receipt>;
    /** Join the invite-only lobby of `host` (its `Account` ID) with the code: the game starts at once. */
    joinLobby(host: string, code: Uint8Array): Promise<Receipt>;
    /** Take the guest slot of the listed lobby of `host`, until its host starts the game or kicks you. */
    joinOpen(host: string): Promise<Receipt>;
    /** Leave the listed lobby this account waits in. */
    leaveLobby(): Promise<Receipt>;
    /** The host kicks the guest of its listed lobby, who cannot join it again. */
    kickGuest(): Promise<Receipt>;
    /** The host starts the game of its listed lobby with the guest in it. */
    startFriendly(): Promise<Receipt>;
    /** The host closes its lobby, of either kind; a guest is kicked first, in the same transaction. */
    closeLobby(): Promise<Receipt>;
    /**
     * Anyone closes an expired lobby of `host`, kicking its guest if there is one, in one
     * transaction. Refused until the lobby's lifetime is out.
     */
    cleanUpLobby(host: string): Promise<Receipt>;
    /** The listed lobby of `host` (an `Account` ID); null if there is none. */
    lobby(host: string): Promise<LobbyView | null>;
    /** The invite-only lobby a code opens; null if there is none. It holds its size and nothing else. */
    inviteLobby(code: Uint8Array): Promise<InviteLobbyView | null>;
    /**
     * The host `Account` of the invite-only lobby a code opens, read from the transaction that
     * opened it; null if there is none or the lookup finds nothing.
     */
    inviteHost(code: Uint8Array): Promise<string | null>;
    /** Every listed lobby, all pages. */
    listLobbies(): Promise<LobbyView[]>;
    /** What this account's search is (hosting, a guest, queued, a seat waiting); null if it is not searching. */
    searchRole(): Promise<SearchRole | null>;

    /**
     * Accept the `Seat` a match sent to this account while it was searching, which puts
     * it into the game. Null when there is none (yet): no transaction is sent.
     */
    acceptSeat(): Promise<Receipt | null>;
    /** Send a validated batch as one transaction. Throws `ActionError` on a refusal. */
    submit(game: GameState, actions: Action[]): Promise<Receipt>;
}
