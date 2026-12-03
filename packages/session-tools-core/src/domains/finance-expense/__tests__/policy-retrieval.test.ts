import { describe, expect, it } from 'bun:test';
import {
  evaluatePolicyRetrieval,
  loadPolicyQuestions,
} from '../eval/policy-retrieval.ts';

describe('policy retrieval evaluation', () => {
  it('loads 20 policy questions with expected clause ids', () => {
    const policyQuestions = loadPolicyQuestions();

    expect(policyQuestions).toHaveLength(20);
    expect(
      policyQuestions.every(
        policyQuestion =>
          policyQuestion.expected_clause_id.length > 0 &&
          policyQuestion.expected_version.length > 0,
      ),
    ).toBe(true);
  });

  it('covers 20 of 20 questions with valid citations', () => {
    const report = evaluatePolicyRetrieval();

    expect(report.dataset).toBe('synthetic');
    expect(report.total).toBe(20);
    expect(report.covered).toBe(20);
    expect(report.coverage).toBe(1);
    expect(report.citation_validity).toBe(1);
    expect(report.expired_returned_as_current).toBe(0);
    expect(report.invented_clauses).toBe(0);
  });

  it('reports every question result with its expected and top clause ids', () => {
    const report = evaluatePolicyRetrieval();

    for (const questionResult of report.results) {
      expect(questionResult.covered).toBe(true);
      expect(questionResult.top_clause_id).toBeDefined();
      expect(questionResult.top_version).toBeDefined();
    }
  });
});
