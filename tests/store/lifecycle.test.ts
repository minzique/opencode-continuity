import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, unlinkSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import type { Pattern, Snapshot } from "../../src/types.js";
import { MemoryManager } from "../../src/store/lifecycle.js";

function getUniqueDbPath(): string {
  const dir = join(tmpdir(), "opencode-continuity-test");
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  return join(dir, `test-lifecycle-${randomUUID()}.db`);
}

function createTestPattern(overrides: Partial<Pattern> = {}): Pattern {
  const now = Date.now();
  return {
    id: `pat-${randomUUID().slice(0, 8)}`,
    content: "Test pattern",
    embedding: new Array(384).fill(0.5),
    type: "decision",
    scope: "project",
    projectId: "/test/project",
    score: 1.0,
    retrievalCount: 0,
    lastRetrieved: now,
    createdAt: now,
    updatedAt: now,
    metadata: {},
    ...overrides,
  };
}

function createTestSnapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  const now = Date.now();
  return {
    id: `snap-${randomUUID().slice(0, 8)}`,
    sessionId: `session-${randomUUID().slice(0, 8)}`,
    projectId: "/test/project",
    timestamp: now,
    tokenUsage: {
      input: 5000,
      output: 2000,
      cacheRead: 1000,
      cacheWrite: 500,
      total: 8500,
      limit: 128000,
      ratio: 0.066,
    },
    todos: [],
    decisions: [],
    constraints: [],
    exploredFiles: [],
    failedApproaches: [],
    ...overrides,
  };
}

describe("MemoryManager", () => {
  let manager: MemoryManager;
  let dbPath: string;

  beforeEach(() => {
    dbPath = getUniqueDbPath();
    manager = new MemoryManager(dbPath);
  });

  afterEach(() => {
    manager.close();
    if (existsSync(dbPath)) unlinkSync(dbPath);
    const walPath = `${dbPath}-wal`;
    const shmPath = `${dbPath}-shm`;
    if (existsSync(walPath)) unlinkSync(walPath);
    if (existsSync(shmPath)) unlinkSync(shmPath);
  });

  describe("decayScores", () => {
    it("reduces scores for patterns not retrieved in session", () => {
      const oldRetrievalTime = Date.now() - (2 * 24 * 60 * 60 * 1000);
      const pattern = createTestPattern({ 
        score: 1.0, 
        retrievalCount: 0,
        lastRetrieved: oldRetrievalTime,
      });
      manager.patterns.savePattern(pattern);
      
      manager.decayScores("some-session-id", 0.9);
      
      const updated = manager.patterns.getPattern(pattern.id);
      expect(updated?.score).toBeLessThan(1.0);
      expect(updated?.score).toBeCloseTo(0.9);
    });

    it("does not decay patterns that were recently retrieved", () => {
      const pattern = createTestPattern({ 
        score: 1.0, 
        retrievalCount: 5,
        lastRetrieved: Date.now(),
      });
      manager.patterns.savePattern(pattern);
      
      manager.decayScores("some-session-id", 0.9);
      
      const updated = manager.patterns.getPattern(pattern.id);
      expect(updated?.score).toBe(1.0);
    });

    it("applies minimum score floor", () => {
      const pattern = createTestPattern({ score: 0.15, retrievalCount: 0 });
      manager.patterns.savePattern(pattern);
      
      manager.decayScores("some-session-id", 0.9, 0.1);
      
      const updated = manager.patterns.getPattern(pattern.id);
      expect(updated?.score).toBeGreaterThanOrEqual(0.1);
    });
  });

  describe("pruneStale", () => {
    it("removes old snapshots", () => {
      const oldSnapshot = createTestSnapshot({
        timestamp: Date.now() - (10 * 24 * 60 * 60 * 1000),
      });
      const recentSnapshot = createTestSnapshot({
        timestamp: Date.now() - (2 * 24 * 60 * 60 * 1000),
      });
      
      manager.snapshots.saveSnapshot(oldSnapshot);
      manager.snapshots.saveSnapshot(recentSnapshot);
      
      const result = manager.pruneStale({ maxSnapshotAgeDays: 7 });
      
      expect(result.snapshotsDeleted).toBe(1);
      expect(manager.snapshots.getSnapshot(oldSnapshot.sessionId)).toBeNull();
      expect(manager.snapshots.getSnapshot(recentSnapshot.sessionId)).not.toBeNull();
    });

    it("removes old low-score patterns", () => {
      const oldLowScore = createTestPattern({
        score: 0.2,
        createdAt: Date.now() - (100 * 24 * 60 * 60 * 1000),
        updatedAt: Date.now() - (100 * 24 * 60 * 60 * 1000),
      });
      const oldHighScore = createTestPattern({
        score: 0.8,
        createdAt: Date.now() - (100 * 24 * 60 * 60 * 1000),
        updatedAt: Date.now() - (100 * 24 * 60 * 60 * 1000),
      });
      const recentLowScore = createTestPattern({
        score: 0.2,
        createdAt: Date.now() - (10 * 24 * 60 * 60 * 1000),
        updatedAt: Date.now() - (10 * 24 * 60 * 60 * 1000),
      });
      
      manager.patterns.savePattern(oldLowScore);
      manager.patterns.savePattern(oldHighScore);
      manager.patterns.savePattern(recentLowScore);
      
      const result = manager.pruneStale({ 
        maxPatternAgeDays: 90,
        minScoreThreshold: 0.5,
      });
      
      expect(result.patternsDeleted).toBe(1);
      expect(manager.patterns.getPattern(oldLowScore.id)).toBeNull();
      expect(manager.patterns.getPattern(oldHighScore.id)).not.toBeNull();
      expect(manager.patterns.getPattern(recentLowScore.id)).not.toBeNull();
    });
  });

  describe("getStorageStats", () => {
    it("returns counts for snapshots and patterns", () => {
      manager.snapshots.saveSnapshot(createTestSnapshot());
      manager.snapshots.saveSnapshot(createTestSnapshot());
      manager.patterns.savePattern(createTestPattern());
      manager.patterns.savePattern(createTestPattern());
      manager.patterns.savePattern(createTestPattern());
      
      const stats = manager.getStorageStats();
      
      expect(stats.snapshotCount).toBe(2);
      expect(stats.patternCount).toBe(3);
    });

    it("returns timestamp ranges", () => {
      const now = Date.now();
      manager.snapshots.saveSnapshot(createTestSnapshot({ timestamp: now - 2000 }));
      manager.snapshots.saveSnapshot(createTestSnapshot({ timestamp: now }));
      
      const stats = manager.getStorageStats();
      
      expect(stats.oldestSnapshot).toBe(now - 2000);
      expect(stats.newestSnapshot).toBe(now);
    });

    it("returns null timestamps when empty", () => {
      const stats = manager.getStorageStats();
      
      expect(stats.snapshotCount).toBe(0);
      expect(stats.patternCount).toBe(0);
      expect(stats.oldestSnapshot).toBeNull();
      expect(stats.newestSnapshot).toBeNull();
    });

    it("returns database size", () => {
      manager.snapshots.saveSnapshot(createTestSnapshot());
      manager.patterns.savePattern(createTestPattern());
      
      const stats = manager.getStorageStats();
      
      expect(stats.totalSizeBytes).toBeGreaterThan(0);
    });
  });

  describe("boostScore", () => {
    it("increases score when pattern is retrieved", () => {
      const pattern = createTestPattern({ score: 0.5 });
      manager.patterns.savePattern(pattern);
      
      manager.boostScore(pattern.id, 0.1);
      
      const updated = manager.patterns.getPattern(pattern.id);
      expect(updated?.score).toBeCloseTo(0.6);
    });

    it("caps score at maximum of 1.0", () => {
      const pattern = createTestPattern({ score: 0.95 });
      manager.patterns.savePattern(pattern);
      
      manager.boostScore(pattern.id, 0.1);
      
      const updated = manager.patterns.getPattern(pattern.id);
      expect(updated?.score).toBe(1.0);
    });
  });
});
