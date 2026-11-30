// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * Every word Basics says, in one place: edit wording here and nowhere else.
 *
 * The card is a checklist: each stage has a title and one line of context,
 * each step one task line per input (`keys`: a keyboard and mouse; `pad`: a
 * controller; `touch`: a finger, never a key or a button glyph), the camera
 * step one per move. A task line is the action, a colon, and the control that
 * does it. A `note` (one short line, the number or rule behind the task) shows
 * while the task is the one to do, and an `ack` for a moment once it is done.
 * Controls in a line are tokens the card draws as the player's own binding,
 * switching live with the input in use:
 *
 * - `{key:<action>}` a combat key (`fire`, `confirm`, `next-operator`, …, as in
 *   `keys.ts`), with the player's binding;
 * - `{pad:<button>}` a pad button (`a`, `b`, `y`, `dpad`, `ls`, `rs`, `lt`,
 *   `rt`) or a bindable pad action (`fire`, `grenade`, `reload`, `wheel`,
 *   `next-operator`, `grid`, `focus`), with the player's binding;
 * - `{cap:<text>}` a literal key cap (the squad numbers).
 *
 * House style: sentence case, imperative, no trailing full stop on a line, no
 * exclamation marks, every number with what it counts.
 */
import type { Briefing, Contract, Scenario } from "../../scenario.ts";
import type { StepCopy } from "../types.ts";

/** The briefing the pause menu opens, the location and the field's objective lines. */
export const BRIEFING: {
  briefing: Briefing;
  contract: Contract;
  location: Scenario["location"];
  objectives: Scenario["objectives"];
  lines: Scenario["lines"];
} = {
  briefing: {
    issuer: "GHOSTS / TRAINING",
    title: "Basics",
    setting: "Tactical simulation. One room, rebuilt for every lesson.",
    contract: [
      "The simulation outlines what every piece does. The glowing line on the floor marks the side a piece protects. White is a wall: it stops movement, sight and fire. Cyan is high cover, dim cyan low cover. Everything but the walls breaks under a grenade.",
      "Each chapter's tasks are listed on the card. Each one ticks when it is carried out.",
    ],
    rules:
      "Two action points per operator each turn. A move costs one, a shot spends what is left. Low cover takes 25 off the hit chance of a shot it faces, high cover and walls 50.",
    facts: [
      ["SQUAD", "VEX · GHOST · BISHOP"],
      ["LESSONS", "4"],
      ["TARGETS", "SIMULATED"],
      ["WIN", "NO TARGET STANDING"],
    ],
  },
  contract: { employer: "GHOSTS", division: "TRAINING", value: "₡ 0", threat: "NONE", threatLevel: 0 },
  location: { sector: "TACTICAL SIMULATION", coordinates: ["00° 00′ N", "000° 00′ E"], code: "SIM–00.001" },
  objectives: {
    secure: { title: "Clear the room", detail: "Clear the room", order: "Clear the room" },
    eliminate: { title: "Clear the room", order: "Clear the room" },
  },
  lines: { opening: "Simulation online", secured: "Room clear", securedStamp: "ROOM CLEAR" },
};

/** The stages' names, in order (the card's lesson list). */
export const STAGE_TITLES: Record<string, string> = {
  contact: "Contact",
  cover: "Cover",
  grenade: "Grenade",
  squad: "Squad",
};

/** One short line about each stage, under its title on the card. */
export const STAGE_CONTEXT: Record<string, string> = {
  contact: "VEX behind a barrier, one target in the open",
  cover: "Cover only counts on the side it faces",
  grenade: "A target boxed in by crates, VEX on an empty magazine",
  squad: "Three operators, 2 AP each. Two targets and a flanker",
};

/**
 * The steps' words, by step id (`script.ts` gives the order, the pointers and
 * what completes each): one task line per input (a step with ticks has one
 * per tick), an optional note shown while the task is the one to do.
 */
export const STEPS: Record<string, StepCopy> = {
  // 1. Contact
  look: {
    tasks: [
      {
        keys: "Turn the view: drag the field, or {key:rotate-left} {key:rotate-right}",
        pad: "Turn the view: push {pad:rs} sideways",
        touch: "Turn the view: drag one finger",
      },
      {
        keys: "Zoom: scroll, or pinch on a trackpad",
        pad: "Zoom: hold {pad:lt} or {pad:rt}",
        touch: "Zoom: pinch",
      },
      {
        keys: "Pan: {cap:W} {cap:A} {cap:S} {cap:D} or the arrow keys",
        pad: "Pan: push {pad:ls}",
        touch: "Pan: drag two fingers",
      },
    ],
    note: "Any order. The view comes back to the room on every order",
    ack: "View controls done",
    nudge: "Move the view first, or press Next",
  },
  select: {
    tasks: [
      {
        keys: "Select VEX: click VEX, or {cap:1}",
        pad: "Select VEX: {pad:next-operator}",
        touch: "Select VEX: tap VEX",
      },
    ],
    ack: "VEX selected",
    nudge: "Select VEX",
  },
  fire: {
    tasks: [
      {
        keys: "Fire at the target: {key:fire} aims, {key:confirm} fires",
        pad: "Fire at the target: {pad:fire} aims, {pad:a} fires",
        touch: "Fire at the target: Fire weapon, then Fire",
      },
    ],
    note: "The large number is the hit chance: 65% at range 4",
    ack: "Target down",
    nudge: "Fire at the target",
  },
  "end-turn": {
    tasks: [
      {
        keys: "End the turn: {key:confirm}",
        pad: "End the turn: {pad:wheel}, End turn, {pad:a}",
        touch: "End the turn: tap End turn",
      },
    ],
    note: "A shot spends all action points (AP). Each operator gets 2 AP a turn",
    ack: "Turn over",
    nudge: "End the turn",
  },
  "contact-done": {
    tasks: [],
    nudge: "Contact is complete: continue to the next chapter",
  },
  // 2. Cover
  wrong: {
    tasks: [
      {
        keys: "Move VEX to the marked tile: click it",
        pad: "Move VEX to the marked tile: {pad:dpad}, then {pad:a}",
        touch: "Move VEX to the marked tile: tap it",
      },
    ],
    note: "A move costs 1 AP. The red line is the shooter's hit chance on VEX",
    ack: "Moved. The crate is behind VEX: flanked",
    nudge: "Move VEX to the marked tile",
  },
  hit: {
    tasks: [
      {
        keys: "End the turn and take their shot: {key:confirm}",
        pad: "End the turn and take their shot: {pad:wheel}, End turn, {pad:a}",
        touch: "End the turn and take their shot: tap End turn",
      },
    ],
    note: "Nothing stands between them. Armour takes 1 off every hit",
    ack: "Hit: exposed",
    nudge: "End the turn",
  },
  right: {
    tasks: [
      {
        keys: "Vault the crate to the marked tile: click it",
        pad: "Vault the crate to the marked tile: {pad:dpad}, then {pad:a}",
        touch: "Vault the crate to the marked tile: tap it",
      },
    ],
    note: "With the crate between them: 25 off the shooter's chance",
    ack: "In cover",
    nudge: "Move VEX to the marked tile",
  },
  miss: {
    tasks: [
      {
        keys: "End the turn and watch it miss: {key:confirm}",
        pad: "End the turn and watch it miss: {pad:wheel}, End turn, {pad:a}",
        touch: "End the turn and watch it miss: tap End turn",
      },
    ],
    ack: "Missed: the crate took it",
    nudge: "End the turn",
  },
  flank: {
    tasks: [
      {
        keys: "Flank the shooter: click the marked tile beside it",
        pad: "Flank the shooter: {pad:dpad} to the marked tile, {pad:a}",
        touch: "Flank the shooter: tap the marked tile beside it",
      },
    ],
    note: "From the side, its crate does not count",
    ack: "Flanked it",
    nudge: "Move VEX to the marked tile",
  },
  drop: {
    tasks: [
      {
        keys: "Drop it: {key:fire}, then {key:confirm}",
        pad: "Drop it: {pad:fire}, then {pad:a}",
        touch: "Drop it: Fire weapon, then Fire",
      },
    ],
    note: "No cover off: 75%",
    ack: "Down",
    nudge: "Fire at the shooter",
  },
  "cover-done": {
    tasks: [],
    nudge: "Cover is complete: continue to the next chapter",
  },
  // 3. Grenade
  reload: {
    tasks: [
      {
        keys: "Reload: {key:reload}",
        pad: "Reload: {pad:reload}",
        touch: "Reload: tap Reload",
      },
    ],
    note: "It refills all 3 rounds for 1 AP",
    ack: "Reloaded",
    nudge: "Reload",
  },
  frag: {
    tasks: [
      {
        keys: "Grenade the marked tile: {key:grenade}, click it, {key:confirm}",
        pad: "Grenade the marked tile: {pad:grenade}, {pad:dpad}, {pad:a}",
        touch: "Grenade the marked tile: Grenade, tap it, Throw",
      },
    ],
    note: "The lit tiles take 4 damage and lose their cover",
    ack: "Cover gone",
    nudge: "Throw at the marked tile",
  },
  "their-shot": {
    tasks: [
      {
        keys: "End the turn: {key:confirm}",
        pad: "End the turn: {pad:wheel}, End turn, {pad:a}",
        touch: "End the turn: tap End turn",
      },
    ],
    note: "The grenade cost 1 AP: VEX has none left. VEX's crate holds",
    ack: "Missed: VEX's crate held",
    nudge: "End the turn",
  },
  finish: {
    tasks: [
      {
        keys: "Finish it in the open: {key:fire}, then {key:confirm}",
        pad: "Finish it in the open: {pad:fire}, then {pad:a}",
        touch: "Finish it in the open: Fire weapon, then Fire",
      },
    ],
    ack: "Down",
    nudge: "Fire at the target",
  },
  "grenade-done": {
    tasks: [],
    nudge: "Grenade is complete: continue to the next chapter",
  },
  // 4. Squad
  switch: {
    tasks: [
      {
        keys: "Select GHOST: {key:next-operator} or {cap:2}",
        pad: "Select GHOST: {pad:next-operator}",
        touch: "Select GHOST: tap GHOST in the squad list",
      },
    ],
    note: "Each operator has 2 AP of their own",
    ack: "GHOST selected",
    nudge: "Select GHOST",
  },
  flash: {
    tasks: [
      {
        keys: "Daze the flanker: {key:flashbang}, click the marked tile, {key:confirm}",
        pad: "Daze the flanker: {pad:grenade}, {pad:dpad} to the marked tile, {pad:a}",
        touch: "Daze the flanker: Throw flashbang, tap the marked tile, Throw",
      },
    ],
    note: "Dazed: aim and dodge 0 for 2 turns. No damage",
    ack: "Flanker dazed",
    nudge: "Throw at the marked tile",
  },
  pair: {
    tasks: [
      {
        keys: "Grenade the pair with VEX: {cap:1}, {key:grenade}, {key:confirm}",
        pad: "Grenade the pair with VEX: {pad:next-operator}, {pad:grenade}, {pad:a}",
        touch: "Grenade the pair with VEX: select VEX, Grenade, Throw",
      },
    ],
    note: "A blast with one of yours in it is held back",
    ack: "Both hit, cover gone",
    nudge: "Throw VEX's grenade at the pair",
  },
  bishop: {
    tasks: [
      {
        keys: "Fire with BISHOP at either target: {cap:3}, {key:fire}, {key:confirm}",
        pad: "Fire with BISHOP at either target: {pad:next-operator}, {pad:fire}, {pad:a}",
        touch: "Fire with BISHOP at either target: select BISHOP, Fire weapon, Fire",
      },
    ],
    note: "The aim opens on the best odds. Click the other target, or Next, to switch",
    ack: "One down",
    nudge: "Aim BISHOP at TARGET–01 or TARGET–02",
  },
  ghost: {
    tasks: [
      {
        keys: "Fire with GHOST at the other one: {cap:2}, {key:fire}, {key:confirm}",
        pad: "Fire with GHOST at the other one: {pad:next-operator}, {pad:fire}, {pad:a}",
        touch: "Fire with GHOST at the other one: select GHOST, Fire weapon, Fire",
      },
    ],
    note: "GHOST has 1 AP left: enough to fire",
    ack: "Two down",
    nudge: "Fire with GHOST at the other one",
  },
  flanked: {
    tasks: [
      {
        keys: "End the turn: {key:confirm}",
        pad: "End the turn: {pad:wheel}, End turn, {pad:a}",
        touch: "End the turn: tap End turn",
      },
    ],
    note: "The flanker will come round VEX's barrier. Dazed, it misses",
    ack: "Flanked VEX, but dazed: missed",
    nudge: "End the turn",
  },
  win: {
    tasks: [
      {
        keys: "Finish the flanker: any operator, {key:fire}, {key:confirm}",
        pad: "Finish the flanker: any operator, {pad:fire}, {pad:a}",
        touch: "Finish the flanker: any operator, Fire weapon, Fire",
      },
    ],
    nudge: "Fire at the flanker",
  },
  done: { tasks: [] },
};

/** The card's own words. */
export const CARD = {
  /** Before the step's task, while the step's operator is not the one selected. */
  selectFirst: (name: string) => `Select ${name} first`,
  /** While the aim is on a target the step does not fire at: Fire stays locked. */
  heldTarget: (name: string) => `Fire is locked on ${name}. Next switches target`,
  next: "Next",
  skip: "Skip",
  /** The skip, armed: a second press leaves. */
  leave: "Leave training",
  /** The same, on the card's narrow slot. */
  leaveNow: "Leave",
  /** A chapter's closing card: on to the next chapter. */
  nextChapter: "Next chapter",
  lessons: "Chapters",
  /** The pad's way into the card's own commands, and out. */
  commands: "Card",
  close: "Close",
  done: "Done",
  /** The card folded to its one line, and opened again. */
  fold: "Hide tasks",
  unfold: "Show tasks",
  chapter: (n: number, total: number) => `Chapter ${n} / ${total}`,
  /** Tasks done of the chapter's. */
  progress: (done: number, total: number) => `${done} / ${total}`,
  complete: (title: string) => `${title} complete`,
  /** The closing card. */
  finished: "Simulation complete",
  finishedLines: ["Ranked and friendly matches are under Play", "Black Rain and Paper Trail, under Training, are full operations against the AI"],
  play: "Play",
  training: "Training",
  /** The cover line's label: who would hit whom, at what odds, and why. */
  relation: {
    label: (from: string, to: string, chance: number, why: string) => `${from} on ${to} · ${chance}% · ${why}`,
    low: "Low cover",
    high: "High cover",
    flanked: "Flanked",
    noLine: "No line",
    range: "Out of range",
  },
};
