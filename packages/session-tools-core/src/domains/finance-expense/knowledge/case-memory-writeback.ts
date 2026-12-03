import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { SessionToolContext } from '../../../context.ts';
import { isPathWithinDirectoryForCreation } from '../../../runtime/path-security.ts';
import type { CheckName, EvidenceRef } from '../schema/common.ts';
import type {
  ReviewTrace,
  ReviewTraceApprovalRequest,
  ReviewTraceDecision,
} from '../review/trace.ts';
import { ensurePrivateDirectory } from '../security/permissions.ts';
import {
  CaseAnomalyTypeSchema,
  appendCaseRecord,
  resolveWorkspaceCaseMemoryPath,
} from './case-memory.ts';
import type {
  CaseAnomalyType,
  CaseHumanConclusion,
  CaseRecord,
} from './case-memory.ts';

export type CaseMemoryWriteStatus = 'written' | 'skipped' | 'failed';

const MAX_CASE_EVIDENCE_REFS = 20;

const CASE_ANOMALY_CHECK_NAMES: Record<CaseAnomalyType, CheckName> = {
  duplicate: 'duplicate_claim',
  split: 'split_order',
  fake_invoice: 'fake_invoice_signal',
  over_budget: 'budget_overrun',
  cross_project: 'cross_project',
};

export function buildCaseRecordFromDecision(
  trace: ReviewTrace,
  approvalRequest: ReviewTraceApprovalRequest,
  decision: ReviewTraceDecision,
): CaseRecord | null {
  const approvalPayload = asRecord(approvalRequest.payload);
  const anomalyTypeResult = CaseAnomalyTypeSchema.safeParse(approvalPayload?.anomalyType);
  if (!anomalyTypeResult.success) {
    return null;
  }

  const anomalyType = anomalyTypeResult.data;
  const documentKeys = buildDocumentKeys(anomalyType, trace);
  if (Object.keys(documentKeys).length === 0) {
    return null;
  }

  return {
    case_id: buildCaseId(trace.claim_id, decision.at),
    anomaly_type: anomalyType,
    document_keys: documentKeys,
    evidence: collectEvidence(trace, anomalyType),
    human_conclusion: resolveHumanConclusion(approvalRequest.action, decision.decision),
    ...(decision.decision === 'denied' && decision.note
      ? { rejection_reason: decision.note }
      : {}),
  };
}

export function writeCaseRecordForDecision(
  ctx: SessionToolContext,
  trace: ReviewTrace,
  approvalRequest: ReviewTraceApprovalRequest,
  decision: ReviewTraceDecision,
): CaseMemoryWriteStatus {
  const caseRecord = buildCaseRecordFromDecision(trace, approvalRequest, decision);
  if (!caseRecord) {
    return 'skipped';
  }

  const casesFilePath = resolveWorkspaceCaseMemoryPath(ctx.workspacePath);
  if (
    !casesFilePath ||
    !isPathWithinDirectoryForCreation(casesFilePath, ctx.workspacePath)
  ) {
    return 'failed';
  }

  try {
    const casesDirectoryPath = dirname(casesFilePath);
    mkdirSync(casesDirectoryPath, { recursive: true });
    ensurePrivateDirectory(casesDirectoryPath);
    appendCaseRecord(casesFilePath, caseRecord);
    return 'written';
  } catch {
    return 'failed';
  }
}

function resolveHumanConclusion(
  action: string,
  decision: ReviewTraceDecision['decision'],
): CaseHumanConclusion {
  if (decision === 'denied') {
    return 'rejected';
  }
  if (action === 'request_supplement') {
    return 'needs_more_evidence';
  }
  return 'confirmed';
}

function buildCaseId(claimId: string, decidedAt: string): string {
  const compactTimestamp = decidedAt.replace(/[^0-9A-Za-z]/g, '');
  return `CASE-${claimId}-${compactTimestamp}`;
}

function buildDocumentKeys(
  anomalyType: CaseAnomalyType,
  trace: ReviewTrace,
): Record<string, string> {
  const { claim, invoices, contract } = trace.input_snapshot;
  const documentKeys: Record<string, string> = {};
  const putKey = (keyName: string, keyValue: string | undefined): void => {
    if (keyValue && keyValue.length > 0) {
      documentKeys[keyName] = keyValue;
    }
  };

  if (anomalyType === 'duplicate') {
    putKey('claim_id', claim.claim_id);
    putKey('invoice_no', invoices[0]?.invoice_no);
  } else if (anomalyType === 'split') {
    putKey('employee_id', claim.employee_id);
    putKey('project_id', claim.project_id);
    putKey('expense_date', claim.expense_date.slice(0, 10));
  } else if (anomalyType === 'fake_invoice') {
    putKey('invoice_no', invoices[0]?.invoice_no);
  } else if (anomalyType === 'over_budget') {
    putKey('project_id', claim.project_id);
    putKey('budget_period', claim.expense_date.slice(0, 7));
  } else {
    putKey('contract_id', contract?.contract_id);
    putKey('project_id', contract?.project_id ?? claim.project_id);
  }

  if (Object.keys(documentKeys).length === 0) {
    putKey('claim_id', claim.claim_id);
  }

  return documentKeys;
}

function collectEvidence(
  trace: ReviewTrace,
  anomalyType: CaseAnomalyType,
): EvidenceRef[] {
  const evidenceRefs: EvidenceRef[] = [];
  const seenEvidenceKeys = new Set<string>();
  const preferredCheckName = CASE_ANOMALY_CHECK_NAMES[anomalyType];
  const preferredChecks = trace.checks.filter(
    checkResult => checkResult.check === preferredCheckName,
  );
  const relevantChecks = preferredChecks.length > 0 ? preferredChecks : trace.checks;

  for (const checkResult of relevantChecks) {
    for (const evidenceRef of checkResult.evidence) {
      const evidenceKey = `${evidenceRef.artifact}:${evidenceRef.id}:${evidenceRef.field ?? ''}`;
      if (seenEvidenceKeys.has(evidenceKey)) {
        continue;
      }
      seenEvidenceKeys.add(evidenceKey);
      evidenceRefs.push(evidenceRef);
      if (evidenceRefs.length >= MAX_CASE_EVIDENCE_REFS) {
        return evidenceRefs;
      }
    }
  }

  return evidenceRefs;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
