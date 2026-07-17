import puppeteer from 'puppeteer'
import type { Browser, Page } from 'puppeteer'
import type {
  TestCase,
  TestStep,
  RunConfig,
  CaseRunResult,
  StepRunResult,
} from '../../shared/types'

export interface RunnerCallbacks {
  onStepStart?: (step: TestStep, index: number, total: number) => void
  onStepEnd?: (step: TestStep, result: StepRunResult) => void
  onCaseEnd?: (result: CaseRunResult) => void
}

/**
 * Map a TestStep to the corresponding Midscene / Puppeteer API call.
 *
 * `agent` is typed loosely because `PuppeteerAgent` is only resolvable via a
 * dynamic `await import('@midscene/web/puppeteer')`, which TS cannot reflect
 * into a static parameter type. The runtime object always exposes the same
 * AI methods (`aiAct`, `aiTap`, `aiInput`, ...) as `PuppeteerAgent`.
 */
async function executeStep(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  agent: any,
  page: Page,
  step: TestStep,
): Promise<string | undefined> {
  switch (step.type) {
    case 'navigate':
      await page.goto(step.url!)
      return undefined
    case 'aiAct':
      await agent.aiAct(step.prompt!)
      return undefined
    case 'aiTap':
      await agent.aiTap(step.target!)
      return undefined
    case 'aiInput':
      await agent.aiInput(step.target!, { value: step.value! })
      return undefined
    case 'aiAssert': {
      const result = await agent.aiAssert(step.assertion!)
      if (result && typeof result === 'object' && 'pass' in result && !result.pass)
        throw new Error(`Assertion failed: ${step.assertion}`)
      return undefined
    }
    case 'aiQuery':
      return JSON.stringify(await agent.aiQuery(step.prompt!))
    case 'aiBoolean': {
      const result = await agent.aiBoolean(step.assertion!)
      if (!result) throw new Error(`Assertion failed: ${step.assertion}`)
      return String(result)
    }
    case 'aiScroll':
      await agent.aiScroll(step.target, { direction: 'down' })
      return undefined
    case 'aiKeyboardPress':
      await agent.aiKeyboardPress(step.target!, { keyName: step.value! })
      return undefined
    case 'aiHover':
      await agent.aiHover(step.target!)
      return undefined
    case 'wait':
      await new Promise((r) => setTimeout(r, step.durationMs ?? 1000))
      return undefined
    default:
      throw new Error(`Unknown step type: ${step.type}`)
  }
}

/**
 * Pad `stepResults` with `skipped` entries for any steps that never executed.
 *
 * Exported so unit tests can verify the aggregation logic without launching a
 * real browser.
 */
export function aggregateStepResults(
  executed: StepRunResult[],
  allSteps: TestStep[],
): StepRunResult[] {
  const padded = [...executed]
  for (let i = padded.length; i < allSteps.length; i++) {
    padded.push({ stepId: allSteps[i]!.id, status: 'skipped' })
  }
  return padded
}

/**
 * Execute a single test case using Midscene + Puppeteer.
 *
 * @param testCase  The case definition (login steps are prepended to main steps).
 * @param config    Run-time config (headless, viewport, ...).
 * @param callbacks Optional progress callbacks for UI streaming.
 * @returns         Aggregated per-case result, including per-step outcomes.
 */
export const runCase = async (
  testCase: TestCase,
  config: RunConfig,
  callbacks: RunnerCallbacks = {},
): Promise<CaseRunResult> => {
  const { PuppeteerAgent } = await import('@midscene/web/puppeteer')
  const browser: Browser = await puppeteer.launch({
    headless: config.headless,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  })
  const page = await browser.newPage()
  await page.setViewport({
    width: config.viewport.width,
    height: config.viewport.height,
    deviceScaleFactor: 1,
  })

  const reportFileName = `report-${testCase.id}-${Date.now()}`
  const agent = new PuppeteerAgent(page, { generateReport: true, reportFileName })

  const allSteps: TestStep[] = [...(testCase.loginSteps ?? []), ...testCase.steps]
  const stepResults: StepRunResult[] = []
  const startTime = Date.now()
  let caseFailed = false
  let errorMessage: string | undefined

  for (let i = 0; i < allSteps.length; i++) {
    const step = allSteps[i]!
    callbacks.onStepStart?.(step, i, allSteps.length)
    try {
      const aiResponse = await executeStep(agent, page, step)
      const screenshot = (await page.screenshot({ encoding: 'base64' })) as string
      const result: StepRunResult = {
        stepId: step.id,
        status: 'passed',
        screenshotBase64: screenshot,
        aiResponse,
      }
      stepResults.push(result)
      callbacks.onStepEnd?.(step, result)
    } catch (e) {
      caseFailed = true
      errorMessage = e instanceof Error ? e.message : String(e)
      let screenshotBase64: string | undefined
      try {
        screenshotBase64 = (await page.screenshot({ encoding: 'base64' })) as string
      } catch {
        // page may already be closed; screenshot is best-effort
      }
      const result: StepRunResult = {
        stepId: step.id,
        status: 'failed',
        screenshotBase64,
        errorMessage,
      }
      stepResults.push(result)
      callbacks.onStepEnd?.(step, result)
      break
    }
  }

  const finalStepResults = aggregateStepResults(stepResults, allSteps)

  await agent.destroy()
  await browser.close()

  const caseResult: CaseRunResult = {
    caseId: testCase.id,
    caseName: testCase.name,
    status: caseFailed ? 'failed' : 'passed',
    durationMs: Date.now() - startTime,
    stepResults: finalStepResults,
    midsceneReportPath: reportFileName,
    errorMessage,
  }
  callbacks.onCaseEnd?.(caseResult)
  return caseResult
}
