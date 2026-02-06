import { Database } from "bun:sqlite";
import type { Snapshot } from "../types.js";

export interface SnapshotStats {
  count: number;
  oldestTimestamp: number | null;
  newestTimestamp: number | null;
}

export class SnapshotStore {
  private db: Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL");
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS snapshots (
        session_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        id TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        data TEXT NOT NULL
      )
    `);
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_snapshots_project ON snapshots(project_id)`);
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_snapshots_timestamp ON snapshots(timestamp)`);
  }

  saveSnapshot(snapshot: Snapshot): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO snapshots (session_id, project_id, id, timestamp, data)
      VALUES (?1, ?2, ?3, ?4, ?5)
    `);
    
    stmt.run(
      snapshot.sessionId,
      snapshot.projectId,
      snapshot.id,
      snapshot.timestamp,
      JSON.stringify(snapshot)
    );
  }

  getSnapshot(sessionId: string): Snapshot | null {
    const stmt = this.db.prepare(`
      SELECT data FROM snapshots WHERE session_id = ?1
    `);
    
    const row = stmt.get(sessionId) as { data: string } | null;
    if (!row) return null;
    
    return JSON.parse(row.data) as Snapshot;
  }

  listSnapshots(projectId: string, limit = 100): Snapshot[] {
    const stmt = this.db.prepare(`
      SELECT data FROM snapshots 
      WHERE project_id = ?1
      ORDER BY timestamp DESC
      LIMIT ?2
    `);
    
    const rows = stmt.all(projectId, limit) as { data: string }[];
    return rows.map(row => JSON.parse(row.data) as Snapshot);
  }

  deleteSnapshot(sessionId: string): boolean {
    const stmt = this.db.prepare(`
      DELETE FROM snapshots WHERE session_id = ?1
    `);
    
    const result = stmt.run(sessionId);
    return result.changes > 0;
  }

  deleteOldSnapshots(maxAgeDays: number): number {
    const cutoff = Date.now() - (maxAgeDays * 24 * 60 * 60 * 1000);
    
    const stmt = this.db.prepare(`
      DELETE FROM snapshots WHERE timestamp < ?1
    `);
    
    const result = stmt.run(cutoff);
    return result.changes;
  }

  getStats(): SnapshotStats {
    const countStmt = this.db.prepare(`SELECT COUNT(*) as count FROM snapshots`);
    const countRow = countStmt.get() as { count: number };
    
    const timestampStmt = this.db.prepare(`
      SELECT MIN(timestamp) as oldest, MAX(timestamp) as newest FROM snapshots
    `);
    const timestampRow = timestampStmt.get() as { oldest: number | null; newest: number | null };
    
    return {
      count: countRow.count,
      oldestTimestamp: timestampRow.oldest,
      newestTimestamp: timestampRow.newest,
    };
  }

  close(): void {
    this.db.close();
  }
}
