import type { createCaseRepo } from '../repositories/caseRepo';
import type { ImportRequest, TestCase } from '../../shared/types';

export interface ImportResult {
  imported: TestCase[];
  errors: Array<{ index: number; error: string }>;
}

/**
 * Import test cases from external AI-generated JSON.
 */
export const importCases = (
  caseRepo: ReturnType<typeof createCaseRepo>,
  data: ImportRequest,
): ImportResult => {
  const imported: TestCase[] = [];
  const errors: Array<{ index: number; error: string }> = [];

  data.cases.forEach((caseData, index) => {
    try {
      if (!caseData.name || !caseData.targetUrl || !caseData.steps) {
        throw new Error('Missing required fields: name, targetUrl, or steps');
      }
      imported.push(
        caseRepo.create({
          name: caseData.name,
          description: caseData.description,
          targetUrl: caseData.targetUrl,
          loginRequired: caseData.loginRequired ?? false,
          loginSteps: caseData.loginSteps,
          steps: caseData.steps,
          tags: caseData.tags ?? [],
          status: caseData.status ?? 'draft',
        }),
      );
    } catch (e) {
      errors.push({ index, error: e instanceof Error ? e.message : String(e) });
    }
  });

  return { imported, errors };
};
