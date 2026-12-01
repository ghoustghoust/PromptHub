import type Database from "./adapter";
import type {
  BuiltinContentKind,
  BuiltinInstallRecord,
} from "@prompthub/shared/types";

/**
 * Tracks which built-in package version was installed into user data and the
 * hash the app wrote, so a user-modified copy is never overwritten silently.
 */
export const BUILTIN_CONTENT_SCHEMA = `
CREATE TABLE IF NOT EXISTS builtin_content_installs (
  key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  version TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  target_path TEXT NOT NULL,
  target_hash TEXT NOT NULL,
  pack_id TEXT,
  installed_at INTEGER NOT NULL
);
`;

export function migrateBuiltinContent(db: Database.Database): void {
  db.exec(BUILTIN_CONTENT_SCHEMA);
}

interface InstallRow {
  key: string;
  kind: string;
  version: string;
  source_hash: string;
  target_path: string;
  target_hash: string;
  pack_id: string | null;
  installed_at: number;
}

function toRecord(row: InstallRow): BuiltinInstallRecord {
  return {
    key: row.key,
    kind: row.kind as BuiltinContentKind,
    version: row.version,
    sourceHash: row.source_hash,
    targetPath: row.target_path,
    targetHash: row.target_hash,
    packId: row.pack_id,
    installedAt: row.installed_at,
  };
}

export class BuiltinContentDB {
  constructor(private readonly db: Database.Database) {}

  get(key: string): BuiltinInstallRecord | null {
    const row = this.db
      .prepare("SELECT * FROM builtin_content_installs WHERE key = ?")
      .get(key) as InstallRow | undefined;
    return row ? toRecord(row) : null;
  }

  list(): BuiltinInstallRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM builtin_content_installs ORDER BY key")
      .all() as InstallRow[];
    return rows.map(toRecord);
  }

  upsert(record: BuiltinInstallRecord): void {
    this.db.prepare(
      `INSERT INTO builtin_content_installs (
         key, kind, version, source_hash, target_path, target_hash, pack_id, installed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         kind = excluded.kind,
         version = excluded.version,
         source_hash = excluded.source_hash,
         target_path = excluded.target_path,
         target_hash = excluded.target_hash,
         pack_id = excluded.pack_id,
         installed_at = excluded.installed_at`,
    ).run(
      record.key,
      record.kind,
      record.version,
      record.sourceHash,
      record.targetPath,
      record.targetHash,
      record.packId,
      record.installedAt,
    );
  }

  remove(key: string): boolean {
    const result = this.db
      .prepare("DELETE FROM builtin_content_installs WHERE key = ?")
      .run(key);
    return Number(result.changes ?? 0) > 0;
  }
}