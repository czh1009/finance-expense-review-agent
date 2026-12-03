import { afterAll, describe, expect, it } from 'bun:test';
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
import type { ReviewTrace } from '../review/trace.ts';
import { buildReviewId, writeReviewTrace } from '../review/store.ts';
import {
  createJsonReviewTraceRepository,
  DEFAULT_REVIEW_PAGE_LIMIT,
  listReviewTracePage,
} from '../review/repository.ts';
import { listPendingApprovalRequestsPage } from '../review/workbench.ts';

const workspacePath = mkdtempSync(join(tmpdir(), 'finance-review-repository-'));

const fakeContext = {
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

afterAll(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

function buildTrace(
  claimId: string,
  sequence: number,
  withPendingRequest = false,
): ReviewTrace {
  const startedAt = new Date(
    Date.UTC(2026, 10, 29, 8, 0, 0) + sequence * 60000,
  ).toISOString();
  const reviewId = buildReviewId(claimId, startedAt);

  return {
    review_id: reviewId,
    claim_id: claimId,
    started_at: startedAt,
    finished_at: startedAt,
    input_snapshot: {
      claim: {
        claim_id: claimId,
        employee_id: `EMP-${sequence}`,
        project_id: `PRJ-${sequence}`,
        cost_center: `CC-${sequence}`,
        amount: { amount_minor: 10000 + sequence, currency: 'CNY', tax_included: true },
        submitted_at: startedAt,
        expense_date: '2026-11-28T09:00:00+08:00',
        invoice_nos: [`INV-${sequence}`],
        approval_chain: [],
        source_ref: {
          source_id: `fixture:claim:${claimId}`,
          source_system: 'claim',
          retrieved_at: startedAt,
          source_timestamp: startedAt,
          identity_key: claimId,
          retrieval_status: 'ok',
        },
      },
      invoices: [],
    },
    tool_calls: [],
    checks: [],
    conclusion: {
      overall: 'pass',
      anomaly_candidates: [],
      supplement_suggestions: [],
    },
    approval_requests: withPendingRequest
      ? [
          {
            request_id: `REQ-${claimId}-${sequence}`,
            action: 'escalate_high_risk',
            status: 'pending',
            payload: { anomalyType: 'duplicate' },
            requested_at: startedAt,
          },
        ]
      : [],
    decisions: [],
  };
}

function seedTraces(): void {
  const claimIds = ['CLM-0001', 'CLM-0002', 'CLM-0003'];
  let sequence = 0;
  for (const [claimIndex, claimId] of claimIds.entries()) {
    for (let traceIndex = 0; traceIndex < 40; traceIndex += 1) {
      const trace = buildTrace(
        claimId,
        sequence,
        claimIndex === 1 && traceIndex === 39,
      );
      expect(writeReviewTrace(fakeContext, trace)).toBe(true);
      sequence += 1;
    }
  }
}

seedTraces();

describe('review trace repository pagination', () => {
  it('stores and reads a trace through the repository interface', () => {
    const repository = createJsonReviewTraceRepository(fakeContext);
    const trace = buildTrace('CLM-0001', 1000);
    repository.put(trace);

    expect(repository.get(trace.review_id)?.claim_id).toBe('CLM-0001');
  });

  it('paginates one claim with bounded files read per page', () => {
    const claimTraces: ReviewTrace[] = [];
    let cursor: string | undefined;
    let pageCount = 0;

    while (true) {
      const page = listReviewTracePage(fakeContext, {
        claimId: 'CLM-0002',
        limit: 10,
        cursor,
      });
      expect(page.files_read).toBeLessThanOrEqual(10);
      expect(page.total_candidates).toBe(40);
      claimTraces.push(...page.items);
      pageCount += 1;
      if (page.next_cursor === undefined) {
        break;
      }
      cursor = page.next_cursor;
      expect(pageCount).toBeLessThanOrEqual(4);
    }

    expect(pageCount).toBe(4);
    expect(claimTraces).toHaveLength(40);
    expect(new Set(claimTraces.map(trace => trace.review_id)).size).toBe(40);
    expect(claimTraces.every(trace => trace.claim_id === 'CLM-0002')).toBe(true);
  });

  it('paginates all traces in descending started_at order', () => {
    const allTraces: ReviewTrace[] = [];
    let cursor: string | undefined;
    let pageCount = 0;

    while (true) {
      const page = listReviewTracePage(fakeContext, { limit: 25, cursor });
      allTraces.push(...page.items);
      pageCount += 1;
      if (page.next_cursor === undefined) {
        break;
      }
      cursor = page.next_cursor;
      expect(pageCount).toBeLessThanOrEqual(6);
    }

    expect(pageCount).toBe(5);
    expect(allTraces).toHaveLength(121);
    expect(new Set(allTraces.map(trace => trace.review_id)).size).toBe(121);
    for (let traceIndex = 1; traceIndex < allTraces.length; traceIndex += 1) {
      const previousStartedAt = Date.parse(allTraces[traceIndex - 1]?.started_at ?? '');
      const currentStartedAt = Date.parse(allTraces[traceIndex]?.started_at ?? '');
      expect(previousStartedAt).toBeGreaterThanOrEqual(currentStartedAt);
    }
  });

  it('uses the default limit when the requested limit is invalid', () => {
    const page = listReviewTracePage(fakeContext, { limit: 0 });

    expect(page.items).toHaveLength(DEFAULT_REVIEW_PAGE_LIMIT);
  });

  it('returns an empty page for an unknown cursor', () => {
    const page = listReviewTracePage(fakeContext, { cursor: 'CLM-0002-UNKNOWN' });

    expect(page.items).toEqual([]);
    expect(page.next_cursor).toBeUndefined();
  });

  it('paginates pending approvals through the repository page', () => {
    const firstPage = listPendingApprovalRequestsPage(fakeContext, 40);

    expect(firstPage.items).toEqual([]);
    expect(firstPage.next_cursor).toBeDefined();

    const secondPage = listPendingApprovalRequestsPage(
      fakeContext,
      40,
      firstPage.next_cursor,
    );

    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.items[0]?.claim_id).toBe('CLM-0002');
  });
});
