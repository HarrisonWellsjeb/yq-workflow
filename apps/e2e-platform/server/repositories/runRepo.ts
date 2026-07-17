import type { Database } from 'better-sqlite3'
import type { TestRun, CaseRunResult, RunConfig } from '../../shared/types'
import { randomUUID } from 'node:crypto'

interface RunRow {
  id: string
  suite_id: string | null
  case_ids: string
  status: string
  start_time: string
  end_time: string | null
  config: string
  results: string
}

const rowToRun = (row: RunRow): TestRun => ({
  id: row.id,
  suiteId: row.suite_id ?? undefined,
  caseIds: JSON.parse(row.case_ids),
  status: row.status as TestRun['status'],
  startTime: row.start_time,
  endTime: row.end_time ?? undefined,
  config: JSON.parse(row.config) as RunConfig,
  results: JSON.parse(row.results) as CaseRunResult[],
})

/**
 * Run repository backed by SQLite.
 */
export const createRunRepo = (db: Database) => ({
  list(): TestRun[] {
    return (db.prepare('SELECT * FROM test_runs ORDER BY start_time DESC').all() as RunRow[]).map(
      rowToRun,
    )
  },

  getById(id: string): TestRun | undefined {
    const row = db.prepare('SELECT * FROM test_runs WHERE id = ?').get(id) as RunRow | undefined
    return row ? rowToRun(row) : undefined
  },

  create(data: { caseIds: string[]; config: RunConfig; suiteId?: string }): TestRun {
    const id = randomUUID()
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO test_runs (id, suite_id, case_ids, status, start_time, end_time, config, results) VALUES (?, ?, ?, 'pending', ?, NULL, ?, '[]')`,
    ).run(id, data.suiteId ?? null, JSON.stringify(data.caseIds), now, JSON.stringify(data.config))
    return this.getById(id)!
  },

  updateStatus(id: string, status: TestRun['status'], results?: CaseRunResult[]): void {
    if (results) {
      const endTime =
        status === 'completed' || status === 'failed' ? new Date().toISOString() : null
      db.prepare(
        'UPDATE test_runs SET status = ?, results = ?, end_time = COALESCE(?, end_time) WHERE id = ?',
      ).run(status, JSON.stringify(results), endTime, id)
    } else {
      db.prepare('UPDATE test_runs SET status = ? WHERE id = ?').run(status, id)
    }
  },

  appendResult(id: string, result: CaseRunResult): TestRun | undefined {
    const run = this.getById(id)
    if (!run) return undefined
    run.results.push(result)
    db.prepare('UPDATE test_runs SET results = ? WHERE id = ?').run(JSON.stringify(run.results), id)
    return this.getById(id)
  },
})
