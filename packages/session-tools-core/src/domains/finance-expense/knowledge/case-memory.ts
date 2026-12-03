import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { EvidenceRefSchema } from '../schema/common.ts';

export const CaseAnomalyTypeSchema = z.enum([
  'duplicate',
  'split',
  'fake_invoice',
  'over_budget',
  'cross_project',
]);
export type CaseAnomalyType = z.infer<typeof CaseAnomalyTypeSchema>;

export const CaseHumanConclusionSchema = z.enum([
  'confirmed',
  'rejected',
  'needs_more_evidence',
]);
export type CaseHumanConclusion = z.infer<typeof CaseHumanConclusionSchema>;

export const CaseRecordSchema = z.object({
  case_id: z.string().min(1),
  anomaly_type: CaseAnomalyTypeSchema,
  document_keys: z.record(z.string(), z.string().min(1)),
  evidence: z.array(EvidenceRefSchema),
  human_conclusion: CaseHumanConclusionSchema,
  rejection_reason: z.string().min(1).optional(),
});
export type CaseRecord = z.infer<typeof CaseRecordSchema>;

export function resolveCaseFixturePath(casesFilePath?: string): string {
  return casesFilePath ?? join(import.meta.dir, 'fixtures', 'cases.jsonl');
}

export function resolveWorkspaceCaseMemoryPath(workspacePath?: string): string | undefined {
  if (!workspacePath || workspacePath.trim().length === 0) {
    return undefined;
  }
  return join(workspacePath, 'data', 'finance', 'knowledge', 'cases.jsonl');
}

export function loadCaseRecords(casesFilePath?: string): CaseRecord[] {
  const fileContent = readFileSync(resolveCaseFixturePath(casesFilePath), 'utf8');
  const caseRecords: CaseRecord[] = [];

  for (const line of fileContent.split('\n')) {
    const trimmedLine = line.trim();
    if (trimmedLine.length === 0) {
      continue;
    }
    const parsedLine: unknown = JSON.parse(trimmedLine);
    caseRecords.push(CaseRecordSchema.parse(parsedLine));
  }

  return caseRecords;
}

export function findSimilarCasesInRecords(
  caseRecords: CaseRecord[],
  anomalyType: CaseAnomalyType,
  documentKeys: Record<string, string>,
): CaseRecord[] {
  const matchingCases = caseRecords
    .filter(caseRecord => caseRecord.anomaly_type === anomalyType)
    .map(caseRecord => ({
      caseRecord,
      matchScore: countMatchingKeys(caseRecord.document_keys, documentKeys),
    }))
    .filter(caseMatch => caseMatch.matchScore > 0);

  matchingCases.sort((leftMatch, rightMatch) => {
    if (rightMatch.matchScore !== leftMatch.matchScore) {
      return rightMatch.matchScore - leftMatch.matchScore;
    }
    return rightMatch.caseRecord.case_id.localeCompare(leftMatch.caseRecord.case_id);
  });

  return matchingCases.map(caseMatch => caseMatch.caseRecord);
}

export function findSimilarCases(
  anomalyType: CaseAnomalyType,
  documentKeys: Record<string, string>,
  casesFilePath?: string,
): CaseRecord[] {
  return findSimilarCasesInRecords(loadCaseRecords(casesFilePath), anomalyType, documentKeys);
}

export function appendCaseRecord(casesFilePath: string, caseRecord: CaseRecord): void {
  const parsedRecord = CaseRecordSchema.parse(caseRecord);
  appendFileSync(casesFilePath, `${JSON.stringify(parsedRecord)}\n`, 'utf8');
}

function countMatchingKeys(
  caseDocumentKeys: Record<string, string>,
  queryDocumentKeys: Record<string, string>,
): number {
  let matchScore = 0;
  for (const [keyName, keyValue] of Object.entries(queryDocumentKeys)) {
    if (caseDocumentKeys[keyName] === keyValue) {
      matchScore += 1;
    }
  }
  return matchScore;
}
