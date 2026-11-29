import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionToolContext } from '../../../context.ts';
import type { ToolResult } from '../../../types.ts';
import type { CheckResult, SourceRef } from '../schema/common.ts';
import type { ReviewTrace } from '../review/trace.ts';
import { writeReviewTrace } from '../review/store.ts';
import { handleExpenseReviewTrace } from '../../../handlers/finance/review-trace.ts';

let workspacePath = '';

function buildContext(): SessionToolContext {
  return {
    workspacePath,
    fs: {
      exists: (filePath: string) => existsSync(filePath),
      readFile: (filePath: string) => readFileSync(filePath, 'utf8'),
      readFileBuffer: (filePath: string) => readFileSync(filePath),
      writeFile: (filePath: string, content: string) => writeFileSync(filePath, content),
      isDirectory: (filePath: string) => statSync(filePath).isDirectory(),
      readdir: (filePath: string) => readdirSync(filePath),
      stat: (filePath: string) => statSync(filePath),
    },
  } as unknown as SessionToolContext;
}

const claimSourceRef: SourceRef = {
  source_id: 'fixture:claim:CLM-0001',
  source_system: 'claim',
  retrieved_at: '2026-11-29T00:00:00.000Z',
  source_timestamp: '2026-03-10T09:30:00+08:00',
  identity_key: 'CLM-0001',
  retrieval_status: 'ok',
};

const invoiceSourceRef: SourceRef = {
  source_id: 'fixture:invoice:INV-0001',
  source_system: 'invoice',
  retrieved_at: '2026-11-29T00:00:00.000Z',
  source_timestamp: '2026-03-05T16:00:00+08:00',
  identity_key: 'INV-0001',
  retrieval_status: 'ok',
};

const claimEvidence: CheckResult['evidence'] = [
  {
    artifact: 'claim',
    id: 'CLM-0001',
    field: 'amount',
    source_ref: claimSourceRef,
  },
];

const twoSidedEvidence: CheckResult['evidence'] = [
  ...claimEvidence,
  {
    artifact: 'invoice',
    id: 'INV-0001',
    field: 'amount',
    source_ref: invoiceSourceRef,
  },
];

function buildPassCheck(checkName: CheckResult['check']): CheckResult {
  return { check: checkName, status: 'pass', reason: 'values are consistent', evidence: [] };
}

function buildFailCheck(
  checkName: CheckResult['check'],
  evidence: CheckResult['evidence'],
): CheckResult {
  return {
    check: checkName,
    status: 'fail',
    expected: '88000',
    actual: '128000',
    reason: 'claim amount differs from the invoice total',
    evidence,
  };
}

function buildTrace(
  reviewId: string,
  checks: CheckResult[],
  overall: ReviewTrace['conclusion']['overall'],
): ReviewTrace {
  return {
    review_id: reviewId,
    claim_id: 'CLM-0001',
    started_at: '2026-11-29T00:00:00.000Z',
    input_snapshot: {
      claim: {
        claim_id: 'CLM-0001',
        employee_id: 'EMP-1001',
        project_id: 'PRJ-ALPHA',
        cost_center: 'CC-RD-01',
        amount: { amount_minor: 128000, currency: 'CNY', tax_included: true },
        submitted_at: '2026-03-10T09:30:00+08:00',
        expense_date: '2026-03-05T14:00:00+08:00',
        invoice_nos: ['INV-0001'],
        approval_chain: [],
        source_ref: claimSourceRef,
      },
      invoices: [],
    },
    tool_calls: [],
    checks,
    conclusion: {
      overall,
      anomaly_candidates: [],
      supplement_suggestions: [],
    },
    approval_requests: [],
    decisions: [],
  };
}

function readTraceFile(reviewId: string): ReviewTrace {
  return JSON.parse(
    readFileSync(join(workspacePath, 'data', 'finance', 'reviews', `${reviewId}.json`), 'utf8'),
  ) as ReviewTrace;
}

beforeEach(() => {
  workspacePath = mkdtempSync(join(tmpdir(), 'finance-review-tool-'));
});

afterEach(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

describe('expense_review_trace', () => {
  it('approves a consistent trace and writes the reviewer result', async () => {
    const reviewId = 'CLM-0001-consistent';
    writeReviewTrace(
      buildContext(),
      buildTrace(
        reviewId,
        [buildPassCheck('amount_consistency'), buildPassCheck('timeline_consistency')],
        'pass',
      ),
    );

    const toolResult = await handleExpenseReviewTrace(buildContext(), { reviewId });
    const structuredResult = toolResult.structuredContent as Record<string, unknown>;

    expect(toolResult.isError).toBe(false);
    expect(structuredResult.trace_status).toBe('written');
    expect((structuredResult.reviewer as Record<string, unknown>).verdict).toBe('approve');
    expect(readTraceFile(reviewId).reviewer?.verdict).toBe('approve');
  });

  it('rejects a trace whose conclusion contradicts its checks', async () => {
    const reviewId = 'CLM-0001-contradiction';
    writeReviewTrace(
      buildContext(),
      buildTrace(reviewId, [buildFailCheck('amount_consistency', twoSidedEvidence)], 'pass'),
    );

    const toolResult = await handleExpenseReviewTrace(buildContext(), { reviewId });
    const structuredResult = toolResult.structuredContent as Record<string, unknown>;

    expect(toolResult.isError).toBe(false);
    expect((structuredResult.reviewer as Record<string, unknown>).verdict).toBe('reject');
  });

  it('asks for more evidence when a check has insufficient evidence', async () => {
    const reviewId = 'CLM-0001-missing-evidence';
    writeReviewTrace(
      buildContext(),
      buildTrace(
        reviewId,
        [
          {
            check: 'po_match',
            status: 'insufficient_evidence',
            reason: 'purchase order is missing',
            evidence: claimEvidence,
          },
        ],
        'insufficient_evidence',
      ),
    );

    const toolResult = await handleExpenseReviewTrace(buildContext(), { reviewId });
    const structuredResult = toolResult.structuredContent as Record<string, unknown>;

    expect(toolResult.isError).toBe(false);
    expect((structuredResult.reviewer as Record<string, unknown>).verdict).toBe(
      'need_more_evidence',
    );
  });

  it('returns NOT_FOUND for an unknown review id', async () => {
    const toolResult: ToolResult = await handleExpenseReviewTrace(buildContext(), {
      reviewId: 'missing-review',
    });

    expect(toolResult.isError).toBe(true);
    expect(toolResult.content[0].text).toContain('NOT_FOUND');
  });

  it('rejects an empty review id', async () => {
    const toolResult = await handleExpenseReviewTrace(buildContext(), { reviewId: '' });

    expect(toolResult.isError).toBe(true);
    expect(toolResult.content[0].text).toContain('INVALID_ARGUMENT');
  });
});
