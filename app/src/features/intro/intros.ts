// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * Every first-visit intro's text, in one place. Each has its own `version`:
 * bump it to show that intro again to everyone who accepted an older text.
 * Names and lines follow what each screen really offers and what the rules
 * really are: the Play sections (`features/play/`), the match rules of the
 * ghosts package (turn limit, two actions a unit, what each mode settles), the
 * Headquarters tabs and Armory, the leaderboard. The site welcome says what
 * the game is, over real renders of it (`public/intro/`, shot from the scenes
 * with `scripts/locations/capture.mjs`).
 *
 * Retired: `play` (one intro for the old Play cards). Its stored acceptance is
 * ignored, so it never stands in for the four section intros.
 */

export type IntroId =
    | "welcome"
    | "training"
    | "ranked"
    | "friendly"
    | "spectate"
    | "headquarters"
    | "armory"
    | "leaderboard";

/** A picture from the game with a label and one line under it. */
export type IntroShot = {
    src: string;
    alt: string;
    label: string;
    line: string;
};

export type Intro = {
    id: IntroId;
    version: number;
    title: string;
    lead: string;
    /** A definition list: a label and one line each. */
    list: readonly (readonly [label: string, line: string])[];
    /** Pictures in place of the list. */
    shots?: readonly IntroShot[];
    /** The one command, on the confirm slot. */
    command: string;
};

export const INTROS: Record<IntroId, Intro> = {
    welcome: {
        id: "welcome",
        version: 1,
        title: "Ghosts",
        lead: "Turn-based squad tactics. You lead a mercenary squad against other players, one turn each, until one squad is left standing",
        list: [],
        shots: [
            {
                src: "/intro/squad.webp",
                alt: "Four operators behind a barrier at a rainy crossroads, hostiles in front of the shops across it",
                label: "Lead a squad",
                line: "Four mercenaries, two actions each turn",
            },
            {
                src: "/intro/tactics.webp",
                alt: "The crossroads from above: the squad at the near corner, hostiles behind cover across the road",
                label: "Use the ground",
                line: "Cover, flanks, grenades and overwatch decide the fight",
            },
            {
                src: "/intro/cover.webp",
                alt: "The squad spread between parked cars in front of an all-night store",
                label: "Keep your people",
                line: "Your recruits and their gear stay with you from match to match",
            },
        ],
        command: "Enter",
    },
    training: {
        id: "training",
        version: 1,
        title: "Training",
        lead: "Single-player operations against the AI, with nothing at stake and no sign-in needed",
        list: [
            [
                "Basics",
                "Lessons in a simulation room, each chapter a short list of tasks. Start here",
            ],
            [
                "Operations",
                "Black Rain, Night Shift and Paper Trail, each with its own briefing and objectives",
            ],
            ["Deploy", "Pick an operation, read the briefing and the ground, then deploy"],
            ["Cleared", "Finished operations stay marked. Play any of them again at any time"],
        ],
        command: "Continue",
    },
    ranked: {
        id: "ranked",
        version: 1,
        title: "Ranked",
        lead: "Squad against squad for rank, with units built for the match from a credit budget",
        list: [
            [
                "Budget",
                "Your rank sets the credits you spend and the gear you can pick. Higher ranks unlock more",
            ],
            [
                "Squad",
                "Pick the size and a starting squad, then swap any unit's weapon, armor or utility",
            ],
            [
                "Find match",
                "The queue pairs you with a player of your rank. Your squad stays hidden until the match",
            ],
            [
                "The match",
                "Sides take turns of 90 seconds, two actions per unit, until one squad is gone",
            ],
            [
                "At stake",
                "Wins move you toward the next rank, losses set you back. Your recruits stay home",
            ],
        ],
        command: "Continue",
    },
    friendly: {
        id: "friendly",
        version: 1,
        title: "Friendly",
        lead: "A match against someone you choose, with your own recruits and nothing at stake",
        list: [
            ["Host", "Pick a size, then open the match to anyone or to invite only"],
            ["Invite", "Send the code or the link. The match starts as soon as your friend joins"],
            ["Join", "Enter a friend's code, or pick a match from Open matches"],
            [
                "The match",
                "Each side picks its recruits, then sides take turns until one squad is gone",
            ],
            ["At stake", "Nothing. No rank changes, and the fallen come home afterwards"],
        ],
        command: "Continue",
    },
    spectate: {
        id: "spectate",
        version: 1,
        title: "Spectate",
        lead: "Watch other players' matches as they are played, or replay them once they are over",
        list: [
            ["Live", "Matches being played now. Invite-only friendly matches are not listed"],
            ["Recent", "The latest finished matches, by anyone"],
            ["My matches", "Your own finished matches, once you are signed in"],
            ["Viewer", "Play, pause, change speed and step through the turns. Live jumps to now"],
        ],
        command: "Continue",
    },
    headquarters: {
        id: "headquarters",
        version: 2,
        title: "Squad",
        lead: "Your recruits between matches: pick one on the roster, then work through the tabs",
        list: [
            [
                "Recruit",
                "Hire up to four recruits, free. An empty place refills with the next hire",
            ],
            [
                "Loadout",
                "Rifle, armor and utility. Any slot can requisition new gear, free, and equip it",
            ],
            ["Stats", "Operative and weapon stats, and what the gear adds"],
            ["Appearance", "Body, face, hair, skin and colors"],
            ["Dossier", "Name, rank and voice, or dismiss a recruit"],
        ],
        command: "Continue",
    },
    armory: {
        id: "armory",
        version: 1,
        title: "Armory",
        lead: "All the gear you own, carried or in storage, and the bench where rifles take mods",
        list: [
            ["Storage", "Gear nobody carries waits here. Identical pieces stack in one row"],
            ["Requisition", "At the foot of the list: new gear into storage, free"],
            ["Bench", "Up to three mods on a rifle, one of each kind. Draft them, then apply"],
            ["Equip", "Hand a piece to any recruit, or take it back into storage"],
            ["Finish", "Change the look of a rifle"],
        ],
        command: "Continue",
    },
    leaderboard: {
        id: "leaderboard",
        version: 1,
        title: "Leaderboard",
        lead: "Every player with a finished ranked match, best first",
        list: [
            ["Results", "Every ranked win moves a player up the table, every loss down"],
            ["Rank", "Each rank sets the ranked budget and the gear on offer"],
            ["Spread", "How the players spread over the ranks, and the totals"],
            ["Your row", "Marked in the table. The line above the table takes you to it"],
        ],
        command: "Continue",
    },
};

/** The order they are asked in: the site welcome, then the screen's own. */
export const INTRO_ORDER: readonly IntroId[] = [
    "welcome",
    "training",
    "ranked",
    "friendly",
    "spectate",
    "headquarters",
    "armory",
    "leaderboard",
];
