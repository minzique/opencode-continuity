/**
 * Core types for the context continuity system
 */

/** A structured snapshot of session state captured before compaction */
export interface Snapshot {
  id: string;
  sessionId: string;
  projectId: string;
  timestamp: number;
  tokenUsage: TokenUsage;
  todos: TodoItem[];
  decisions: Decision[];
  constraints: Constraint[];
  exploredFiles: string[];
  failedApproaches: FailedApproach[];
}

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  limit: number;
  ratio: number;
}

export interface TodoItem {
  id: string;
  content: string;
  status: "pending" | "in_progress" | "completed" | "cancelled";
  priority: "high" | "medium" | "low";
}

export interface Decision {
  id: string;
  content: string;
  context: string;
  confidence: number;
}

export interface Constraint {
  id: string;
  content: string;
  type: "must" | "must_not" | "prefer" | "avoid";
  source: "user" | "inferred";
}

export interface FailedApproach {
  id: string;
  approach: string;
  error: string;
  timestamp: number;
}

/** A learned pattern stored in long-term memory */
export interface Pattern {
  id: string;
  content: string;
  embedding: number[];
  type: PatternType;
  scope: "user" | "project";
  projectId?: string;
  score: number;
  retrievalCount: number;
  lastRetrieved: number;
  createdAt: number;
  updatedAt: number;
  metadata: Record<string, unknown>;
}

export type PatternType =
  | "preference"
  | "convention"
  | "constraint"
  | "decision"
  | "architecture"
  | "error-solution";

/** A context pack assembled for injection */
export interface ContextPack {
  constraints: Constraint[];
  activeTodos: TodoItem[];
  relevantPatterns: ScoredPattern[];
  recentDecisions: Decision[];
  totalTokens: number;
}

export interface ScoredPattern {
  pattern: Pattern;
  relevanceScore: number;
  similarityScore: number;
}

/** Quality scoring factors */
export interface ScoringContext {
  query?: string;
  sessionId: string;
  projectId: string;
  currentTime: number;
}

export interface MemoryScore {
  total: number;
  factors: {
    recency: number;
    retrievalFrequency: number;
    confidence: number;
    specificity: number;
    relevance: number;
  };
}

/** Configuration schema */
export interface ContinuityConfig {
  /** Token budget for context injection (default: 4000) */
  tokenBudget: number;
  /** Context usage ratio that triggers snapshot (default: 0.75) */
  compactionThreshold: number;
  /** Minimum time between snapshots in ms (default: 60000) */
  snapshotCooldownMs: number;
  /** Days to keep snapshots (default: 7) */
  maxSnapshotAgeDays: number;
  /** Days to keep patterns (default: 90) */
  maxPatternAgeDays: number;
  /** Cosine similarity threshold for deduplication (default: 0.92) */
  dedupeThreshold: number;
  /** Embedding provider (default: 'local') */
  embeddingProvider: "local" | "openai" | "ollama";
  /** Path to database (default: ~/.opencode/continuity.db) */
  dbPath: string;
}

/** Storage statistics */
export interface StorageStats {
  snapshotCount: number;
  patternCount: number;
  totalSizeBytes: number;
  oldestSnapshot: number | null;
  newestSnapshot: number | null;
}
