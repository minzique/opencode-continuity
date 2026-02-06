import { statSync } from "node:fs";
import type { StorageStats } from "../types.js";
import { SnapshotStore } from "./snapshot.js";
import { PatternStore } from "./pattern.js";

export interface PruneOptions {
  maxSnapshotAgeDays?: number;
  maxPatternAgeDays?: number;
  minScoreThreshold?: number;
}

export interface PruneResult {
  snapshotsDeleted: number;
  patternsDeleted: number;
}

const RECENT_RETRIEVAL_THRESHOLD_MS = 24 * 60 * 60 * 1000;

export class MemoryManager {
  public readonly snapshots: SnapshotStore;
  public readonly patterns: PatternStore;
  private dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    this.snapshots = new SnapshotStore(dbPath);
    this.patterns = new PatternStore(dbPath);
  }

  decayScores(sessionId: string, decayFactor: number, minScore = 0.1): void {
    const recentThreshold = Date.now() - RECENT_RETRIEVAL_THRESHOLD_MS;
    
    const stats = this.patterns.getStats();
    if (stats.count === 0) return;

    const allPatterns = this.getAllPatterns();
    
    for (const pattern of allPatterns) {
      const wasRecentlyRetrieved = pattern.lastRetrieved >= recentThreshold;
      
      if (!wasRecentlyRetrieved) {
        const newScore = Math.max(pattern.score * decayFactor, minScore);
        this.updatePatternScore(pattern.id, newScore);
      }
    }
  }

  private getAllPatterns() {
    return this.patterns.listAllPatterns();
  }

  private updatePatternScore(id: string, score: number): void {
    const pattern = this.patterns.getPattern(id);
    if (pattern) {
      pattern.score = score;
      pattern.updatedAt = Date.now();
      this.patterns.savePattern(pattern);
    }
  }

  boostScore(patternId: string, boostAmount: number): void {
    const pattern = this.patterns.getPattern(patternId);
    if (pattern) {
      pattern.score = Math.min(pattern.score + boostAmount, 1.0);
      pattern.updatedAt = Date.now();
      this.patterns.savePattern(pattern);
      this.patterns.incrementRetrievalCount(patternId);
    }
  }

  pruneStale(options: PruneOptions = {}): PruneResult {
    const { 
      maxSnapshotAgeDays = 7, 
      maxPatternAgeDays = 90,
      minScoreThreshold = 0.3,
    } = options;

    const snapshotsDeleted = this.snapshots.deleteOldSnapshots(maxSnapshotAgeDays);
    const patternsDeleted = this.pruneOldLowScorePatterns(maxPatternAgeDays, minScoreThreshold);

    return { snapshotsDeleted, patternsDeleted };
  }

  private pruneOldLowScorePatterns(maxAgeDays: number, minScore: number): number {
    const cutoff = Date.now() - (maxAgeDays * 24 * 60 * 60 * 1000);
    const allPatterns = this.getAllPatterns();
    
    let deleted = 0;
    for (const pattern of allPatterns) {
      const isOld = pattern.updatedAt < cutoff;
      const isLowScore = pattern.score < minScore;
      
      if (isOld && isLowScore) {
        if (this.patterns.deletePattern(pattern.id)) {
          deleted++;
        }
      }
    }
    
    return deleted;
  }

  getStorageStats(): StorageStats {
    const snapshotStats = this.snapshots.getStats();
    const patternStats = this.patterns.getStats();
    
    let totalSizeBytes = 0;
    try {
      const stat = statSync(this.dbPath);
      totalSizeBytes = stat.size;
    } catch {
      totalSizeBytes = 0;
    }

    return {
      snapshotCount: snapshotStats.count,
      patternCount: patternStats.count,
      totalSizeBytes,
      oldestSnapshot: snapshotStats.oldestTimestamp,
      newestSnapshot: snapshotStats.newestTimestamp,
    };
  }

  close(): void {
    this.snapshots.close();
    this.patterns.close();
  }
}
