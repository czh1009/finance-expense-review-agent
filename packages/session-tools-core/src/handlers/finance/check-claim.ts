import { createHash } from 'node:crypto';
import type { SessionToolContext } from '../../context.ts';
import type { ToolResult } from '../../types.ts';
import { errorResponse } from '../../response.ts';
import {
  createExpenseFixtureConnectors,
  resolveWorkspaceExpenseDataDirectory,
} from '../../domains/finance-expense/connectors/index.ts';
import { loadClaimReviewInput, runChecks, SUPPORTED_CHECK_NAMES } from '../../domains/finance-expense/review/verdict.ts';
import type { SupportedCheckName } from '../../domains/finance-expense/review/verdict.ts';
import { buildReviewId, writeReviewTrace } from '../../domains/finance-expense/review/store.ts';
import {
  FINANCE_CONTENT_TRUST,
  withFinanceUntrustedNotice,
} from '../../domains/finance-expense/security/untrusted-content.ts';
import { appendFinanceAuditEvent } from '../../domains/finance-expense/audit/audit-log.ts';
import type { ReviewTrace } from '../../domains/finance-expense/review/trace.ts';
import type { ReviewTraceInputSnapshot } from '../../domains/finance-expense/review/trace.ts';
import {
  buildEvidenceSummary,
  enforceEvidenceSummaryBudget,
} from '../../domains/finance-expense/context/evidence-summary.ts';
import { writeContextArtifact } from '../../domains/finance-expense/context/context-artifact.ts';
import {
  buildReviewPlan,
  verifyEvidenceSufficiency,
} from '../../domains/finance-expense/review/orchestrator.ts';

export interface ExpenseCheckClaimArgs {
  claimId: string;
  checks?: string[];
}

function isExpenseCheckClaimArgs(args: unknown): args is ExpenseCheckClaimArgs {
  if (typeof args !== 'object' || args === null) {
    return false;
  }
  const candidate = args as Record<string, unknown>;
  if (typeof candidate.claimId !== 'string' || candidate.claimId.length === 0) {
    return false;
  }
  if (candidate.checks === undefined) {
    return true;
  }
  if (!Array.isArray(candidate.checks)) {
    return false;
  }
  return candidate.checks.every(
    checkName =>
      typeof checkName === 'string' &&
      (SUPPORTED_CHECK_NAMES as readonly string[]).includes(checkName),
  );
}

function digestArguments(args: unknown): string {
  return createHash('sha256').update(JSON.stringify(args)).digest('hex');
}

export async function handleExpenseCheckClaim(
  ctx: SessionToolContext,
  args: ExpenseCheckClaimArgs,
): Promise<ToolResult> {
  if (!isExpenseCheckClaimArgs(args)) {
    return errorResponse(
      `INVALID_ARGUMENT: claimId must be a non-empty string; checks must be a subset of ${SUPPORTED_CHECK_NAMES.join(', ')}`,
    );
  }

  const workspaceExpenseData = resolveWorkspaceExpenseDataDirectory(ctx.workspacePath);
  const connectors = createExpenseFixtureConnectors({
    readTextFile: filePath => ctx.fs.readFile(filePath),
    readCurrentTime: () => new Date(),
    fixturesDirectoryPath: workspaceExpenseData?.directoryPath,
    purchaseOrderFileName: workspaceExpenseData?.purchaseOrderFileName,
  });

  const ruleInput = await loadClaimReviewInput(args.claimId, connectors);
  if (!ruleInput) {
    appendFinanceAuditEvent(ctx, {
      type: 'review_failed',
      claim_id: args.claimId,
      error_code: 'NOT_FOUND',
    });
    return errorResponse(`NOT_FOUND: claim ${args.claimId} is not present in fixtures`);
  }

  appendFinanceAuditEvent(ctx, {
    type: 'review_started',
    claim_id: args.claimId,
  });
  const startedAt = new Date().toISOString();
  const checkOutput = runChecks(
    ruleInput,
    args.checks as SupportedCheckName[] | undefined,
    () => new Date(startedAt),
  );
  const reviewId = buildReviewId(checkOutput.claimId, startedAt);
  const failedCheckNames = checkOutput.results
    .filter(checkResult => checkResult.status === 'fail')
    .map(checkResult => checkResult.check);
  const insufficientCheckNames = checkOutput.results
    .filter(checkResult => checkResult.status === 'insufficient_evidence')
    .map(checkResult => checkResult.check);
  const verification = verifyEvidenceSufficiency(checkOutput.results);
  const reviewPlan = buildReviewPlan(
    checkOutput.claimId,
    args.checks as SupportedCheckName[] | undefined,
    { readCurrentTime: () => new Date(startedAt) },
  );

  const inputSnapshot: ReviewTraceInputSnapshot = {
    claim: ruleInput.claim,
    invoices: ruleInput.invoices,
    contract: ruleInput.contract,
    po: ruleInput.purchaseOrder,
    travel: ruleInput.travel,
  };
  const evidenceSummaryBudget = enforceEvidenceSummaryBudget(
    buildEvidenceSummary(ruleInput),
  );
  const contextArtifact = writeContextArtifact(ctx, reviewId, inputSnapshot);

  const reviewTrace: ReviewTrace = {
    review_id: reviewId,
    claim_id: checkOutput.claimId,
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    input_snapshot: inputSnapshot,
    tool_calls: [
      {
        name: 'expense_check_claim',
        at: startedAt,
        args_digest: digestArguments(args),
        result_status: checkOutput.overall,
      },
    ],
    checks: checkOutput.results,
    conclusion: {
      overall: checkOutput.overall,
      anomaly_candidates: failedCheckNames,
      supplement_suggestions: insufficientCheckNames.map(
        checkName => `collect evidence for ${checkName}`,
      ),
    },
    approval_requests: [],
    decisions: [],
  };
  const traceWritten = writeReviewTrace(ctx, reviewTrace);
  appendFinanceAuditEvent(ctx, {
    type: traceWritten ? 'review_finished' : 'review_failed',
    claim_id: checkOutput.claimId,
    review_id: reviewId,
    overall: checkOutput.overall,
    ...(traceWritten ? {} : { error_code: 'TRACE_WRITE_FAILED' }),
  });

  return {
    content: [
      {
        type: 'text',
        text: withFinanceUntrustedNotice(
          `Ran ${checkOutput.results.length} check(s) for claim ${checkOutput.claimId}. overall=${checkOutput.overall}. review_id=${reviewId}. ` +
            `evidence_summary_tokens=${evidenceSummaryBudget.estimated_tokens}/${evidenceSummaryBudget.max_tokens}. ` +
            `evidence_sufficient=${verification.sufficient}. ` +
            `full_input=${contextArtifact.relative_path ?? 'unavailable (see review trace)'}.`,
        ),
      },
    ],
    structuredContent: {
      claimId: checkOutput.claimId,
      results: checkOutput.results,
      overall: checkOutput.overall,
      generated_at: checkOutput.generated_at,
      review_id: reviewId,
      trace_status: traceWritten ? 'written' : 'unavailable',
      evidence_summary: evidenceSummaryBudget.summary,
      context_budget: {
        estimated_tokens: evidenceSummaryBudget.estimated_tokens,
        max_tokens: evidenceSummaryBudget.max_tokens,
        within_budget: evidenceSummaryBudget.within_budget,
        truncated_fields: evidenceSummaryBudget.truncated_fields,
      },
      context_artifact: contextArtifact,
      review_plan: reviewPlan,
      verification,
      content_trust: FINANCE_CONTENT_TRUST,
    },
    isError: false,
  };
}
