import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import type { TestStep, StepRunResult, CaseRunResult } from '../shared/types'
import { aggregateStepResults } from '../server/services/runner'

test('aggregateStepResults pads skipped steps after a failure', () => {
  const steps: TestStep[] = [
    { id: 's1', type: 'wait', durationMs: 1 },
    { id: 's2', type: 'wait', durationMs: 1 },
    { id: 's3', type: 'wait', durationMs: 1 },
  ]
  const executed: StepRunResult[] = [
    { stepId: 's1', status: 'passed' },
    { stepId: 's2', status: 'failed', errorMessage: 'boom' },
  ]
  const result = aggregateStepResults(executed, steps)
  assert.equal(result.length, 3)
  assert.equal(result[2]!.status, 'skipped')
  assert.equal(result[2]!.stepId, 's3')
})

test('aggregateStepResults returns inputs unchanged when all steps ran', () => {
  const steps: TestStep[] = [{ id: 's1', type: 'navigate', url: 'https://x.com' }]
  const executed: StepRunResult[] = [{ stepId: 's1', status: 'passed' }]
  const result = aggregateStepResults(executed, steps)
  assert.equal(result.length, 1)
  assert.equal(result[0]!.status, 'passed')
})

test('aggregateStepResults does not mutate the original executed array', () => {
  const steps: TestStep[] = [
    { id: 's1', type: 'wait', durationMs: 1 },
    { id: 's2', type: 'wait', durationMs: 1 },
  ]
  const executed: StepRunResult[] = [{ stepId: 's1', status: 'passed' }]
  aggregateStepResults(executed, steps)
  assert.equal(executed.length, 1, 'source array must remain untouched')
})

// Mirror the final CaseRunResult shaping done inside runCase() — verifies the
// aggregation contract without launching a browser.
const buildCaseResult = (
  executed: StepRunResult[],
  allSteps: TestStep[],
  caseId: string,
  caseName: string,
  durationMs = 100,
  errorMessage?: string,
): CaseRunResult => {
  const caseFailed = executed.some((r) => r.status === 'failed')
  return {
    caseId,
    caseName,
    status: caseFailed ? 'failed' : 'passed',
    durationMs,
    stepResults: aggregateStepResults(executed, allSteps),
    errorMessage,
  }
}

test('buildCaseResult marks passed when every step passes', () => {
  const steps: TestStep[] = [{ id: 's1', type: 'navigate', url: 'https://x.com' }]
  const result = buildCaseResult([{ stepId: 's1', status: 'passed' }], steps, 'c1', 'T')
  assert.equal(result.status, 'passed')
  assert.equal(result.errorMessage, undefined)
})

test('buildCaseResult marks failed and carries errorMessage', () => {
  const steps: TestStep[] = [
    { id: 's1', type: 'wait', durationMs: 1 },
    { id: 's2', type: 'wait', durationMs: 1 },
    { id: 's3', type: 'wait', durationMs: 1 },
  ]
  const result = buildCaseResult(
    [
      { stepId: 's1', status: 'passed' },
      { stepId: 's2', status: 'failed', errorMessage: 'err' },
    ],
    steps,
    'c1',
    'T',
    42,
    'err',
  )
  assert.equal(result.status, 'failed')
  assert.equal(result.durationMs, 42)
  assert.equal(result.errorMessage, 'err')
  assert.equal(result.stepResults.length, 3)
  assert.equal(result.stepResults[2]!.status, 'skipped')
})
