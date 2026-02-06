import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, unlinkSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import type { Snapshot } from "../../src/types.js";
import { SnapshotStore } from "../../src/store/snapshot.js";

function getUniqueDbPath(): string {
  const dir = join(tmpdir(), "opencode-continuity-test");
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  return join(dir, `test-${randomUUID()}.db`);
}

function createTestSnapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  const now = Date.now();
  return {
    id: `snap-${now}-${randomUUID().slice(0, 8)}`,
    sessionId: "test-session-1",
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
    todos: [
      { id: "todo-1", content: "Implement feature X", status: "in_progress", priority: "high" },
      { id: "todo-2", content: "Write tests", status: "pending", priority: "medium" },
    ],
    decisions: [
      { id: "dec-1", content: "Use SQLite for storage", context: "Local-first architecture", confidence: 0.9 },
    ],
    constraints: [
      { id: "con-1", content: "Must work offline", type: "must", source: "user" },
      { id: "con-2", content: "Avoid global state", type: "must_not", source: "inferred" },
    ],
    exploredFiles: ["/src/index.ts", "/src/config.ts"],
    failedApproaches: [
      { id: "fail-1", approach: "Redis for storage", error: "Requires external service", timestamp: now - 60000 },
    ],
    ...overrides,
  };
}

describe("SnapshotStore", () => {
  let store: SnapshotStore;
  let dbPath: string;

  beforeEach(() => {
    dbPath = getUniqueDbPath();
    store = new SnapshotStore(dbPath);
  });

  afterEach(() => {
    store.close();
    if (existsSync(dbPath)) {
      unlinkSync(dbPath);
    }
    const walPath = `${dbPath}-wal`;
    const shmPath = `${dbPath}-shm`;
    if (existsSync(walPath)) unlinkSync(walPath);
    if (existsSync(shmPath)) unlinkSync(shmPath);
  });

  describe("saveSnapshot", () => {
    it("stores structured state with session ID", () => {
      const snapshot = createTestSnapshot();
      
      store.saveSnapshot(snapshot);
      const retrieved = store.getSnapshot(snapshot.sessionId);
      
      expect(retrieved).not.toBeNull();
      expect(retrieved?.sessionId).toBe(snapshot.sessionId);
      expect(retrieved?.projectId).toBe(snapshot.projectId);
    });

    it("includes todos, decisions, constraints, exploredFiles, failedApproaches", () => {
      const snapshot = createTestSnapshot();
      
      store.saveSnapshot(snapshot);
      const retrieved = store.getSnapshot(snapshot.sessionId);
      
      expect(retrieved?.todos).toHaveLength(2);
      expect(retrieved?.todos[0].content).toBe("Implement feature X");
      expect(retrieved?.decisions).toHaveLength(1);
      expect(retrieved?.decisions[0].content).toBe("Use SQLite for storage");
      expect(retrieved?.constraints).toHaveLength(2);
      expect(retrieved?.constraints[0].type).toBe("must");
      expect(retrieved?.exploredFiles).toContain("/src/index.ts");
      expect(retrieved?.failedApproaches).toHaveLength(1);
      expect(retrieved?.failedApproaches[0].approach).toBe("Redis for storage");
    });

    it("overwrites previous snapshot for same session", () => {
      const snapshot1 = createTestSnapshot({
        todos: [{ id: "todo-1", content: "First task", status: "pending", priority: "high" }],
      });
      
      store.saveSnapshot(snapshot1);
      
      const snapshot2 = createTestSnapshot({
        sessionId: snapshot1.sessionId,
        todos: [{ id: "todo-2", content: "Updated task", status: "completed", priority: "low" }],
      });
      
      store.saveSnapshot(snapshot2);
      
      const retrieved = store.getSnapshot(snapshot1.sessionId);
      expect(retrieved?.todos).toHaveLength(1);
      expect(retrieved?.todos[0].content).toBe("Updated task");
    });

    it("preserves tokenUsage data", () => {
      const snapshot = createTestSnapshot({
        tokenUsage: {
          input: 10000,
          output: 5000,
          cacheRead: 2000,
          cacheWrite: 1000,
          total: 18000,
          limit: 200000,
          ratio: 0.09,
        },
      });
      
      store.saveSnapshot(snapshot);
      const retrieved = store.getSnapshot(snapshot.sessionId);
      
      expect(retrieved?.tokenUsage.input).toBe(10000);
      expect(retrieved?.tokenUsage.output).toBe(5000);
      expect(retrieved?.tokenUsage.ratio).toBeCloseTo(0.09);
    });
  });

  describe("getSnapshot", () => {
    it("retrieves latest snapshot by session ID", () => {
      const snapshot = createTestSnapshot();
      store.saveSnapshot(snapshot);
      
      const retrieved = store.getSnapshot(snapshot.sessionId);
      
      expect(retrieved).not.toBeNull();
      expect(retrieved?.id).toBe(snapshot.id);
      expect(retrieved?.timestamp).toBe(snapshot.timestamp);
    });

    it("returns null for non-existent session", () => {
      const retrieved = store.getSnapshot("non-existent-session");
      
      expect(retrieved).toBeNull();
    });

    it("returns the most recent snapshot when multiple exist for different sessions", () => {
      const older = createTestSnapshot({ sessionId: "session-old", timestamp: Date.now() - 10000 });
      const newer = createTestSnapshot({ sessionId: "session-new", timestamp: Date.now() });
      
      store.saveSnapshot(older);
      store.saveSnapshot(newer);
      
      const retrievedOlder = store.getSnapshot("session-old");
      const retrievedNewer = store.getSnapshot("session-new");
      
      expect(retrievedOlder?.sessionId).toBe("session-old");
      expect(retrievedNewer?.sessionId).toBe("session-new");
    });
  });

  describe("listSnapshots", () => {
    it("returns recent snapshots for project", () => {
      const projectId = "/test/project";
      const snapshot1 = createTestSnapshot({ projectId, sessionId: "s1" });
      const snapshot2 = createTestSnapshot({ projectId, sessionId: "s2" });
      const otherProject = createTestSnapshot({ projectId: "/other/project", sessionId: "s3" });
      
      store.saveSnapshot(snapshot1);
      store.saveSnapshot(snapshot2);
      store.saveSnapshot(otherProject);
      
      const snapshots = store.listSnapshots(projectId);
      
      expect(snapshots).toHaveLength(2);
      expect(snapshots.every(s => s.projectId === projectId)).toBe(true);
    });

    it("respects limit parameter", () => {
      const projectId = "/test/project";
      for (let i = 0; i < 10; i++) {
        store.saveSnapshot(createTestSnapshot({ 
          projectId, 
          sessionId: `session-${i}`,
          timestamp: Date.now() + i,
        }));
      }
      
      const limited = store.listSnapshots(projectId, 5);
      
      expect(limited).toHaveLength(5);
    });

    it("orders by timestamp descending", () => {
      const projectId = "/test/project";
      const now = Date.now();
      
      store.saveSnapshot(createTestSnapshot({ projectId, sessionId: "s2", timestamp: now - 1000 }));
      store.saveSnapshot(createTestSnapshot({ projectId, sessionId: "s1", timestamp: now - 2000 }));
      store.saveSnapshot(createTestSnapshot({ projectId, sessionId: "s3", timestamp: now }));
      
      const snapshots = store.listSnapshots(projectId);
      
      expect(snapshots[0].sessionId).toBe("s3");
      expect(snapshots[1].sessionId).toBe("s2");
      expect(snapshots[2].sessionId).toBe("s1");
    });

    it("returns empty array when no snapshots exist for project", () => {
      const snapshots = store.listSnapshots("/nonexistent/project");
      
      expect(snapshots).toEqual([]);
    });
  });

  describe("deleteSnapshot", () => {
    it("removes snapshot by session ID", () => {
      const snapshot = createTestSnapshot();
      store.saveSnapshot(snapshot);
      
      const deleted = store.deleteSnapshot(snapshot.sessionId);
      
      expect(deleted).toBe(true);
      expect(store.getSnapshot(snapshot.sessionId)).toBeNull();
    });

    it("returns false for non-existent session", () => {
      const deleted = store.deleteSnapshot("non-existent");
      
      expect(deleted).toBe(false);
    });
  });

  describe("deleteOldSnapshots", () => {
    it("removes snapshots older than specified days", () => {
      const now = Date.now();
      const oldSnapshot = createTestSnapshot({
        sessionId: "old-session",
        timestamp: now - (8 * 24 * 60 * 60 * 1000),
      });
      const recentSnapshot = createTestSnapshot({
        sessionId: "recent-session",
        timestamp: now - (2 * 24 * 60 * 60 * 1000),
      });
      
      store.saveSnapshot(oldSnapshot);
      store.saveSnapshot(recentSnapshot);
      
      const deleted = store.deleteOldSnapshots(7);
      
      expect(deleted).toBe(1);
      expect(store.getSnapshot("old-session")).toBeNull();
      expect(store.getSnapshot("recent-session")).not.toBeNull();
    });
  });

  describe("getStats", () => {
    it("returns correct snapshot count and timestamps", () => {
      const now = Date.now();
      store.saveSnapshot(createTestSnapshot({ sessionId: "s1", timestamp: now - 2000 }));
      store.saveSnapshot(createTestSnapshot({ sessionId: "s2", timestamp: now - 1000 }));
      store.saveSnapshot(createTestSnapshot({ sessionId: "s3", timestamp: now }));
      
      const stats = store.getStats();
      
      expect(stats.count).toBe(3);
      expect(stats.oldestTimestamp).toBe(now - 2000);
      expect(stats.newestTimestamp).toBe(now);
    });

    it("returns null timestamps when no snapshots exist", () => {
      const stats = store.getStats();
      
      expect(stats.count).toBe(0);
      expect(stats.oldestTimestamp).toBeNull();
      expect(stats.newestTimestamp).toBeNull();
    });
  });
});
