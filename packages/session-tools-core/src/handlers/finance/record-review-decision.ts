import type { SessionToolContext } from '../../context.ts';
import type { ToolResult } from '../../types.ts';
import { errorResponse } from '../../response.ts';
import { appendApprovalDecision } from '../../domains/finance-expense/review/store.ts';
import { appendFinanceAuditEvent } from '../../domains/finance-expense/audit/audit-log.ts';
import { writeCaseRecordForDecision } from '../../domains/finance-expense/knowledge/case-memory-writeback.ts';
import type { CaseMemoryWriteStatus } from '../../domains/finance-expense/knowledge/case-memory-writeback.ts';

export interface ExpenseRecordReviewDecisionArgs {
  claimId: string;
  requestId: string;
  decision: 'approved' | 'denied';
  decidedBy: string;
  decidedAt?: string;
  note?: string;
}

function isExpenseRecordReviewDecisionArgs(
  args: unknown,
): args is ExpenseRecordReviewDecisionArgs {
  if (typeof args !== 'object' || args === null) {
    return false;
  }

  const candidate = args as Record<string, unknown>;

  if (typeof candidate.claimId !== 'string' || candidate.claimId.length === 0) {
    return false;
  }
  if (typeof candidate.requestId !== 'string' || candidate.requestId.length === 0) {
    return false;
  }
  if (candidate.decision !== 'approved' && candidate.decision !== 'denied') {
    return false;
  }
  if (typeof candidate.decidedBy !== 'string' || candidate.decidedBy.length === 0) {
    return false;
  }
  if (candidate.decidedAt !== undefined) {
    if (
      typeof candidate.decidedAt !== 'string' ||
      Number.isNaN(Date.parse(candidate.decidedAt))
    ) {
      return false;
    }
  }
  if (candidate.note !== undefined && typeof candidate.note !== 'string') {
    return false;
  }

  return true;
}

export async function handleExpenseRecordReviewDecision(
  ctx: SessionToolContext,
  args: ExpenseRecordReviewDecisionArgs,
): Promise<ToolResult> {
  if (!isExpenseRecordReviewDecisionArgs(args)) {
    return errorResponse(
      'INVALID_ARGUMENT: claimId, requestId, decision and decidedBy are required',
    );
  }

  const decisionWriteResult = appendApprovalDecision(ctx, args.claimId, {
    requestId: args.requestId,
    decision: args.decision,
    decidedBy: args.decidedBy,
    decidedAt: args.decidedAt ?? new Date().toISOString(),
    note: args.note,
  });

  if (decisionWriteResult.status === 'trace_not_found') {
    return errorResponse(`NOT_FOUND: no review trace exists for claim ${args.claimId}`);
  }

  if (decisionWriteResult.status === 'request_not_found') {
    return errorResponse(
      `NOT_FOUND: approval request ${args.requestId} is not present in any review trace for claim ${args.claimId}`,
    );
  }

  if (decisionWriteResult.status === 'duplicate_decision') {
    return errorResponse(
      `INVALID_ARGUMENT: approval request ${args.requestId} already has a decision`,
    );
  }

  if (decisionWriteResult.status === 'lock_timeout') {
    return errorResponse(
      'SOURCE_UNAVAILABLE: review trace is locked by another process; retry',
    );
  }

  if (decisionWriteResult.status === 'write_failed' || !decisionWriteResult.trace) {
    return errorResponse('SOURCE_UNAVAILABLE: review trace could not be written');
  }

  const recordedDecision = decisionWriteResult.trace.decisions.find(
    decision => decision.request_id === args.requestId,
  );
  const approvalRequest = decisionWriteResult.trace.approval_requests.find(
    request => request.request_id === args.requestId,
  );
  const caseMemoryStatus: CaseMemoryWriteStatus =
    recordedDecision && approvalRequest
      ? writeCaseRecordForDecision(
          ctx,
          decisionWriteResult.trace,
          approvalRequest,
          recordedDecision,
        )
      : 'skipped';

  appendFinanceAuditEvent(ctx, {
    type: 'decision_recorded',
    claim_id: args.claimId,
    review_id: decisionWriteResult.trace.review_id,
    request_id: args.requestId,
    actor_id: args.decidedBy,
    decision: args.decision,
  });

  return {
    content: [
      {
        type: 'text',
        text: `Recorded human decision ${args.decision} for request ${args.requestId}. review_id=${decisionWriteResult.trace.review_id} case_memory=${caseMemoryStatus}`,
      },
    ],
    structuredContent: {
      claimId: args.claimId,
      review_id: decisionWriteResult.trace.review_id,
      request_id: args.requestId,
      decision: args.decision,
      status: 'recorded',
      case_memory: caseMemoryStatus,
    },
    isError: false,
  };
}
