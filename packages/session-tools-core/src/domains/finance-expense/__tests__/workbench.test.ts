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
import { handleExpenseCheckClaim } from '../../../handlers/finance/check-claim.ts';
import { handleExpenseRequestReviewAction } from '../../../handlers/finance/review-action.ts';
import { handleExpenseRecordReviewDecision } from '../../../handlers/finance/record-review-decision.ts';
import {
  buildApprovalDetail,
  listPendingApprovalRequests,
} from '../review/workbench.ts';
import { maskIdentifier } from '../security/redaction.ts';

let workspacePath = '';
const fixedCurrentTime = new Date('2026-11-29T08:00:00Z');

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

function readStructuredResult(toolResult: ToolResult): Record<string, unknown> {
  return toolResult.structuredContent as Record<string, unknown>;
}

async function createPendingApprovalRequest() {
  const checkResult = await handleExpenseCheckClaim(buildContext(), { claimId: 'CLM-0001' });
  const reviewId = readStructuredResult(checkResult).review_id as string;
  const actionResult = await handleExpenseRequestReviewAction(buildContext(), {
    claimId: 'CLM-0001',
    action: 'request_supplement',
    anomalyType: 'split',
    evidenceRefs: ['claim:CLM-0001'],
    suggestedAction: 'collect the missing invoice copy',
    impactAmount: { amount_minor: 128000, currency: 'CNY' },
    impactProject: 'PRJ-ALPHA',
  });
  const requestId = readStructuredResult(actionResult).request_id as string;
  return { reviewId, requestId };
}

beforeEach(() => {
  workspacePath = mkdtempSync(join(tmpdir(), 'finance-workbench-'));
});

afterEach(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

describe('finance approval workbench', () => {
  it('lists pending approval requests with the claim summary', async () => {
    const { reviewId, requestId } = await createPendingApprovalRequest();

    const pendingItems = listPendingApprovalRequests(buildContext());

    expect(pendingItems).toHaveLength(1);
    expect(pendingItems[0]).toMatchObject({
      request_id: requestId,
      review_id: reviewId,
      claim_id: 'CLM-0001',
      action: 'request_supplement',
      anomaly_type: 'split',
      impact_amount_minor: 128000,
      currency: 'CNY',
      impact_project: 'PRJ-ALPHA',
      suggested_action: 'collect the missing invoice copy',
      evidence_count: 1,
    });
    expect(pendingItems[0]?.employee_id.length).toBeGreaterThan(0);
  });

  it('builds the trace detail with checks, evidence and policy clauses', async () => {
    const { reviewId, requestId } = await createPendingApprovalRequest();

    const approvalDetail = buildApprovalDetail(
      buildContext(),
      reviewId,
      () => fixedCurrentTime,
    );

    expect(approvalDetail).not.toBeNull();
    expect(approvalDetail?.claim.claim_id).toBe('CLM-0001');
    expect(approvalDetail?.checks.length).toBeGreaterThan(0);
    expect(
      approvalDetail?.checks.some(check => check.evidence.length > 0),
    ).toBe(true);
    expect(approvalDetail?.approval_requests[0]?.request_id).toBe(requestId);
    expect(approvalDetail?.approval_requests[0]?.payload).toMatchObject({
      anomalyType: 'split',
      impactProject: 'PRJ-ALPHA',
    });
    expect(approvalDetail?.policy_clauses.map(clause => clause.clause_id)).toContain(
      'POL-SPLIT-001',
    );
  });

  it('removes a decided request from the pending list', async () => {
    const { reviewId, requestId } = await createPendingApprovalRequest();

    const decisionResult = await handleExpenseRecordReviewDecision(buildContext(), {
      claimId: 'CLM-0001',
      requestId,
      decision: 'denied',
      decidedBy: 'reviewer-1',
      decidedAt: fixedCurrentTime.toISOString(),
      note: 'missing receipt',
    });

    expect(decisionResult.isError).toBe(false);
    expect(listPendingApprovalRequests(buildContext())).toEqual([]);

    const approvalDetail = buildApprovalDetail(
      buildContext(),
      reviewId,
      () => fixedCurrentTime,
    );
    expect(approvalDetail?.decisions).toEqual([
      {
        request_id: requestId,
        action: 'request_supplement',
        decision: 'denied',
        actor_id: maskIdentifier('reviewer-1'),
        note: 'missing receipt',
        at: fixedCurrentTime.toISOString(),
      },
    ]);
  });

  it('keeps pending requests from older traces visible and decidable', async () => {
    const { reviewId: oldReviewId, requestId } = await createPendingApprovalRequest();
    await new Promise(resolve => setTimeout(resolve, 10));
    await handleExpenseCheckClaim(buildContext(), { claimId: 'CLM-0001' });

    const pendingItems = listPendingApprovalRequests(buildContext());
    expect(pendingItems).toHaveLength(1);
    expect(pendingItems[0]).toMatchObject({
      request_id: requestId,
      review_id: oldReviewId,
    });

    const decisionResult = await handleExpenseRecordReviewDecision(buildContext(), {
      claimId: 'CLM-0001',
      requestId,
      decision: 'approved',
      decidedBy: 'reviewer-1',
      decidedAt: fixedCurrentTime.toISOString(),
    });

    expect(decisionResult.isError).toBe(false);
    expect(listPendingApprovalRequests(buildContext())).toEqual([]);
    const oldDetail = buildApprovalDetail(
      buildContext(),
      oldReviewId,
      () => fixedCurrentTime,
    );
    expect(oldDetail?.decisions).toHaveLength(1);
  });

  it('rejects path-like review ids and unknown review ids', () => {
    expect(buildApprovalDetail(buildContext(), '../config')).toBeNull();
    expect(buildApprovalDetail(buildContext(), 'REV-UNKNOWN')).toBeNull();
  });

  it('returns an empty list when no review directory exists', () => {
    expect(listPendingApprovalRequests(buildContext())).toEqual([]);
  });
});
