import { describe, expect, it } from 'bun:test';
import {
  loadPolicyDocuments,
  lookupPoliciesByTags,
  lookupPolicy,
} from '../knowledge/policy-library.ts';

const fixedCurrentTime = new Date('2026-11-29T00:00:00Z');

function lookupWithFixedTime(
  query: string,
  options?: { includeExpired?: boolean; limit?: number },
) {
  return lookupPolicy(query, undefined, () => fixedCurrentTime, options);
}

describe('policy library retrieval', () => {
  it('loads every policy markdown document with a version', () => {
    const policyDocuments = loadPolicyDocuments();

    expect(policyDocuments).toHaveLength(6);
    expect(policyDocuments.every(policyDocument => policyDocument.version.length > 0)).toBe(true);
  });

  it('excludes expired clauses by default so they never appear current', () => {
    const policyHits = lookupWithFixedTime('住宿');

    expect(policyHits).toHaveLength(1);
    expect(policyHits[0].clause_id).toBe('POL-TRAVEL-001');
    expect(policyHits[0].version).toBe('2026.1');
    expect(policyHits[0].status).toBe('current');
  });

  it('ranks the current accommodation clause above the expired version when expired clauses are included', () => {
    const policyHits = lookupWithFixedTime('住宿', { includeExpired: true });

    expect(policyHits).toHaveLength(2);
    expect(policyHits[0].clause_id).toBe('POL-TRAVEL-001');
    expect(policyHits[0].version).toBe('2026.1');
    expect(policyHits[0].status).toBe('current');
    expect(policyHits[1].version).toBe('2025.1');
    expect(policyHits[1].status).toBe('expired');
    expect(policyHits[0].score).toBeGreaterThan(policyHits[1].score);
  });

  it('returns invoice policy hits with clause id and version', () => {
    const policyHits = lookupWithFixedTime('发票 税号');

    expect(policyHits.length).toBeGreaterThan(0);
    expect(policyHits[0].clause_id).toBe('POL-INVOICE-001');
    expect(policyHits[0].version).toBe('2026.1');
    expect(policyHits[0].text).toContain('发票');
  });

  it('matches Chinese paraphrases through bigram BM25 scoring', () => {
    expect(lookupWithFixedTime('出差酒店住宿限额')[0]?.clause_id).toBe('POL-TRAVEL-001');
    expect(lookupWithFixedTime('报销需要发票吗')[0]?.clause_id).toBe('POL-INVOICE-001');
    expect(lookupWithFixedTime('费用超支审批')[0]?.clause_id).toBe('POL-BUDGET-001');
    expect(lookupWithFixedTime('小额费用合并报销')[0]?.clause_id).toBe('POL-SPLIT-001');
    expect(lookupWithFixedTime('合同归属项目')[0]?.clause_id).toBe('POL-CROSS-001');
  });

  it('includes a complete citation for every hit', () => {
    const policyHits = lookupWithFixedTime('发票', { includeExpired: true });

    expect(policyHits.length).toBeGreaterThan(0);
    for (const policyHit of policyHits) {
      expect(policyHit.citation.clause_id).toBe(policyHit.clause_id);
      expect(policyHit.citation.version).toBe(policyHit.version);
      expect(policyHit.citation.effective_from.length).toBeGreaterThan(0);
    }
  });

  it('looks up policies by tag and keeps expired status visible', () => {
    const policyHits = lookupPoliciesByTags(
      ['travel'],
      undefined,
      () => fixedCurrentTime,
      true,
    );

    expect(policyHits).toHaveLength(2);
    expect(policyHits[0].status).toBe('current');
    expect(policyHits[1].status).toBe('expired');
  });

  it('returns an empty list when no clause matches the query', () => {
    expect(lookupWithFixedTime('不存在的条款')).toEqual([]);
  });
});
