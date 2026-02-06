import { describe, it, expect } from "vitest";

describe("Snapshot Store", () => {
  describe("saveSnapshot", () => {
    it.todo("stores structured state with session ID");
    it.todo("includes todos, decisions, constraints, exploredFiles, failedApproaches");
    it.todo("overwrites previous snapshot for same session");
  });

  describe("getSnapshot", () => {
    it.todo("retrieves latest snapshot by session ID");
    it.todo("returns null for non-existent session");
  });

  describe("listSnapshots", () => {
    it.todo("returns recent snapshots for project");
    it.todo("respects limit parameter");
    it.todo("orders by timestamp descending");
  });
});
