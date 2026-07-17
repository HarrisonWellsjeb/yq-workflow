/** 测试步骤类型 */
export type StepType =
  | 'navigate'
  | 'aiAct'
  | 'aiTap'
  | 'aiInput'
  | 'aiAssert'
  | 'aiQuery'
  | 'aiBoolean'
  | 'aiScroll'
  | 'aiKeyboardPress'
  | 'aiHover'
  | 'wait';

/** 测试步骤 */
export interface TestStep {
  id: string;
  type: StepType;
  target?: string;
  value?: string;
  assertion?: string;
  prompt?: string;
  url?: string;
  durationMs?: number;
}

/** 测试用例 */
export interface TestCase {
  id: string;
  name: string;
  description?: string;
  targetUrl: string;
  loginRequired: boolean;
  loginSteps?: TestStep[];
  steps: TestStep[];
  tags: string[];
  status: 'draft' | 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
}

/** 测试套件 */
export interface TestSuite {
  id: string;
  name: string;
  description?: string;
  caseIds: string[];
  createdAt: string;
  updatedAt: string;
}

/** 执行配置 */
export interface RunConfig {
  headless: boolean;
  viewport: { width: number; height: number };
  aiModel?: string;
  timeoutMs: number;
}

/** 步骤执行结果 */
export interface StepRunResult {
  stepId: string;
  status: 'passed' | 'failed' | 'skipped';
  screenshotBase64?: string;
  errorMessage?: string;
  aiResponse?: string;
}

/** 单个用例的执行结果 */
export interface CaseRunResult {
  caseId: string;
  caseName: string;
  status: 'passed' | 'failed' | 'skipped';
  durationMs: number;
  stepResults: StepRunResult[];
  midsceneReportPath?: string;
  errorMessage?: string;
}

/** 执行记录 */
export interface TestRun {
  id: string;
  suiteId?: string;
  caseIds: string[];
  status: 'pending' | 'running' | 'completed' | 'failed';
  startTime: string;
  endTime?: string;
  config: RunConfig;
  results: CaseRunResult[];
}

/** 导入请求体 */
export interface ImportRequest {
  source: string;
  cases: Array<
    Omit<TestCase, 'id' | 'createdAt' | 'updatedAt' | 'status'> & { status?: TestCase['status'] }
  >;
}

/** 系统配置 */
export interface AppConfig {
  defaultRunConfig: RunConfig;
  targetUrls: string[];
}
