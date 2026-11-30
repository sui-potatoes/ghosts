// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict";
import test from "node:test";
import { initialState, jump, observe, proceed, skip, type DirectorState } from "./director.ts";
import { chapterMarks, chapterSteps, newlyDone, questLog } from "./quest.ts";
import { basicsScript, CAMERA, STEP_SPECS } from "./basics/script.ts";
import { stageScenario } from "./basics/scenario.ts";
import { STEPS } from "./basics/copy.ts";
import type { GuideSnapshot } from "./types.ts";

const snap = (over: Partial<GuideSnapshot> = {}): GuideSnapshot => ({
  game: 1,
  turn: 1,
  phase: "player",
  result: null,
  busy: false,
  covered: false,
  selected: "",
  mode: "move",
  target: "",
  throwAt: null,
  units: [],
  events: [],
  camera: { turned: 0, zoomed: 0, panned: 0 },
  ...over,
});

const script = basicsScript(stageScenario);
const stages = script.stages!;
const lines = (step: { id: string }) => STEPS[step.id]?.tasks.length ?? 1;
const log = (state: DirectorState, ticks: boolean[] | null = null) => questLog(STEP_SPECS, stages, state, lines, ticks);
const at = (id: string) => STEP_SPECS.findIndex((s) => s.id === id);

test("each chapter lists its tasks, the camera's three moves as three", () => {
  const keys = (id: string) => log(jump(initialState(), at(id), null))!.tasks.map((t) => t.key);
  assert.deepEqual(keys("look"), ["look:0", "look:1", "look:2", "select", "fire", "end-turn"]);
  assert.deepEqual(keys("wrong"), ["wrong", "hit", "right", "miss", "flank", "drop"]);
  assert.deepEqual(keys("reload"), ["reload", "frag", "their-shot", "finish"]);
  assert.deepEqual(keys("switch"), ["switch", "flash", "pair", "bishop", "ghost", "flanked", "win"]);
  // A chapter's closing card is not a task; the run's last card belongs to the last chapter.
  assert.ok(!chapterSteps(STEP_SPECS, at("look")).includes(at("contact-done")));
  assert.equal(log(jump(initialState(), STEP_SPECS.length - 1, null))?.id, "squad");
});

test("the camera's tasks tick one by one in any order, the first open one is next", () => {
  const state = observe(STEP_SPECS, initialState(), snap());
  const start = log(state, [false, false, false])!;
  assert.deepEqual(
    start.tasks.map((t) => t.state),
    ["next", "open", "open", "later", "later", "later"],
  );
  assert.equal(start.done, 0);
  assert.equal(start.title, "Contact");
  assert.deepEqual([start.number, start.of], [1, 4]);
  // Pan first: it ticks, the turn stays the one to do next.
  const panned = log(state, [false, false, true])!;
  assert.deepEqual(
    panned.tasks.slice(0, 3).map((t) => t.state),
    ["next", "open", "done"],
  );
  assert.equal(panned.done, 1);
  assert.deepEqual(newlyDone(start.tasks, panned.tasks), ["look:2"]);
  assert.deepEqual(newlyDone(panned.tasks, panned.tasks), [], "a tick flashes once");
});

test("a small deliberate move ticks each camera task; travel never resets, so a tick stays", () => {
  const look = STEP_SPECS[at("look")];
  const s0 = snap();
  const ticks = (camera: GuideSnapshot["camera"]) => look.ticks!(snap({ camera }), s0);
  assert.deepEqual(ticks({ turned: 0.04, zoomed: 0.01, panned: 0.2 }), [false, false, false], "a click's jitter is not a move");
  assert.deepEqual(ticks({ turned: Math.PI / 4, zoomed: 0, panned: 0 }), [true, false, false], "one Q or E press turns enough");
  assert.deepEqual(ticks({ turned: 0, zoomed: -Math.log(0.95), panned: 0 }), [false, true, false], "one wheel notch zooms enough");
  assert.deepEqual(ticks({ turned: 0, zoomed: 0, panned: 1.35 * 0.5 }), [false, false, true], "one W A S D press pans enough");
  assert.ok(CAMERA.turned <= 0.15 && CAMERA.zoomed <= 0.05 && CAMERA.panned <= 0.5);
  // Done once all three hold, whatever the order they came in.
  let state = observe(STEP_SPECS, initialState(), s0);
  state = observe(STEP_SPECS, state, snap({ camera: { turned: 0, zoomed: 0.05, panned: 0 } }));
  assert.equal(STEP_SPECS[state.index].id, "look");
  state = observe(STEP_SPECS, state, snap({ camera: { turned: 0.2, zoomed: 0.05, panned: 0.6 } }));
  assert.equal(STEP_SPECS[state.index].id, "select");
  const after = log(state)!;
  assert.deepEqual(
    after.tasks.map((t) => t.state),
    ["done", "done", "done", "next", "later", "later"],
  );
});

test("a chapter is complete on its closing card; the chapter marks follow the device's record", () => {
  let state = jump(initialState(), at("contact-done"), snap());
  const done = log(state)!;
  assert.ok(done.complete);
  assert.ok(done.tasks.every((t) => t.state === "done"));
  assert.equal(done.done, done.tasks.length);
  assert.deepEqual(chapterMarks(stages, [], done), ["done", "open", "open", "open"], "complete marks it before the record catches up");
  // Continue: the next chapter opens, nothing done in it yet.
  state = proceed(STEP_SPECS, state, snap());
  const cover = log(state)!;
  assert.equal(cover.id, "cover");
  assert.ok(!cover.complete);
  assert.equal(cover.done, 0);
  assert.deepEqual(chapterMarks(stages, ["contact"], cover), ["done", "current", "open", "open"]);
  assert.deepEqual(
    chapterMarks(stages, ["contact", "squad"], cover),
    ["done", "current", "open", "done"],
    "a chapter done earlier stays marked",
  );
  assert.equal(log(skip(state)), null, "nothing to track once the run is left");
});

test("ordered tasks: those done are done, the step being played is next, later ones wait", () => {
  const state = jump(initialState(), at("miss"), snap());
  assert.deepEqual(
    log(state)!.tasks.map((t) => t.state),
    ["done", "done", "done", "next", "later", "later"],
  );
});
