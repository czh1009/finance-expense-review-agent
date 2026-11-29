import type { SessionToolContext } from '../../context.ts';
import type { ToolResult } from '../../types.ts';
import { errorResponse } from '../../response.ts';
import { readReviewTrace } from '../../domains/finance-expense/review/store.ts';
import {
  FINANCE_CONTENT_TRUST,
  withFinanceUntrustedNotice,
} from '../../domains/finance-expense/security/untrusted-content.ts';

export interface ExpenseGetReviewTraceArgs {
  reviewId?: string;
}

function isExpenseGetReviewTraceArgs(args: unknown): args is { reviewId: string } {
  if (typeof args !== 'object' || args === null) {
    return false;
  }
  const candidate = args as Record<string, unknown>;
  return typeof candidate.reviewId === 'string' && candidate.reviewId.length > 0;
}

export async function handleExpenseGetReviewTrace(
  ctx: SessionToolContext,
  args: ExpenseGetReviewTraceArgs,
): Promise<ToolResult> {
  if (!isExpenseGetReviewTraceArgs(args)) {
    return errorResponse('INVALID_ARGUMENT: reviewId must be a non-empty string');
  }

  const reviewTrace = readReviewTrace(ctx, args.reviewId);
  if (!reviewTrace) {
    return errorResponse(`NOT_FOUND: review trace ${args.reviewId} is not readable`);
  }

  return {
    content: [
      {
        type: 'text',
        text: withFinanceUntrustedNotice(
          `Read review trace ${reviewTrace.review_id} for claim ${reviewTrace.claim_id}. overall=${reviewTrace.conclusion.overall}`,
        ),
      },
    ],
    structuredContent: {
      review_id: reviewTrace.review_id,
      claim_id: reviewTrace.claim_id,
      started_at: reviewTrace.started_at,
      finished_at: reviewTrace.finished_at,
      input_snapshot: reviewTrace.input_snapshot,
      tool_calls: reviewTrace.tool_calls,
      checks: reviewTrace.checks,
      conclusion: reviewTrace.conclusion,
      approval_requests: reviewTrace.approval_requests,
      decisions: reviewTrace.decisions,
      reviewer: reviewTrace.reviewer,
      content_trust: FINANCE_CONTENT_TRUST,
    },
    isError: false,
  };
}
