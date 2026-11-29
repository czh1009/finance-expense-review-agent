import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionToolContext } from '../../../context.ts';
import {
  isPathWithinDirectory,
  isPathWithinDirectoryForCreation,
} from '../../../runtime/path-security.ts';
import { ensurePrivateDirectory } from '../security/permissions.ts';
import { ReviewTraceSchema } from './trace.ts';
import type {
  ReviewTrace,
  ReviewTraceApprovalRequest,
  ReviewTraceDecision,
  ReviewTraceReviewer,
} from './trace.ts';

export function resolveReviewDirectoryPath(ctx: SessionToolContext): string {
  const dataDirectoryPath = ctx.dataPath ?? join(ctx.workspacePath, 'data');
  return join(dataDirectoryPath, 'finance', 'reviews');
}

export function buildReviewId(claimId: string, startedAt: string): string {
  const compactTimestamp = startedAt.replace(/[^0-9A-Za-z]/g, '');
  return `${claimId}-${compactTimestamp}`;
}

export function writeReviewTrace(ctx: SessionToolContext, trace: ReviewTrace): boolean {
  const parsedTrace = ReviewTraceSchema.safeParse(trace);
  if (!parsedTrace.success) {
    return false;
  }

  const reviewDirectoryPath = resolveReviewDirectoryPath(ctx);
  const traceFilePath = join(reviewDirectoryPath, `${parsedTrace.data.review_id}.json`);
  if (!isPathWithinDirectoryForCreation(traceFilePath, ctx.workspacePath)) {
    return false;
  }
  mkdirSync(reviewDirectoryPath, { recursive: true });
  ensurePrivateDirectory(reviewDirectoryPath);
  ctx.fs.writeFile(traceFilePath, JSON.stringify(parsedTrace.data, null, 2));
  return true;
}

export function readReviewTrace(
  ctx: SessionToolContext,
  reviewId: string,
): ReviewTrace | null {
  const traceFilePath = join(resolveReviewDirectoryPath(ctx), `${reviewId}.json`);
  if (!isPathWithinDirectory(traceFilePath, ctx.workspacePath)) {
    return null;
  }
  if (!ctx.fs.exists(traceFilePath)) {
    return null;
  }

  try {
    const parsedTrace: unknown = JSON.parse(ctx.fs.readFile(traceFilePath));
    const traceResult = ReviewTraceSchema.safeParse(parsedTrace);
    return traceResult.success ? traceResult.data : null;
  } catch {
    return null;
  }
}

export function writeReviewerResult(
  ctx: SessionToolContext,
  reviewId: string,
  reviewer: ReviewTraceReviewer,
): ReviewTrace | null {
  const existingTrace = readReviewTrace(ctx, reviewId);
  if (!existingTrace) {
    return null;
  }

  const updatedTrace: ReviewTrace = {
    ...existingTrace,
    reviewer,
  };

  return writeReviewTrace(ctx, updatedTrace) ? updatedTrace : null;
}

export function findLatestReviewTraceForClaim(
  ctx: SessionToolContext,
  claimId: string,
): ReviewTrace | null {
  const reviewDirectoryPath = resolveReviewDirectoryPath(ctx);
  if (
    !ctx.fs.exists(reviewDirectoryPath) ||
    !isPathWithinDirectory(reviewDirectoryPath, ctx.workspacePath)
  ) {
    return null;
  }

  const reviewFileNames = ctx.fs
    .readdir(reviewDirectoryPath)
    .filter((fileName: string) => fileName.endsWith('.json'));
  const matchingTraces: ReviewTrace[] = [];

  for (const reviewFileName of reviewFileNames) {
    try {
      const parsedTrace: unknown = JSON.parse(
        ctx.fs.readFile(join(reviewDirectoryPath, reviewFileName)),
      );
      const traceResult = ReviewTraceSchema.safeParse(parsedTrace);
      if (traceResult.success && traceResult.data.claim_id === claimId) {
        matchingTraces.push(traceResult.data);
      }
    } catch {
      continue;
    }
  }

  if (matchingTraces.length === 0) {
    return null;
  }

  matchingTraces.sort((leftTrace, rightTrace) => {
    return Date.parse(rightTrace.started_at) - Date.parse(leftTrace.started_at);
  });
  return matchingTraces[0] ?? null;
}

export function appendApprovalRequest(
  ctx: SessionToolContext,
  claimId: string,
  approvalRequest: ReviewTraceApprovalRequest,
): ReviewTrace | null {
  const latestTrace = findLatestReviewTraceForClaim(ctx, claimId);
  if (!latestTrace) {
    return null;
  }

  const updatedTrace: ReviewTrace = {
    ...latestTrace,
    approval_requests: [...latestTrace.approval_requests, approvalRequest],
  };

  return writeReviewTrace(ctx, updatedTrace) ? updatedTrace : null;
}

export interface ApprovalDecisionInput {
  requestId: string;
  decision: 'approved' | 'denied';
  decidedBy: string;
  decidedAt: string;
  note?: string;
}

export type ApprovalDecisionWriteStatus =
  | 'written'
  | 'trace_not_found'
  | 'request_not_found'
  | 'duplicate_decision'
  | 'write_failed';

export interface ApprovalDecisionWriteResult {
  status: ApprovalDecisionWriteStatus;
  trace: ReviewTrace | null;
}

export function appendApprovalDecision(
  ctx: SessionToolContext,
  claimId: string,
  decisionInput: ApprovalDecisionInput,
): ApprovalDecisionWriteResult {
  const latestTrace = findLatestReviewTraceForClaim(ctx, claimId);
  if (!latestTrace) {
    return { status: 'trace_not_found', trace: null };
  }

  const approvalRequest = latestTrace.approval_requests.find(
    request => request.request_id === decisionInput.requestId,
  );
  if (!approvalRequest) {
    return { status: 'request_not_found', trace: null };
  }

  const hasDecision = latestTrace.decisions.some(
    decision => decision.request_id === decisionInput.requestId,
  );
  if (hasDecision) {
    return { status: 'duplicate_decision', trace: latestTrace };
  }

  const decision: ReviewTraceDecision = {
    request_id: decisionInput.requestId,
    action: approvalRequest.action,
    decision: decisionInput.decision,
    actor: 'human',
    actor_id: decisionInput.decidedBy,
    note: decisionInput.note,
    at: decisionInput.decidedAt,
  };
  const updatedTrace: ReviewTrace = {
    ...latestTrace,
    decisions: [...latestTrace.decisions, decision],
  };

  return writeReviewTrace(ctx, updatedTrace)
    ? { status: 'written', trace: updatedTrace }
    : { status: 'write_failed', trace: null };
}
