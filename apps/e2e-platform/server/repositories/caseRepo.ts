import type { Database } from 'better-sqlite3'
import type { TestCase, TestStep } from '../../shared/types'
import { randomUUID } from 'node:crypto'

interface CaseRow {
  id: string
  name: string
  description: string | null
  target_url: string
  login_required: number
  login_steps: string | null
  steps: string
  tags: string
  status: string
  created_at: string
  updated_at: string
}

const rowToCase = (row: CaseRow): TestCase => ({
  id: row.id,
  name: row.name,
  description: row.description ?? undefined,
  targetUrl: row.target_url,
  loginRequired: row.login_required === 1,
  loginSteps: row.login_steps ? (JSON.parse(row.login_steps) as TestStep[]) : undefined,
  steps: JSON.parse(row.steps) as TestStep[],
  tags: JSON.parse(row.tags) as string[],
  status: row.status as TestCase['status'],
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export interface CaseFilters {
  tag?: string
  status?: string
  search?: string
}

/**
 * Case CRUD repository backed by SQLite.
 */
export const createCaseRepo = (db: Database) => ({
  list(filters: CaseFilters = {}): TestCase[] {
    let sql = 'SELECT * FROM test_cases WHERE 1=1'
    const params: string[] = []
    if (filters.status && filters.status !== 'all') {
      sql += ' AND status = ?'
      params.push(filters.status)
    }
    if (filters.tag) {
      sql += ' AND tags LIKE ?'
      params.push(`%"${filters.tag}"%`)
    }
    if (filters.search) {
      sql += ' AND (name LIKE ? OR description LIKE ?)'
      params.push(`%${filters.search}%`, `%${filters.search}%`)
    }
    sql += ' ORDER BY updated_at DESC'
    return (db.prepare(sql).all(...params) as CaseRow[]).map(rowToCase)
  },

  getById(id: string): TestCase | undefined {
    const row = db.prepare('SELECT * FROM test_cases WHERE id = ?').get(id) as CaseRow | undefined
    return row ? rowToCase(row) : undefined
  },

  create(data: Omit<TestCase, 'id' | 'createdAt' | 'updatedAt'>): TestCase {
    const id = randomUUID()
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO test_cases (id, name, description, target_url, login_required, login_steps, steps, tags, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      data.name,
      data.description ?? null,
      data.targetUrl,
      data.loginRequired ? 1 : 0,
      data.loginSteps ? JSON.stringify(data.loginSteps) : null,
      JSON.stringify(data.steps),
      JSON.stringify(data.tags),
      data.status ?? 'draft',
      now,
      now,
    )
    return this.getById(id)!
  },

  update(id: string, data: Partial<Omit<TestCase, 'id' | 'createdAt'>>): TestCase | undefined {
    const existing = this.getById(id)
    if (!existing) return undefined
    const updated: TestCase = { ...existing, ...data, id, updatedAt: new Date().toISOString() }
    db.prepare(
      `UPDATE test_cases SET name = ?, description = ?, target_url = ?, login_required = ?, login_steps = ?, steps = ?, tags = ?, status = ?, updated_at = ? WHERE id = ?`,
    ).run(
      updated.name,
      updated.description ?? null,
      updated.targetUrl,
      updated.loginRequired ? 1 : 0,
      updated.loginSteps ? JSON.stringify(updated.loginSteps) : null,
      JSON.stringify(updated.steps),
      JSON.stringify(updated.tags),
      updated.status,
      updated.updatedAt,
      id,
    )
    return this.getById(id)
  },

  delete(id: string): boolean {
    return db.prepare('DELETE FROM test_cases WHERE id = ?').run(id).changes > 0
  },
})
