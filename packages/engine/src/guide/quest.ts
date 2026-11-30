// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * The guide's quest log, pure (tested in `quest.test.ts`): the chapter being
 * played as a checklist. Every step of a chapter is a task, and a step with
 * ticks (the camera's moves) is one task per tick, ticked in any order. Steps
 * before the one being played are done, the one being played is open (the
 * first open task is the one to do next), later ones wait their turn. A
 * chapter is complete once the run stands on its closing card.
 */
import { stageAt, stageStart, type DirectorState, type StepSpec } from "./director.ts";

/** Done; the one to do now; open alongside it (any order); or after it. */
export type TaskState = "done" | "next" | "open" | "later";

export interface QuestTask {
  /** `step` for a step with one task, `step:tick` for one of a step's ticks. */
  key: string;
  /** The step's index in the run. */
  step: number;
  /** Which of the step's task lines. */
  line: number;
  state: TaskState;
}

export interface QuestChapter {
  id: string;
  title: string;
  /** 1-based place in the run, and how many chapters it has. */
  number: number;
  of: number;
  tasks: QuestTask[];
  /** Tasks done. */
  done: number;
  /** Every task done: the chapter's closing card is up. */
  complete: boolean;
}

export type ChapterMark = "done" | "current" | "open";

/** Whether step `i` is a task (not a chapter's closing card, not the run's last card). */
export const isTask = (steps: readonly StepSpec[], i: number) => i < steps.length - 1 && !steps[i].chapterEnd;

/** The indices of the task steps of the chapter `i` belongs to. */
export function chapterSteps(steps: readonly StepSpec[], i: number): number[] {
  const first = stageStart(steps, i);
  const out: number[] = [];
  for (let k = first; k < steps.length; k++) {
    if (k > first && steps[k].stage) break;
    if (isTask(steps, k)) out.push(k);
  }
  return out;
}

/**
 * The chapter being played as a checklist. `lines(step)` is how many task
 * lines the step's copy has; `ticks` are the current step's ticks, if it has
 * any. Null once the run was left.
 */
export function questLog(
  steps: readonly StepSpec[],
  stages: readonly { id: string; title: string }[],
  state: DirectorState,
  lines: (step: StepSpec) => number,
  ticks: readonly boolean[] | null,
): QuestChapter | null {
  if (state.left || !steps.length) return null;
  const index = Math.min(state.index, steps.length - 1);
  const id = stageAt(steps, index);
  const number = stages.findIndex((s) => s.id === id);
  if (!id || number < 0) return null;
  const tasks: QuestTask[] = [];
  for (const i of chapterSteps(steps, index)) {
    const n = Math.max(1, lines(steps[i]));
    for (let line = 0; line < n; line++) {
      const done = i < index || (i === index && !!ticks?.[line]);
      tasks.push({
        key: n > 1 ? `${steps[i].id}:${line}` : steps[i].id,
        step: i,
        line,
        state: done ? "done" : i === index ? "open" : "later",
      });
    }
  }
  const next = tasks.find((t) => t.state === "open");
  if (next) next.state = "next";
  const done = tasks.filter((t) => t.state === "done").length;
  return {
    id,
    title: stages[number].title,
    number: number + 1,
    of: stages.length,
    tasks,
    done,
    complete: !isTask(steps, index),
  };
}

/** Each chapter of the run: done on this device (or just now), the one being played, or still to come. */
export function chapterMarks(stages: readonly { id: string }[], done: readonly string[], current: QuestChapter | null): ChapterMark[] {
  return stages.map((s) =>
    done.includes(s.id) || (current?.id === s.id && current.complete) ? "done" : current?.id === s.id ? "current" : "open",
  );
}

/** The keys of tasks done in `after` that were not in `before`: the ones to flash as ticked. */
export function newlyDone(before: readonly QuestTask[], after: readonly QuestTask[]): string[] {
  const was = new Set(before.filter((t) => t.state === "done").map((t) => t.key));
  return after.filter((t) => t.state === "done" && !was.has(t.key)).map((t) => t.key);
}
