import type { SessionToolContext } from '../../../context.ts';
import type { CheckResult } from '../schema/common.ts';
import { lookupPolicy, resolveWorkspacePoliciesDirectoryPath } from '../knowledge/policy-library.ts';
import { readReviewTrace, resolveReviewDirectoryPath } from './store.ts';
import { listReviewTracePage } from './repository.ts';
import type { ReviewTrace, ReviewTraceApprovalRequest } from './trace.ts';

const REVIEW_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export interface PendingApprovalItem {
  request_id: string;
  review_id: string;
  claim_id: string;
  action: string;
  anomaly_type: string;
  impact_amount_minor: number;
  currency: string;
  impact_project: string;
  suggested_action: string;
  evidence_count: number;
  requested_at: string;
  claim_submitted_at: string;
  employee_id: string;
  cost_center: string;
  expense_date: string;
}

export interface ApprovalDetailEvidence {
  artifact: string;
  id: string;
  field?: string;
  snippet?: string;
}

export interface ApprovalDetailCheck {
  check: string;
  status: CheckResult['status'];
  expected?: string;
  actual?: string;
  reason: string;
  evidence: ApprovalDetailEvidence[];
}

export interface ApprovalDetailRequest {
  request_id: string;
  action: string;
  status: string;
  requested_at: string;
  payload: Record<string, unknown>;
}

export interface ApprovalDetailDecision {
  request_id: string;
  action: string;
  decision: 'approved' | 'denied';
  actor_id: string;
  note?: string;
  at: string;
}

export interface ApprovalPolicyClause {
  clause_id: string;
  version: string;
  title: string;
  status: 'current' | 'expired';
  text: string;
  effective_from: string;
  effective_to?: string;
}

export interface ApprovalDetail {
  review_id: string;
  claim_id: string;
  started_at: string;
  finished_at?: string;
  claim: {
    claim_id: string;
    employee_id: string;
    project_id: string;
    cost_center: string;
    amount_minor: number;
    currency: string;
    submitted_at: string;
    expense_date: string;
  };
  checks: ApprovalDetailCheck[];
  conclusion: {
    overall: CheckResult['status'];
    anomaly_candidates: string[];
    supplement_suggestions: string[];
  };
  approval_requests: ApprovalDetailRequest[];
  decisions: ApprovalDetailDecision[];
  policy_clauses: ApprovalPolicyClause[];
  reviewer?: {
    verdict: 'approve' | 'reject' | 'need_more_evidence';
    reasons: string[];
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function readInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined;
}

function buildPendingApprovalItem(
  trace: ReviewTrace,
  request: ReviewTraceApprovalRequest,
): PendingApprovalItem {
  const claim = trace.input_snapshot.claim;
  const payload = asRecord(request.payload);
  const impactAmount = asRecord(payload?.impactAmount);
  const evidenceRefs = Array.isArray(payload?.evidenceRefs) ? payload.evidenceRefs : [];

  return {
    request_id: request.request_id,
    review_id: trace.review_id,
    claim_id: trace.claim_id,
    action: request.action,
    anomaly_type:
      readString(payload?.anomalyType) ?? trace.conclusion.anomaly_candidates[0] ?? 'unknown',
    impact_amount_minor:
      readInteger(impactAmount?.amount_minor) ?? claim.amount.amount_minor,
    currency: readString(impactAmount?.currency) ?? claim.amount.currency,
    impact_project: readString(payload?.impactProject) ?? claim.project_id,
    suggested_action: readString(payload?.suggestedAction) ?? '',
    evidence_count: evidenceRefs.length,
    requested_at: request.requested_at,
    claim_submitted_at: claim.submitted_at,
    employee_id: claim.employee_id,
    cost_center: claim.cost_center,
    expense_date: claim.expense_date,
  };
}

export function listPendingApprovalRequests(
  ctx: SessionToolContext,
): PendingApprovalItem[] {
  const reviewDirectoryPath = resolveReviewDirectoryPath(ctx);
  if (!ctx.fs.exists(reviewDirectoryPath)) {
    return [];
  }

  const reviewFileNames = ctx.fs
    .readdir(reviewDirectoryPath)
    .filter((fileName: string) => fileName.endsWith('.json'));
  const traces: ReviewTrace[] = [];

  for (const reviewFileName of reviewFileNames) {
    const trace = readReviewTrace(ctx, reviewFileName.slice(0, -'.json'.length));
    if (trace) {
      traces.push(trace);
    }
  }

  traces.sort((leftTrace, rightTrace) => {
    return Date.parse(rightTrace.started_at) - Date.parse(leftTrace.started_at);
  });

  return buildPendingItemsFromTraces(traces);
}

export interface PendingApprovalPage {
  items: PendingApprovalItem[];
  next_cursor?: string;
}

export function listPendingApprovalRequestsPage(
  ctx: SessionToolContext,
  limit?: number,
  cursor?: string,
): PendingApprovalPage {
  const tracePage = listReviewTracePage(ctx, { limit, cursor });
  const pendingItems = buildPendingItemsFromTraces(tracePage.items);

  return {
    items: pendingItems,
    ...(tracePage.next_cursor === undefined
      ? {}
      : { next_cursor: tracePage.next_cursor }),
  };
}

function buildPendingItemsFromTraces(traces: ReviewTrace[]): PendingApprovalItem[] {
  const seenRequestIds = new Set<string>();
  const pendingItems: PendingApprovalItem[] = [];
  for (const trace of traces) {
    const decidedRequestIds = new Set(trace.decisions.map(decision => decision.request_id));
    for (const approvalRequest of trace.approval_requests) {
      if (seenRequestIds.has(approvalRequest.request_id)) {
        continue;
      }
      seenRequestIds.add(approvalRequest.request_id);
      if (
        approvalRequest.status !== 'pending' ||
        decidedRequestIds.has(approvalRequest.request_id)
      ) {
        continue;
      }
      pendingItems.push(buildPendingApprovalItem(trace, approvalRequest));
    }
  }

  pendingItems.sort((leftItem, rightItem) => {
    const requestedOrder =
      Date.parse(rightItem.requested_at) - Date.parse(leftItem.requested_at);
    return requestedOrder !== 0
      ? requestedOrder
      : leftItem.request_id.localeCompare(rightItem.request_id);
  });

  return pendingItems;
}

export function buildApprovalDetail(
  ctx: SessionToolContext,
  reviewId: string,
  readCurrentTime: () => Date = () => new Date(),
): ApprovalDetail | null {
  if (!REVIEW_ID_PATTERN.test(reviewId)) {
    return null;
  }

  const trace = readReviewTrace(ctx, reviewId);
  if (!trace) {
    return null;
  }

  const decidedRequestIds = new Set(trace.decisions.map(decision => decision.request_id));
  const pendingRequests = trace.approval_requests.filter(
    request => !decidedRequestIds.has(request.request_id),
  );
  const policySourceRequest =
    pendingRequests.at(-1) ?? trace.approval_requests.at(-1);
  const policySourcePayload = asRecord(policySourceRequest?.payload);
  const anomalyType =
    readString(policySourcePayload?.anomalyType) ??
    trace.conclusion.anomaly_candidates[0] ??
    '';
  const policyClauses = lookupPolicy(
    anomalyType,
    resolveWorkspacePoliciesDirectoryPath(ctx.workspacePath),
    readCurrentTime,
  )
    .slice(0, 3)
    .map(policyHit => ({
      clause_id: policyHit.clause_id,
      version: policyHit.version,
      title: policyHit.title,
      status: policyHit.status,
      text: policyHit.text,
      effective_from: policyHit.effective_from,
      ...(policyHit.effective_to === undefined
        ? {}
        : { effective_to: policyHit.effective_to }),
    }));

  return {
    review_id: trace.review_id,
    claim_id: trace.claim_id,
    started_at: trace.started_at,
    ...(trace.finished_at === undefined ? {} : { finished_at: trace.finished_at }),
    claim: {
      claim_id: trace.input_snapshot.claim.claim_id,
      employee_id: trace.input_snapshot.claim.employee_id,
      project_id: trace.input_snapshot.claim.project_id,
      cost_center: trace.input_snapshot.claim.cost_center,
      amount_minor: trace.input_snapshot.claim.amount.amount_minor,
      currency: trace.input_snapshot.claim.amount.currency,
      submitted_at: trace.input_snapshot.claim.submitted_at,
      expense_date: trace.input_snapshot.claim.expense_date,
    },
    checks: trace.checks.map(check => ({
      check: check.check,
      status: check.status,
      ...(check.expected === undefined ? {} : { expected: check.expected }),
      ...(check.actual === undefined ? {} : { actual: check.actual }),
      reason: check.reason,
      evidence: check.evidence.map(evidenceRef => ({
        artifact: evidenceRef.artifact,
        id: evidenceRef.id,
        ...(evidenceRef.field === undefined ? {} : { field: evidenceRef.field }),
        ...(evidenceRef.snippet === undefined ? {} : { snippet: evidenceRef.snippet }),
      })),
    })),
    conclusion: {
      overall: trace.conclusion.overall,
      anomaly_candidates: [...trace.conclusion.anomaly_candidates],
      supplement_suggestions: [...trace.conclusion.supplement_suggestions],
    },
    approval_requests: trace.approval_requests.map(request => ({
      request_id: request.request_id,
      action: request.action,
      status: request.status,
      requested_at: request.requested_at,
      payload: { ...request.payload },
    })),
    decisions: trace.decisions.map(decision => ({
      request_id: decision.request_id,
      action: decision.action,
      decision: decision.decision,
      actor_id: decision.actor_id,
      ...(decision.note === undefined ? {} : { note: decision.note }),
      at: decision.at,
    })),
    policy_clauses: policyClauses,
    ...(trace.reviewer === undefined
      ? {}
      : { reviewer: { verdict: trace.reviewer.verdict, reasons: [...trace.reviewer.reasons] } }),
  };
}
