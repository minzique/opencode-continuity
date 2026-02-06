import { Database } from "bun:sqlite";
import * as sqliteVec from "sqlite-vec";
import type { Pattern, PatternType, ScoredPattern } from "../types.js";

export interface PatternStats {
  count: number;
  byType: Partial<Record<PatternType, number>>;
  oldestTimestamp: number | null;
  newestTimestamp: number | null;
}

export interface SearchOptions {
  projectId?: string;
  types?: PatternType[];
}

const EMBEDDING_DIMENSIONS = 384;

export class PatternStore {
  private db: Database;
  private vecEnabled = false;

  constructor(dbPath: string) {
    this.db = new Database(dbPath, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL");
    this.vecEnabled = this.tryLoadVecExtension();
    this.initSchema();
  }

  private tryLoadVecExtension(): boolean {
    try {
      sqliteVec.load(this.db);
      return true;
    } catch {
      return false;
    }
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS patterns (
        id TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        embedding BLOB NOT NULL,
        type TEXT NOT NULL,
        scope TEXT NOT NULL,
        project_id TEXT,
        score REAL NOT NULL,
        retrieval_count INTEGER NOT NULL DEFAULT 0,
        last_retrieved INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        metadata TEXT NOT NULL DEFAULT '{}'
      )
    `);
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_patterns_project ON patterns(project_id)`);
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_patterns_type ON patterns(type)`);
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_patterns_scope ON patterns(scope)`);
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_patterns_score ON patterns(score DESC)`);

    if (this.vecEnabled) {
      this.tryCreateVecTable();
    }
  }

  private tryCreateVecTable(): void {
    try {
      this.db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS vec_patterns USING vec0(
          pattern_id TEXT PRIMARY KEY,
          embedding float[${EMBEDDING_DIMENSIONS}] distance_metric=cosine
        )
      `);
    } catch {
      this.vecEnabled = false;
    }
  }

  savePattern(pattern: Pattern): void {
    const embeddingBlob = new Float32Array(pattern.embedding);
    
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO patterns 
      (id, content, embedding, type, scope, project_id, score, retrieval_count, last_retrieved, created_at, updated_at, metadata)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
    `);
    
    stmt.run(
      pattern.id,
      pattern.content,
      new Uint8Array(embeddingBlob.buffer),
      pattern.type,
      pattern.scope,
      pattern.projectId ?? null,
      pattern.score,
      pattern.retrievalCount,
      pattern.lastRetrieved,
      pattern.createdAt,
      pattern.updatedAt,
      JSON.stringify(pattern.metadata)
    );

    if (this.vecEnabled) {
      this.saveToVecTable(pattern.id, embeddingBlob);
    }
  }

  private saveToVecTable(patternId: string, embeddingBlob: Float32Array): void {
    try {
      const vecStmt = this.db.prepare(`
        INSERT OR REPLACE INTO vec_patterns (pattern_id, embedding)
        VALUES (?1, ?2)
      `);
      vecStmt.run(patternId, new Uint8Array(embeddingBlob.buffer));
    } catch {
      this.vecEnabled = false;
    }
  }

  getPattern(id: string): Pattern | null {
    const stmt = this.db.prepare(`SELECT * FROM patterns WHERE id = ?1`);
    const row = stmt.get(id) as PatternRow | null;
    if (!row) return null;
    return this.rowToPattern(row);
  }

  searchPatterns(
    queryEmbedding: number[],
    limit: number,
    threshold: number,
    options: SearchOptions = {}
  ): ScoredPattern[] {
    if (this.vecEnabled) {
      try {
        return this.searchWithVec(new Float32Array(queryEmbedding), limit, threshold, options);
      } catch {
        this.vecEnabled = false;
      }
    }
    return this.searchManual(queryEmbedding, limit, threshold, options);
  }

  private searchWithVec(
    queryBlob: Float32Array,
    limit: number,
    threshold: number,
    options: SearchOptions
  ): ScoredPattern[] {
    let sql = `
      SELECT 
        p.*,
        v.distance
      FROM vec_patterns v
      JOIN patterns p ON p.id = v.pattern_id
      WHERE v.embedding MATCH ?1
        AND k = ?2
    `;
    
    const params: (Uint8Array | number | string)[] = [
      new Uint8Array(queryBlob.buffer),
      limit * 2,
    ];

    if (options.projectId) {
      sql += ` AND (p.project_id = ?${params.length + 1} OR p.scope = 'user')`;
      params.push(options.projectId);
    }

    if (options.types?.length) {
      const placeholders = options.types.map((_, i) => `?${params.length + i + 1}`).join(", ");
      sql += ` AND p.type IN (${placeholders})`;
      params.push(...options.types);
    }

    sql += ` ORDER BY v.distance LIMIT ?${params.length + 1}`;
    params.push(limit);

    const stmt = this.db.prepare(sql);
    const rows = stmt.all(...params) as (PatternRow & { distance: number })[];

    return rows
      .map(row => {
        const similarity = 1 - row.distance;
        return {
          pattern: this.rowToPattern(row),
          relevanceScore: similarity * row.score,
          similarityScore: similarity,
        };
      })
      .filter(r => r.similarityScore >= threshold);
  }

  private searchManual(
    queryEmbedding: number[],
    limit: number,
    threshold: number,
    options: SearchOptions
  ): ScoredPattern[] {
    let sql = `SELECT * FROM patterns WHERE 1=1`;
    const params: (string | number)[] = [];
    let paramIndex = 1;

    if (options.projectId) {
      sql += ` AND (project_id = ?${paramIndex} OR scope = 'user')`;
      params.push(options.projectId);
      paramIndex++;
    }

    if (options.types?.length) {
      const placeholders = options.types.map(() => `?${paramIndex++}`).join(", ");
      sql += ` AND type IN (${placeholders})`;
      params.push(...options.types);
    }

    const stmt = this.db.prepare(sql);
    const rows = stmt.all(...params) as PatternRow[];

    const results: ScoredPattern[] = rows.map(row => {
      const pattern = this.rowToPattern(row);
      const similarity = this.cosineSimilarity(queryEmbedding, pattern.embedding);
      return {
        pattern,
        relevanceScore: similarity * pattern.score,
        similarityScore: similarity,
      };
    });

    return results
      .filter(r => r.similarityScore >= threshold)
      .sort((a, b) => b.similarityScore - a.similarityScore)
      .slice(0, limit);
  }

  private cosineSimilarity(a: number[], b: number[]): number {
    let dotProduct = 0;
    let magA = 0;
    let magB = 0;
    for (let i = 0; i < a.length; i++) {
      dotProduct += a[i] * b[i];
      magA += a[i] * a[i];
      magB += b[i] * b[i];
    }
    return dotProduct / (Math.sqrt(magA) * Math.sqrt(magB));
  }

  findDuplicate(embedding: number[], threshold: number): Pattern | null {
    const results = this.searchPatterns(embedding, 1, threshold);
    return results.length > 0 ? results[0].pattern : null;
  }

  deletePattern(id: string): boolean {
    const stmt = this.db.prepare(`DELETE FROM patterns WHERE id = ?1`);
    const result = stmt.run(id);
    
    if (this.vecEnabled) {
      this.deleteFromVecTable(id);
    }

    return result.changes > 0;
  }

  private deleteFromVecTable(id: string): void {
    try {
      const vecStmt = this.db.prepare(`DELETE FROM vec_patterns WHERE pattern_id = ?1`);
      vecStmt.run(id);
    } catch {
      this.vecEnabled = false;
    }
  }

  incrementRetrievalCount(id: string): void {
    const now = Date.now();
    const stmt = this.db.prepare(`
      UPDATE patterns 
      SET retrieval_count = retrieval_count + 1, last_retrieved = ?1, updated_at = ?1
      WHERE id = ?2
    `);
    stmt.run(now, id);
  }

  listAllPatterns(limit = 10000): Pattern[] {
    const stmt = this.db.prepare(`SELECT * FROM patterns ORDER BY score DESC LIMIT ?1`);
    const rows = stmt.all(limit) as PatternRow[];
    return rows.map(row => this.rowToPattern(row));
  }

  getStats(): PatternStats {
    const countStmt = this.db.prepare(`SELECT COUNT(*) as count FROM patterns`);
    const countRow = countStmt.get() as { count: number };

    const typeStmt = this.db.prepare(`SELECT type, COUNT(*) as count FROM patterns GROUP BY type`);
    const typeRows = typeStmt.all() as { type: PatternType; count: number }[];
    const byType: Partial<Record<PatternType, number>> = {};
    for (const row of typeRows) {
      byType[row.type] = row.count;
    }

    const timestampStmt = this.db.prepare(`
      SELECT MIN(created_at) as oldest, MAX(created_at) as newest FROM patterns
    `);
    const timestampRow = timestampStmt.get() as { oldest: number | null; newest: number | null };

    return {
      count: countRow.count,
      byType,
      oldestTimestamp: timestampRow.oldest,
      newestTimestamp: timestampRow.newest,
    };
  }

  close(): void {
    this.db.close();
  }

  private rowToPattern(row: PatternRow): Pattern {
    const embeddingBuffer = row.embedding as Uint8Array;
    const embedding = Array.from(new Float32Array(embeddingBuffer.buffer, embeddingBuffer.byteOffset, embeddingBuffer.byteLength / 4));

    return {
      id: row.id,
      content: row.content,
      embedding,
      type: row.type as PatternType,
      scope: row.scope as "user" | "project",
      projectId: row.project_id ?? undefined,
      score: row.score,
      retrievalCount: row.retrieval_count,
      lastRetrieved: row.last_retrieved,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      metadata: JSON.parse(row.metadata),
    };
  }
}

interface PatternRow {
  id: string;
  content: string;
  embedding: Uint8Array;
  type: string;
  scope: string;
  project_id: string | null;
  score: number;
  retrieval_count: number;
  last_retrieved: number;
  created_at: number;
  updated_at: number;
  metadata: string;
}
