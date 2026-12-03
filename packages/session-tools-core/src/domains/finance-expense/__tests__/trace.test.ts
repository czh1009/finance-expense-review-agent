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
import { writeReviewTrace } from '../review/store.ts';
import { handleExpenseCheckClaim } from '../../../handlers/finance/check-claim.ts';
import { handleExpenseGetReviewTrace } from '../../../handlers/finance/get-review-trace.ts';
import { handleExpenseRequestReviewAction } from '../../../handlers/finance/review-action.ts';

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

beforeEach(() => {
  workspacePath = mkdtempSync(join(tmpdir(), 'finance-review-'));
});

afterEach(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

describe('review trace store', () => {
  it('writes a valid trace after expense_check_claim', async () => {
    const toolResult = await handleExpenseCheckClaim(buildContext(), { claimId: 'CLM-0001' });
    const structuredResult = readStructuredResult(toolResult);
    const reviewId = structuredResult.review_id as string;
    const parsedTrace = readTraceFile(reviewId);

    expect(toolResult.isError).toBe(false);
    expect(structuredResult.trace_status).toBe('written');
    expect(ReviewTraceSchema.safeParse(parsedTrace).success).toBe(true);
    expect(parsedTrace.claim_id).toBe('CLM-0001');
    expect(parsedTrace.decisions).toEqual([]);
    expect(parsedTrace.approval_requests).toEqual([]);
    expect(parsedTrace.tool_calls).toHaveLength(1);
    expect(parsedTrace.tool_calls[0].args_digest).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(parsedTrace.tool_calls)).not.toContain('CLM-0001');
  });

  it('leaves no temp files after writing a trace atomically', async () => {
    const checkResult = await handleExpenseCheckClaim(buildContext(), { claimId: 'CLM-0001' });
    const reviewId = readStructuredResult(checkResult).review_id as string;
    const reviewDirectoryPath = join(workspacePath, 'data', 'finance', 'reviews');
    const reviewFileNames = readdirSync(reviewDirectoryPath);

    expect(reviewFileNames).toContain(`${reviewId}.json`);
    expect(reviewFileNames.some(fileName => fileName.endsWith('.tmp'))).toBe(false);
  });

  it('keeps the previous trace intact when the atomic write fails', async () => {
    const checkResult = await handleExpenseCheckClaim(buildContext(), { claimId: 'CLM-0001' });
    const reviewId = readStructuredResult(checkResult).review_id as string;
    const originalTrace = ReviewTraceSchema.parse(readTraceFile(reviewId));

    const failingContext = {
      workspacePath,
      fs: {
        ...buildContext().fs,
        writeFile: () => {
          throw new Error('disk full');
        },
      },
    } as unknown as SessionToolContext;

    const writeResult = writeReviewTrace(failingContext, {
      ...originalTrace,
      finished_at: '2026-12-02T00:00:00.000Z',
    });

    const traceAfterFailure = ReviewTraceSchema.parse(readTraceFile(reviewId));
    const reviewDirectoryPath = join(workspacePath, 'data', 'finance', 'reviews');

    expect(writeResult).toBe(false);
    expect(traceAfterFailure.finished_at).toBe(originalTrace.finished_at);
    expect(readdirSync(reviewDirectoryPath).some(fileName => fileName.endsWith('.tmp'))).toBe(false);
  });

  it('reads a trace through expense_get_review_trace', async () => {
    const checkResult = await handleExpenseCheckClaim(buildContext(), { claimId: 'CLM-0001' });
    const reviewId = readStructuredResult(checkResult).review_id as string;

    const traceResult = await handleExpenseGetReviewTrace(buildContext(), { reviewId });
    const structuredTrace = readStructuredResult(traceResult);

    expect(traceResult.isError).toBe(false);
    expect(structuredTrace.review_id).toBe(reviewId);
    expect(structuredTrace.claim_id).toBe('CLM-0001');
  });

  it('returns NOT_FOUND for an unknown review id', async () => {
    const traceResult = await handleExpenseGetReviewTrace(buildContext(), {
      reviewId: 'CLM-9999-unknown',
    });

    expect(traceResult.isError).toBe(true);
    expect(traceResult.content[0].text.startsWith('[ERROR] NOT_FOUND')).toBe(true);
  });

  it('appends one pending approval request and keeps decisions empty', async () => {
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

    const parsedTrace = readTraceFile(reviewId);

    expect(actionResult.isError).toBe(false);
    expect(parsedTrace.approval_requests).toHaveLength(1);
    expect(parsedTrace.approval_requests[0].status).toBe('pending');
    expect(parsedTrace.decisions).toEqual([]);
  });

  it('returns ACTION_BLOCKED and writes no approval request', async () => {
    const checkResult = await handleExpenseCheckClaim(buildContext(), { claimId: 'CLM-0001' });
    const reviewId = readStructuredResult(checkResult).review_id as string;

    const actionResult = await handleExpenseRequestReviewAction(buildContext(), {
      claimId: 'CLM-0001',
      action: 'pay_or_refund',
      anomalyType: 'duplicate',
      evidenceRefs: ['claim:CLM-0001'],
      suggestedAction: 'pay the claim',
      impactAmount: { amount_minor: 128000, currency: 'CNY' },
      impactProject: 'PRJ-ALPHA',
    });

    const parsedTrace = readTraceFile(reviewId);

    expect(actionResult.isError).toBe(true);
    expect(actionResult.content[0].text.startsWith('[ERROR] ACTION_BLOCKED')).toBe(true);
    expect(parsedTrace.approval_requests).toEqual([]);
  });

  it('returns NOT_FOUND when no trace exists for the claim', async () => {
    const actionResult = await handleExpenseRequestReviewAction(buildContext(), {
      claimId: 'CLM-0001',
      action: 'request_supplement',
      anomalyType: 'duplicate',
      evidenceRefs: ['claim:CLM-0001'],
      suggestedAction: 'ask the employee for the missing invoice copy',
      impactAmount: { amount_minor: 128000, currency: 'CNY' },
      impactProject: 'PRJ-ALPHA',
    });

    expect(actionResult.isError).toBe(true);
    expect(actionResult.content[0].text.startsWith('[ERROR] NOT_FOUND')).toBe(true);
    expect(existsSync(join(workspacePath, 'data'))).toBe(false);
  });
});
