// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict";
import test from "node:test";

import {
    BASICS_CHAPTERS_KEY,
    parseChapters,
    serializeChapters,
} from "../src/screens/basics-progress.ts";

test("completed chapters round-trip; a record that does not read is nothing done", () => {
    assert.deepEqual(parseChapters(serializeChapters(["A", "C"])), ["A", "C"]);
    for (const raw of [null, "", "{", "[]", '{"done":1}', '{"done":[2,null]}'])
        assert.deepEqual(parseChapters(raw), [], String(raw));
});

test("the record keeps its key and shape: chapters only, as the training list reads it", () => {
    assert.equal(BASICS_CHAPTERS_KEY, "ghosts:basics-chapters");
    assert.equal(serializeChapters(["contact"]), '{"done":["contact"]}');
    // A record with fields this version does not know still reads its chapters.
    assert.deepEqual(parseChapters('{"done":["contact","cover"],"tasks":{"grenade":["reload"]}}'), [
        "contact",
        "cover",
    ]);
});
