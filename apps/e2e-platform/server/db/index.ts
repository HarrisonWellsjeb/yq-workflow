import Database from 'better-sqlite3';
import type { Database as DBType } from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { runMigrations } from './schema';

export interface DbHandle {
  db: DBType;
  close: () => void;
}

/**
 * Open (or create) a SQLite database and run migrations.
 */
export const createDb = (dbPath: string): DbHandle => {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  runMigrations(db);
  return { db, close: () => db.close() };
};
