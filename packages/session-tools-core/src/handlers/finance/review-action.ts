import type { SessionToolContext } from '../../context.ts';
import type { ToolResult } from '../../types.ts';
import { errorResponse } from '../../response.ts';
import { findFinanceActionPolicy } from '../../domains/finance-expense/permission/action-policy.ts';
import { appendApprovalRequest } from '../../domains/finance-expense/review/store.ts';
import { appendFinanceAuditEvent } from '../../domains/finance-expense/audit/audit-log.ts';

export interface ExpenseRequestReviewActionArgs {
  claimId: string;
  action: string;
  anomalyType: string;
  evidenceRefs: string[];
  suggestedAction: string;
  impactAmount: { amount_minor: number; currency: string };
  impactProject: string;
  note?: string;
}

const ANOMALY_TYPE_NAMES = [
  'duplicate',
  'split',
  'fake_invoice',
  'over_budget',
  'cross_project',
];

function isExpenseRequestReviewActionArgs(
  args: unknown,
): args is ExpenseRequestReviewActionArgs {
  if (typeof args !== 'object' || args === null) {
    return false;
  }
  const candidate = args as Record<string, unknown>;
  if (typeof candidate.claimId !== 'string' || candidate.claimId.length === 0) {
    return false;
  }
  if (typeof candidate.action !== 'string' || candidate.action.length === 0) {
    return false;
  }
  if (typeof candidate.suggestedAction !== 'string' || candidate.suggestedAction.length === 0) {
    return false;
  }
  if (typeof candidate.impactProject !== 'string' || candidate.impactProject.length === 0) {
    return false;
  }
  if (candidate.note !== undefined && typeof candidate.note !== 'string') {
    return false;
  }
  if (
    !Array.isArray(candidate.evidenceRefs) ||
    candidate.evidenceRefs.length === 0 ||
    !candidate.evidenceRefs.every(
      evidenceRef => typeof evidenceRef === 'string' && evidenceRef.length > 0,
    )
  ) {
    return false;
  }
  if (typeof candidate.impactAmount !== 'object' || candidate.impactAmount === null) {
    return false;
  }
  const impactAmount = candidate.impactAmount as Record<string, unknown>;
  if (
    typeof impactAmount.amount_minor !== 'number' ||
    !Number.isInteger(impactAmount.amount_minor)
  ) {
    return false;
  }
  if (typeof impactAmount.currency !== 'string' || impactAmount.currency.length === 0) {
    return false;
  }
  return true;
}

export async function handleExpenseRequestReviewAction(
  ctx: SessionToolContext,
  args: ExpenseRequestReviewActionArgs,
): Promise<ToolResult> {
  if (!isExpenseRequestReviewActionArgs(args)) {
    return errorResponse('INVALID_ARGUMENT: review action payload is incomplete');
  }

  if (!ANOMALY_TYPE_NAMES.includes(args.anomalyType)) {
    return errorResponse(`INVALID_ARGUMENT: anomalyType must be one of ${ANOMALY_TYPE_NAMES.join(', ')}`);
  }

  const actionPolicy = findFinanceActionPolicy(args.action);
  if (!actionPolicy) {
    return errorResponse(`INVALID_ARGUMENT: action ${args.action} is not in the finance action policy`);
  }

  if (actionPolicy.class === 'blocked') {
    return errorResponse(`ACTION_BLOCKED: ${actionPolicy.reason}`);
  }

  if (actionPolicy.class !== 'approval') {
    return errorResponse(`INVALID_ARGUMENT: action ${args.action} does not require approval`);
  }

  const requestedAt = new Date().toISOString();
  const requestId = `REQ-${args.claimId}-${requestedAt.replace(/[^0-9A-Za-z]/g, '')}`;
  const approvalRequest = {
    request_id: requestId,
    action: args.action,
    status: 'pending' as const,
    payload: {
      claimId: args.claimId,
      anomalyType: args.anomalyType,
      evidenceRefs: args.evidenceRefs,
      suggestedAction: args.suggestedAction,
      impactAmount: args.impactAmount,
      impactProject: args.impactProject,
      note: args.note,
    },
    requested_at: requestedAt,
  };

  const updatedTrace = appendApprovalRequest(ctx, args.claimId, approvalRequest);
  if (!updatedTrace) {
    return errorResponse(
      `NOT_FOUND: no review trace exists for claim ${args.claimId}; run expense_check_claim first`,
    );
  }
  appendFinanceAuditEvent(ctx, {
    type: 'approval_requested',
    claim_id: args.claimId,
    review_id: updatedTrace.review_id,
    request_id: requestId,
  });

  return {
    content: [
      {
        type: 'text',
        text: `Recorded approval request request_id=${requestId} review_id=${updatedTrace.review_id} with status pending.`,
      },
    ],
    structuredContent: {
      request_id: requestId,
      review_id: updatedTrace.review_id,
      action: args.action,
      status: 'pending',
    },
    isError: false,
  };
}
