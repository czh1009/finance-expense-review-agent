import { randomUUID } from 'node:crypto';
import { mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionToolContext } from '../../../context.ts';
import {
  isPathWithinDirectory,
  isPathWithinDirectoryForCreation,
} from '../../../runtime/path-security.ts';
import { ensurePrivateDirectory } from '../security/permissions.ts';
import { redactReviewTrace } from '../security/redaction.ts';
import { ReviewLockTimeoutError, withClaimReviewLock } from './claim-lock.ts';
import { resolveReviewDirectoryPath } from './paths.ts';
import { ReviewTraceSchema } from './trace.ts';
import type {
  ReviewTrace,
  ReviewTraceApprovalRequest,
  ReviewTraceDecision,
  ReviewTraceReviewer,
} from './trace.ts';

export { resolveReviewDirectoryPath } from './paths.ts';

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

  const tempFilePath = `${traceFilePath}.${process.pid}.${randomUUID()}.tmp`;
  if (!isPathWithinDirectoryForCreation(tempFilePath, ctx.workspacePath)) {
    return false;
  }

  mkdirSync(reviewDirectoryPath, { recursive: true });
  ensurePrivateDirectory(reviewDirectoryPath);

  try {
    ctx.fs.writeFile(tempFilePath, JSON.stringify(redactReviewTrace(parsedTrace.data), null, 2));
    renameSync(tempFilePath, traceFilePath);
    return true;
  } catch {
    try {
      unlinkSync(tempFilePath);
    } catch {
      // The temp file may not exist if the write failed before creating it.
    }
    return false;
  }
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

  return withClaimReviewLock<ReviewTrace | null>(ctx, existingTrace.claim_id, () => {
    const lockedTrace = readReviewTrace(ctx, reviewId);
    if (!lockedTrace) {
      return null;
    }

    const updatedTrace: ReviewTrace = {
      ...lockedTrace,
      reviewer,
    };

    return writeReviewTrace(ctx, updatedTrace) ? updatedTrace : null;
  });
}

export function findReviewTracesForClaim(
  ctx: SessionToolContext,
  claimId: string,
): ReviewTrace[] {
  const reviewDirectoryPath = resolveReviewDirectoryPath(ctx);
  if (
    !ctx.fs.exists(reviewDirectoryPath) ||
    !isPathWithinDirectory(reviewDirectoryPath, ctx.workspacePath)
  ) {
    return [];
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

  matchingTraces.sort((leftTrace, rightTrace) => {
    return Date.parse(rightTrace.started_at) - Date.parse(leftTrace.started_at);
  });
  return matchingTraces;
}

export function findLatestReviewTraceForClaim(
  ctx: SessionToolContext,
  claimId: string,
): ReviewTrace | null {
  return findReviewTracesForClaim(ctx, claimId)[0] ?? null;
}

export function appendApprovalRequest(
  ctx: SessionToolContext,
  claimId: string,
  approvalRequest: ReviewTraceApprovalRequest,
): ReviewTrace | null {
  if (!findLatestReviewTraceForClaim(ctx, claimId)) {
    return null;
  }

  return withClaimReviewLock<ReviewTrace | null>(ctx, claimId, () => {
    const latestTrace = findLatestReviewTraceForClaim(ctx, claimId);
    if (!latestTrace) {
      return null;
    }

    const updatedTrace: ReviewTrace = {
      ...latestTrace,
      approval_requests: [...latestTrace.approval_requests, approvalRequest],
    };

    return writeReviewTrace(ctx, updatedTrace) ? updatedTrace : null;
  });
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
  | 'lock_timeout'
  | 'write_failed';

export interface ApprovalDecisionWriteResult {
  status: ApprovalDecisionWriteStatus;
  trace: ReviewTrace | null;
}

interface ApprovalRequestLocation {
  trace: ReviewTrace;
  approvalRequest: ReviewTraceApprovalRequest;
  hasDecision: boolean;
}

export function appendApprovalDecision(
  ctx: SessionToolContext,
  claimId: string,
  decisionInput: ApprovalDecisionInput,
): ApprovalDecisionWriteResult {
  if (findReviewTracesForClaim(ctx, claimId).length === 0) {
    return { status: 'trace_not_found', trace: null };
  }

  try {
    return withClaimReviewLock<ApprovalDecisionWriteResult>(ctx, claimId, () => {
      const traces = findReviewTracesForClaim(ctx, claimId);
      if (traces.length === 0) {
        return { status: 'trace_not_found', trace: null };
      }

      const matchingLocations: ApprovalRequestLocation[] = [];
      for (const trace of traces) {
        const approvalRequest = trace.approval_requests.find(
          request => request.request_id === decisionInput.requestId,
        );
        if (!approvalRequest) {
          continue;
        }
        matchingLocations.push({
          trace,
          approvalRequest,
          hasDecision: trace.decisions.some(
            decision => decision.request_id === decisionInput.requestId,
          ),
        });
      }

      if (matchingLocations.length === 0) {
        return { status: 'request_not_found', trace: null };
      }

      const decidedLocation = matchingLocations.find(location => location.hasDecision);
      if (decidedLocation) {
        return { status: 'duplicate_decision', trace: decidedLocation.trace };
      }

      const targetLocation = matchingLocations[0];
      if (!targetLocation) {
        return { status: 'request_not_found', trace: null };
      }

      const decision: ReviewTraceDecision = {
        request_id: decisionInput.requestId,
        action: targetLocation.approvalRequest.action,
        decision: decisionInput.decision,
        actor: 'human',
        actor_id: decisionInput.decidedBy,
        note: decisionInput.note,
        at: decisionInput.decidedAt,
      };
      const updatedTrace: ReviewTrace = {
        ...targetLocation.trace,
        decisions: [...targetLocation.trace.decisions, decision],
      };

      return writeReviewTrace(ctx, updatedTrace)
        ? { status: 'written', trace: updatedTrace }
        : { status: 'write_failed', trace: null };
    });
  } catch (error) {
    if (error instanceof ReviewLockTimeoutError) {
      return { status: 'lock_timeout', trace: null };
    }
    throw error;
  }
}
