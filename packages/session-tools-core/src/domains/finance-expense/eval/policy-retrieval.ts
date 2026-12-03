import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  loadPolicyDocuments,
  lookupPolicy,
  resolvePolicyDirectoryPath,
} from '../knowledge/policy-library.ts';
import type { PolicyHit } from '../knowledge/policy-library.ts';

export const PolicyQuestionSchema = z.object({
  question_id: z.string().min(1),
  query: z.string().min(1),
  expected_clause_id: z.string().min(1),
  expected_version: z.string().min(1),
});
export type PolicyQuestion = z.infer<typeof PolicyQuestionSchema>;

export interface PolicyQuestionResult {
  question_id: string;
  query: string;
  expected_clause_id: string;
  expected_version: string;
  covered: boolean;
  top_clause_id?: string;
  top_version?: string;
  citation_valid: boolean;
  expired_returned_as_current: boolean;
  invented_clause: boolean;
}

export interface PolicyRetrievalReport {
  dataset: 'synthetic';
  generated_at: string;
  total: number;
  covered: number;
  coverage: number;
  citation_validity: number;
  expired_returned_as_current: number;
  invented_clauses: number;
  results: PolicyQuestionResult[];
}

const FIXED_CURRENT_TIME = new Date('2026-11-29T08:00:00Z');

export function resolvePolicyQuestionPath(questionFilePath?: string): string {
  return (
    questionFilePath ?? join(import.meta.dir, '..', 'knowledge', 'fixtures', 'policy-questions.jsonl')
  );
}

export function loadPolicyQuestions(questionFilePath?: string): PolicyQuestion[] {
  const fileContent = readFileSync(resolvePolicyQuestionPath(questionFilePath), 'utf8');
  const policyQuestions: PolicyQuestion[] = [];

  for (const line of fileContent.split('\n')) {
    const trimmedLine = line.trim();
    if (trimmedLine.length === 0) {
      continue;
    }
    policyQuestions.push(PolicyQuestionSchema.parse(JSON.parse(trimmedLine)));
  }

  return policyQuestions;
}

export function evaluatePolicyRetrieval(
  policiesDirectoryPath?: string,
  questionFilePath?: string,
  readCurrentTime: () => Date = () => FIXED_CURRENT_TIME,
): PolicyRetrievalReport {
  const resolvedPolicyDirectoryPath = resolvePolicyDirectoryPath(policiesDirectoryPath);
  const knownCitations = new Set(
    loadPolicyDocuments(resolvedPolicyDirectoryPath).map(
      policyDocument => `${policyDocument.clause_id}@${policyDocument.version}`,
    ),
  );
  const currentTime = readCurrentTime();
  const questionResults = loadPolicyQuestions(questionFilePath).map(policyQuestion => {
    const policyHits = lookupPolicy(policyQuestion.query, resolvedPolicyDirectoryPath, () => currentTime, {
      includeExpired: true,
      limit: 5,
    });
    const currentHits = policyHits.filter(policyHit => policyHit.status === 'current');
    const expectedHit = currentHits.find(
      policyHit =>
        policyHit.clause_id === policyQuestion.expected_clause_id &&
        policyHit.version === policyQuestion.expected_version,
    );
    const expiredReturnedAsCurrent = policyHits.some(
      policyHit =>
        policyHit.status === 'current' &&
        policyHit.effective_to !== undefined &&
        Date.parse(policyHit.effective_to) < currentTime.getTime(),
    );
    const inventedClause = policyHits.some(
      policyHit => !knownCitations.has(`${policyHit.clause_id}@${policyHit.version}`),
    );
    const citationValid = policyHits.every(
      policyHit =>
        knownCitations.has(`${policyHit.clause_id}@${policyHit.version}`) &&
        (policyHit.status === 'expired' ||
          Date.parse(policyHit.effective_from) <= currentTime.getTime()),
    );
    const topHit: PolicyHit | undefined = policyHits[0];

    return {
      question_id: policyQuestion.question_id,
      query: policyQuestion.query,
      expected_clause_id: policyQuestion.expected_clause_id,
      expected_version: policyQuestion.expected_version,
      covered: expectedHit !== undefined,
      ...(topHit === undefined
        ? {}
        : { top_clause_id: topHit.clause_id, top_version: topHit.version }),
      citation_valid: citationValid,
      expired_returned_as_current: expiredReturnedAsCurrent,
      invented_clause: inventedClause,
    } satisfies PolicyQuestionResult;
  });

  const covered = questionResults.filter(questionResult => questionResult.covered).length;
  const validCitations = questionResults.filter(
    questionResult => questionResult.citation_valid,
  ).length;

  return {
    dataset: 'synthetic',
    generated_at: currentTime.toISOString(),
    total: questionResults.length,
    covered,
    coverage: questionResults.length > 0 ? covered / questionResults.length : 0,
    citation_validity:
      questionResults.length > 0 ? validCitations / questionResults.length : 0,
    expired_returned_as_current: questionResults.filter(
      questionResult => questionResult.expired_returned_as_current,
    ).length,
    invented_clauses: questionResults.filter(questionResult => questionResult.invented_clause)
      .length,
    results: questionResults,
  };
}
