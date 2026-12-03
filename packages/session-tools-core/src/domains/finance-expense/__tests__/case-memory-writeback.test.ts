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
import { handleExpenseFindSimilarCases } from '../../../handlers/finance/find-similar-cases.ts';
import { loadCaseRecords } from '../knowledge/case-memory.ts';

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

function resolveWorkspaceCasesFilePath(): string {
  return join(workspacePath, 'data', 'finance', 'knowledge', 'cases.jsonl');
}

async function createPendingApprovalRequest(action = 'request_supplement') {
  const checkResult = await handleExpenseCheckClaim(buildContext(), { claimId: 'CLM-0001' });
  const reviewId = readStructuredResult(checkResult).review_id as string;
  const actionResult = await handleExpenseRequestReviewAction(buildContext(), {
    claimId: 'CLM-0001',
    action,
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
  workspacePath = mkdtempSync(join(tmpdir(), 'finance-case-memory-writeback-'));
});

afterEach(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

describe('case memory writeback', () => {
  it('writes an approved supplement request as a needs-more-evidence case', async () => {
    const { requestId } = await createPendingApprovalRequest();

    const decisionResult = await handleExpenseRecordReviewDecision(buildContext(), {
      claimId: 'CLM-0001',
      requestId,
      decision: 'approved',
      decidedBy: 'EMP-9001',
      decidedAt: '2026-11-29T10:00:00.000Z',
      note: 'receipt checked by finance',
    });

    expect(readStructuredResult(decisionResult).case_memory).toBe('written');
    expect(existsSync(resolveWorkspaceCasesFilePath())).toBe(true);

    const caseRecords = loadCaseRecords(resolveWorkspaceCasesFilePath());
    expect(caseRecords).toHaveLength(1);
    expect(caseRecords[0].case_id.startsWith('CASE-CLM-0001-')).toBe(true);
    expect(caseRecords[0].anomaly_type).toBe('duplicate');
    expect(caseRecords[0].document_keys.claim_id).toBe('CLM-0001');
    expect(caseRecords[0].human_conclusion).toBe('needs_more_evidence');
    expect(caseRecords[0].rejection_reason).toBeUndefined();
    expect(Array.isArray(caseRecords[0].evidence)).toBe(true);
  });

  it('confirms the anomaly when a high-risk escalation is approved', async () => {
    const { requestId } = await createPendingApprovalRequest('escalate_high_risk');

    await handleExpenseRecordReviewDecision(buildContext(), {
      claimId: 'CLM-0001',
      requestId,
      decision: 'approved',
      decidedBy: 'EMP-9001',
      decidedAt: '2026-11-29T10:00:00.000Z',
    });

    const caseRecords = loadCaseRecords(resolveWorkspaceCasesFilePath());
    expect(caseRecords).toHaveLength(1);
    expect(caseRecords[0].human_conclusion).toBe('confirmed');
  });

  it('writes a denied decision as a rejected case with rejection reason', async () => {
    const { requestId } = await createPendingApprovalRequest();

    await handleExpenseRecordReviewDecision(buildContext(), {
      claimId: 'CLM-0001',
      requestId,
      decision: 'denied',
      decidedBy: 'EMP-9002',
      decidedAt: '2026-11-29T11:00:00.000Z',
      note: 'not a duplicate claim',
    });

    const caseRecords = loadCaseRecords(resolveWorkspaceCasesFilePath());
    expect(caseRecords).toHaveLength(1);
    expect(caseRecords[0].human_conclusion).toBe('rejected');
    expect(caseRecords[0].rejection_reason).toBe('not a duplicate claim');
  });

  it('does not append a second case for a duplicate decision', async () => {
    const { requestId } = await createPendingApprovalRequest();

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

    expect(duplicateResult.isError).toBe(true);
    expect(loadCaseRecords(resolveWorkspaceCasesFilePath())).toHaveLength(1);
  });

  it('retrieves the learned case alongside the bundled fixtures', async () => {
    const { requestId } = await createPendingApprovalRequest();

    await handleExpenseRecordReviewDecision(buildContext(), {
      claimId: 'CLM-0001',
      requestId,
      decision: 'approved',
      decidedBy: 'EMP-9001',
      decidedAt: '2026-11-29T10:00:00.000Z',
    });

    const similarResult = await handleExpenseFindSimilarCases(buildContext(), {
      anomalyType: 'duplicate',
      documentKeys: { claim_id: 'CLM-0001' },
    });
    const structuredResult = readStructuredResult(similarResult);
    const items = structuredResult.items as Array<Record<string, unknown>>;

    expect(similarResult.isError).toBe(false);
    expect(structuredResult.dataset).toBe('workspace+synthetic');
    expect(structuredResult.workspace_case_count).toBe(1);
    expect(structuredResult.total).toBeGreaterThanOrEqual(1);
    expect(
      items.some(item => String(item.case_id).startsWith('CASE-CLM-0001-')),
    ).toBe(true);
  });
});
