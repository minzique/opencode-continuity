import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, unlinkSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import type { Pattern, PatternType } from "../../src/types.js";
import { PatternStore } from "../../src/store/pattern.js";

function getUniqueDbPath(): string {
  const dir = join(tmpdir(), "opencode-continuity-test");
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  return join(dir, `test-pattern-${randomUUID()}.db`);
}

function createTestPattern(overrides: Partial<Pattern> = {}): Pattern {
  const now = Date.now();
  return {
    id: `pat-${randomUUID().slice(0, 8)}`,
    content: "Use SQLite for local storage",
    embedding: new Array(384).fill(0).map(() => Math.random() * 2 - 1),
    type: "decision" as PatternType,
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

function normalizeEmbedding(embedding: number[]): number[] {
  const magnitude = Math.sqrt(embedding.reduce((sum, v) => sum + v * v, 0));
  return embedding.map(v => v / magnitude);
}

function cosineSimilarity(a: number[], b: number[]): number {
  const dotProduct = a.reduce((sum, v, i) => sum + v * b[i], 0);
  const magA = Math.sqrt(a.reduce((sum, v) => sum + v * v, 0));
  const magB = Math.sqrt(b.reduce((sum, v) => sum + v * v, 0));
  return dotProduct / (magA * magB);
}

describe("PatternStore", () => {
  let store: PatternStore;
  let dbPath: string;

  beforeEach(() => {
    dbPath = getUniqueDbPath();
    store = new PatternStore(dbPath);
  });

  afterEach(() => {
    store.close();
    if (existsSync(dbPath)) unlinkSync(dbPath);
    const walPath = `${dbPath}-wal`;
    const shmPath = `${dbPath}-shm`;
    if (existsSync(walPath)) unlinkSync(walPath);
    if (existsSync(shmPath)) unlinkSync(shmPath);
  });

  describe("savePattern", () => {
    it("stores pattern with embedding vector", () => {
      const pattern = createTestPattern();
      
      store.savePattern(pattern);
      const retrieved = store.getPattern(pattern.id);
      
      expect(retrieved).not.toBeNull();
      expect(retrieved?.id).toBe(pattern.id);
      expect(retrieved?.content).toBe(pattern.content);
      expect(retrieved?.type).toBe(pattern.type);
    });

    it("preserves pattern metadata", () => {
      const pattern = createTestPattern({
        metadata: { source: "user_feedback", verified: true },
      });
      
      store.savePattern(pattern);
      const retrieved = store.getPattern(pattern.id);
      
      expect(retrieved?.metadata).toEqual({ source: "user_feedback", verified: true });
    });

    it("updates existing pattern when saving with same ID", () => {
      const pattern = createTestPattern();
      store.savePattern(pattern);
      
      const updated = { ...pattern, content: "Updated content", score: 0.8 };
      store.savePattern(updated);
      
      const retrieved = store.getPattern(pattern.id);
      expect(retrieved?.content).toBe("Updated content");
      expect(retrieved?.score).toBe(0.8);
    });
  });

  describe("searchPatterns", () => {
    it("returns patterns ranked by similarity", () => {
      const baseEmbedding = normalizeEmbedding(new Array(384).fill(0).map(() => Math.random()));
      
      const similar = createTestPattern({
        id: "similar",
        embedding: baseEmbedding,
        content: "Very similar pattern",
      });
      
      const differentEmbedding = normalizeEmbedding(baseEmbedding.map(v => -v));
      const different = createTestPattern({
        id: "different",
        embedding: differentEmbedding,
        content: "Very different pattern",
      });
      
      store.savePattern(similar);
      store.savePattern(different);
      
      const results = store.searchPatterns(baseEmbedding, 10, 0.0);
      
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results[0].pattern.id).toBe("similar");
    });

    it("respects limit parameter", () => {
      for (let i = 0; i < 10; i++) {
        store.savePattern(createTestPattern({ id: `pattern-${i}` }));
      }
      
      const results = store.searchPatterns(
        new Array(384).fill(0.1),
        3,
        0.0
      );
      
      expect(results).toHaveLength(3);
    });

    it("filters by similarity threshold", () => {
      const baseEmbedding = normalizeEmbedding(new Array(384).fill(0.5));
      
      const similar = createTestPattern({
        id: "similar",
        embedding: baseEmbedding,
      });
      
      const differentEmbedding = normalizeEmbedding(new Array(384).fill(0).map((_, i) => i % 2 === 0 ? 0.5 : -0.5));
      const different = createTestPattern({
        id: "different",
        embedding: differentEmbedding,
      });
      
      store.savePattern(similar);
      store.savePattern(different);
      
      const results = store.searchPatterns(baseEmbedding, 10, 0.95);
      
      expect(results.every(r => r.similarityScore >= 0.95)).toBe(true);
    });

    it("filters by project scope", () => {
      const sharedEmbedding = new Array(384).fill(0.5);
      
      store.savePattern(createTestPattern({ 
        id: "project-a", 
        projectId: "/project/a",
        scope: "project",
        embedding: sharedEmbedding,
      }));
      store.savePattern(createTestPattern({ 
        id: "project-b", 
        projectId: "/project/b",
        scope: "project",
        embedding: sharedEmbedding,
      }));
      store.savePattern(createTestPattern({ 
        id: "user-wide", 
        scope: "user",
        projectId: undefined,
        embedding: sharedEmbedding,
      }));
      
      const results = store.searchPatterns(
        sharedEmbedding,
        10,
        0.0,
        { projectId: "/project/a" }
      );
      
      const projectAPatterns = results.filter(r => r.pattern.projectId === "/project/a");
      const userPatterns = results.filter(r => r.pattern.scope === "user");
      
      expect(projectAPatterns.length).toBe(1);
      expect(userPatterns.length).toBe(1);
    });
  });

  describe("deletePattern", () => {
    it("removes pattern by ID", () => {
      const pattern = createTestPattern();
      store.savePattern(pattern);
      
      const deleted = store.deletePattern(pattern.id);
      
      expect(deleted).toBe(true);
      expect(store.getPattern(pattern.id)).toBeNull();
    });

    it("returns false for non-existent pattern", () => {
      const deleted = store.deletePattern("non-existent");
      
      expect(deleted).toBe(false);
    });
  });

  describe("deduplication", () => {
    it("detects near-duplicate patterns (cosine > 0.92)", () => {
      const baseEmbedding = normalizeEmbedding(new Array(384).fill(0.5));
      
      const existing = createTestPattern({
        id: "existing",
        embedding: baseEmbedding,
        content: "Existing pattern",
      });
      store.savePattern(existing);
      
      const duplicate = createTestPattern({
        id: "duplicate",
        embedding: baseEmbedding.map(v => v * 0.99 + 0.01),
        content: "Slightly different content",
      });
      
      const isDuplicate = store.findDuplicate(duplicate.embedding, 0.92);
      
      expect(isDuplicate).not.toBeNull();
      expect(isDuplicate?.id).toBe("existing");
    });

    it("does not flag dissimilar patterns as duplicates", () => {
      const existing = createTestPattern({
        id: "existing",
        embedding: normalizeEmbedding(new Array(384).fill(0.5)),
      });
      store.savePattern(existing);
      
      const differentEmbedding = normalizeEmbedding(new Array(384).fill(0).map((_, i) => i % 2 === 0 ? 0.5 : -0.5));
      
      const isDuplicate = store.findDuplicate(differentEmbedding, 0.92);
      
      expect(isDuplicate).toBeNull();
    });
  });

  describe("incrementRetrievalCount", () => {
    it("increments retrieval count and updates lastRetrieved", () => {
      const pattern = createTestPattern({ retrievalCount: 5 });
      store.savePattern(pattern);
      
      const beforeUpdate = Date.now();
      store.incrementRetrievalCount(pattern.id);
      
      const retrieved = store.getPattern(pattern.id);
      
      expect(retrieved?.retrievalCount).toBe(6);
      expect(retrieved?.lastRetrieved).toBeGreaterThanOrEqual(beforeUpdate);
    });
  });

  describe("getStats", () => {
    it("returns correct pattern count", () => {
      store.savePattern(createTestPattern({ id: "p1" }));
      store.savePattern(createTestPattern({ id: "p2" }));
      store.savePattern(createTestPattern({ id: "p3" }));
      
      const stats = store.getStats();
      
      expect(stats.count).toBe(3);
    });

    it("returns count by type", () => {
      store.savePattern(createTestPattern({ id: "d1", type: "decision" }));
      store.savePattern(createTestPattern({ id: "d2", type: "decision" }));
      store.savePattern(createTestPattern({ id: "c1", type: "constraint" }));
      
      const stats = store.getStats();
      
      expect(stats.byType.decision).toBe(2);
      expect(stats.byType.constraint).toBe(1);
    });
  });
});
