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
import { ReviewTraceSchema } from '../review/trace.ts';
import { handleExpenseCheckClaim } from '../../../handlers/finance/check-claim.ts';
import { handleExpenseRequestReviewAction } from '../../../handlers/finance/review-action.ts';
import { handleExpenseRecordReviewDecision } from '../../../handlers/finance/record-review-decision.ts';
import type { ExpenseRecordReviewDecisionArgs } from '../../../handlers/finance/record-review-decision.ts';
import { getSessionToolRegistry } from '../../../tool-defs.ts';
import { maskIdentifier } from '../security/redaction.ts';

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

function readStructuredResult(toolResult: ToolResult): Record<string, unknown> {
  return toolResult.structuredContent as Record<string, unknown>;
}

function readTraceFile(reviewId: string) {
  const traceFilePath = join(workspacePath, 'data', 'finance', 'reviews', `${reviewId}.json`);
  return JSON.parse(readFileSync(traceFilePath, 'utf8'));
}

async function createPendingApprovalRequest() {
  const checkResult = await handleExpenseCheckClaim(buildContext(), { claimId: 'CLM-0001' });
  const reviewId = readStructuredResult(checkResult).review_id as string;
  const actionResult = await handleExpenseRequestReviewAction(buildContext(), {
    claimId: 'CLM-0001',
    action: 'request_supplement',
    anomalyType: 'duplicate',
    evidenceRefs: ['claim:CLM-0001'],
    suggestedAction: 'ask the employee for the missing invoice copy',
    impactAmount: { amount_minor: 128000, currency: 'CNY' },
    impactProject: 'PRJ-ALPHA',
  });
  const requestId = readStructuredResult(actionResult).request_id as string;

  return { reviewId, requestId };
}

beforeEach(() => {
  workspacePath = mkdtempSync(join(tmpdir(), 'finance-approval-decision-'));
});

afterEach(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

describe('approval decision writeback', () => {
  it('records an approved human decision and keeps the request pending', async () => {
    const { reviewId, requestId } = await createPendingApprovalRequest();

    const decisionResult = await handleExpenseRecordReviewDecision(buildContext(), {
      claimId: 'CLM-0001',
      requestId,
      decision: 'approved',
      decidedBy: 'EMP-9001',
      decidedAt: '2026-11-29T10:00:00.000Z',
      note: 'receipt checked by finance',
    });

    const parsedTrace = readTraceFile(reviewId);

    expect(decisionResult.isError).toBe(false);
    expect(ReviewTraceSchema.safeParse(parsedTrace).success).toBe(true);
    expect(parsedTrace.decisions).toHaveLength(1);
    expect(parsedTrace.decisions[0]).toEqual({
      request_id: requestId,
      action: 'request_supplement',
      decision: 'approved',
      actor: 'human',
      actor_id: maskIdentifier('EMP-9001'),
      note: 'receipt checked by finance',
      at: '2026-11-29T10:00:00.000Z',
    });
    expect(parsedTrace.approval_requests[0].status).toBe('pending');
  });

  it('records a denied human decision', async () => {
    const { reviewId, requestId } = await createPendingApprovalRequest();

    const decisionResult = await handleExpenseRecordReviewDecision(buildContext(), {
      claimId: 'CLM-0001',
      requestId,
      decision: 'denied',
      decidedBy: 'EMP-9002',
      decidedAt: '2026-11-29T11:00:00.000Z',
    });

    const parsedTrace = readTraceFile(reviewId);

    expect(decisionResult.isError).toBe(false);
    expect(parsedTrace.decisions).toHaveLength(1);
    expect(parsedTrace.decisions[0].decision).toBe('denied');
    expect(parsedTrace.decisions[0].actor_id).toBe(maskIdentifier('EMP-9002'));
  });

  it('rejects a second decision for the same request', async () => {
    const { reviewId, requestId } = await createPendingApprovalRequest();

    await handleExpenseRecordReviewDecision(buildContext(), {
      claimId: 'CLM-0001',
      requestId,
      decision: 'approved',
      decidedBy: 'EMP-9001',
      decidedAt: '2026-11-29T10:00:00.000Z',
    });
    const duplicateResult = await handleExpenseRecordReviewDecision(buildContext(), {
      claimId: 'CLM-0001',
      requestId,
      decision: 'denied',
      decidedBy: 'EMP-9002',
      decidedAt: '2026-11-29T11:00:00.000Z',
    });

    const parsedTrace = readTraceFile(reviewId);

    expect(duplicateResult.isError).toBe(true);
    expect(duplicateResult.content[0].text.startsWith('[ERROR] INVALID_ARGUMENT')).toBe(true);
    expect(parsedTrace.decisions).toHaveLength(1);
    expect(parsedTrace.decisions[0].decision).toBe('approved');
  });

  it('returns NOT_FOUND for an unknown approval request', async () => {
    const { reviewId } = await createPendingApprovalRequest();

    const decisionResult = await handleExpenseRecordReviewDecision(buildContext(), {
      claimId: 'CLM-0001',
      requestId: 'REQ-UNKNOWN',
      decision: 'approved',
      decidedBy: 'EMP-9001',
      decidedAt: '2026-11-29T10:00:00.000Z',
    });

    const parsedTrace = readTraceFile(reviewId);

    expect(decisionResult.isError).toBe(true);
    expect(decisionResult.content[0].text.startsWith('[ERROR] NOT_FOUND')).toBe(true);
    expect(parsedTrace.decisions).toEqual([]);
  });

  it('returns NOT_FOUND when no review trace exists', async () => {
    const decisionResult = await handleExpenseRecordReviewDecision(buildContext(), {
      claimId: 'CLM-0001',
      requestId: 'REQ-UNKNOWN',
      decision: 'approved',
      decidedBy: 'EMP-9001',
      decidedAt: '2026-11-29T10:00:00.000Z',
    });

    expect(decisionResult.isError).toBe(true);
    expect(decisionResult.content[0].text.startsWith('[ERROR] NOT_FOUND')).toBe(true);
  });

  it('returns INVALID_ARGUMENT for an unsupported decision value', async () => {
    const invalidArgs = {
      claimId: 'CLM-0001',
      requestId: 'REQ-UNKNOWN',
      decision: 'maybe',
      decidedBy: 'EMP-9001',
    } as unknown as ExpenseRecordReviewDecisionArgs;

    const decisionResult = await handleExpenseRecordReviewDecision(buildContext(), invalidArgs);

    expect(decisionResult.isError).toBe(true);
    expect(decisionResult.content[0].text.startsWith('[ERROR] INVALID_ARGUMENT')).toBe(true);
  });

  it('is not exposed as an agent session tool', () => {
    expect(getSessionToolRegistry().get('expense_record_review_decision')).toBeUndefined();
  });
});
