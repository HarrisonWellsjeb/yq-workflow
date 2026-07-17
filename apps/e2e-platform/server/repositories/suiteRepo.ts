import type { Database } from 'better-sqlite3'
import type { TestSuite } from '../../shared/types'
import { randomUUID } from 'node:crypto'

interface SuiteRow {
  id: string
  name: string
  description: string | null
  case_ids: string
  created_at: string
  updated_at: string
}

const rowToSuite = (row: SuiteRow): TestSuite => ({
  id: row.id,
  name: row.name,
  description: row.description ?? undefined,
  caseIds: JSON.parse(row.case_ids) as string[],
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

/**
 * Suite CRUD repository backed by SQLite.
 */
export const createSuiteRepo = (db: Database) => ({
  list(): TestSuite[] {
    return (
      db.prepare('SELECT * FROM test_suites ORDER BY updated_at DESC').all() as SuiteRow[]
    ).map(rowToSuite)
  },

  getById(id: string): TestSuite | undefined {
    const row = db.prepare('SELECT * FROM test_suites WHERE id = ?').get(id) as SuiteRow | undefined
    return row ? rowToSuite(row) : undefined
  },

  create(data: Omit<TestSuite, 'id' | 'createdAt' | 'updatedAt'>): TestSuite {
    const id = randomUUID()
    const now = new Date().toISOString()
    db.prepare(
      'INSERT INTO test_suites (id, name, description, case_ids, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, data.name, data.description ?? null, JSON.stringify(data.caseIds), now, now)
    return this.getById(id)!
  },

  update(id: string, data: Partial<Omit<TestSuite, 'id' | 'createdAt'>>): TestSuite | undefined {
    const existing = this.getById(id)
    if (!existing) return undefined
    const updated: TestSuite = { ...existing, ...data, id, updatedAt: new Date().toISOString() }
    db.prepare(
      'UPDATE test_suites SET name = ?, description = ?, case_ids = ?, updated_at = ? WHERE id = ?',
    ).run(
      updated.name,
      updated.description ?? null,
      JSON.stringify(updated.caseIds),
      updated.updatedAt,
      id,
    )
    return this.getById(id)
  },

  delete(id: string): boolean {
    return db.prepare('DELETE FROM test_suites WHERE id = ?').run(id).changes > 0
  },
})
