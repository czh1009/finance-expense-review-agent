import type { SessionToolContext } from '../../context.ts';
import type { ToolResult } from '../../types.ts';
import { errorResponse } from '../../response.ts';
import { readReviewTrace, writeReviewerResult } from '../../domains/finance-expense/review/store.ts';
import { reviewTrace } from '../../domains/finance-expense/review/reviewer.ts';
import {
  FINANCE_CONTENT_TRUST,
  withFinanceUntrustedNotice,
} from '../../domains/finance-expense/security/untrusted-content.ts';

export interface ExpenseReviewTraceArgs {
  reviewId: string;
}

function isExpenseReviewTraceArgs(args: unknown): args is ExpenseReviewTraceArgs {
  if (typeof args !== 'object' || args === null) {
    return false;
  }
  const candidate = args as Record<string, unknown>;
  return typeof candidate.reviewId === 'string' && candidate.reviewId.length > 0;
}

export async function handleExpenseReviewTrace(
  ctx: SessionToolContext,
  args: ExpenseReviewTraceArgs,
): Promise<ToolResult> {
  if (!isExpenseReviewTraceArgs(args)) {
    return errorResponse('INVALID_ARGUMENT: reviewId must be a non-empty string');
  }

  const storedTrace = readReviewTrace(ctx, args.reviewId);
  if (!storedTrace) {
    return errorResponse(`NOT_FOUND: review ${args.reviewId} does not exist`);
  }

  const reviewerOutput = reviewTrace({ trace: storedTrace });
  const updatedTrace = writeReviewerResult(ctx, args.reviewId, {
    verdict: reviewerOutput.verdict,
    reasons: reviewerOutput.reasons,
  });
  if (!updatedTrace) {
    return errorResponse('SOURCE_UNAVAILABLE: review trace could not be written');
  }

  return {
    content: [
      {
        type: 'text',
        text: withFinanceUntrustedNotice(
          `Reviewer verdict=${reviewerOutput.verdict} for review ${args.reviewId}. The result is written to the trace.`,
        ),
      },
    ],
    structuredContent: {
      review_id: updatedTrace.review_id,
      claim_id: updatedTrace.claim_id,
      reviewer: updatedTrace.reviewer,
      asymmetric_evidence: reviewerOutput.asymmetric_evidence,
      trace_status: 'written',
      content_trust: FINANCE_CONTENT_TRUST,
    },
    isError: false,
  };
}
