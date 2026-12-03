import type { SourceRef } from '../schema/common.ts';
import type { ReviewTrace, ReviewTraceInputSnapshot } from '../review/trace.ts';

const MASK = '***';

export function maskIdentifier(value: string): string {
  if (value.length <= 4) {
    return MASK;
  }
  return `${value.slice(0, 3)}${MASK}${value.slice(-2)}`;
}

function redactSourceRef(sourceRef: SourceRef): SourceRef {
  return {
    ...sourceRef,
    source_id: maskIdentifier(sourceRef.source_id),
    identity_key: maskIdentifier(sourceRef.identity_key),
  };
}

/**
 * Field-level redaction for a review input snapshot.
 *
 * Employee IDs are intentionally retained so case-memory retrieval can still
 * match split claims. Tax IDs, approver IDs, supplier IDs and source identity
 * keys are masked before the snapshot is written to disk.
 */
export function redactInputSnapshot(
  inputSnapshot: ReviewTraceInputSnapshot,
): ReviewTraceInputSnapshot {
  return {
    ...inputSnapshot,
    claim: {
      ...inputSnapshot.claim,
      approval_chain: inputSnapshot.claim.approval_chain.map(approvalStep => ({
        ...approvalStep,
        approver_id: maskIdentifier(approvalStep.approver_id),
      })),
      source_ref: redactSourceRef(inputSnapshot.claim.source_ref),
    },
    invoices: inputSnapshot.invoices.map(invoice => ({
      ...invoice,
      issuer_tax_id: maskIdentifier(invoice.issuer_tax_id),
      buyer_tax_id: maskIdentifier(invoice.buyer_tax_id),
      source_ref: redactSourceRef(invoice.source_ref),
    })),
    ...(inputSnapshot.contract === undefined
      ? {}
      : {
          contract: {
            ...inputSnapshot.contract,
            supplier_id: maskIdentifier(inputSnapshot.contract.supplier_id),
            source_ref: redactSourceRef(inputSnapshot.contract.source_ref),
          },
        }),
    ...(inputSnapshot.po === undefined
      ? {}
      : {
          po: {
            ...inputSnapshot.po,
            supplier_id: maskIdentifier(inputSnapshot.po.supplier_id),
            source_ref: redactSourceRef(inputSnapshot.po.source_ref),
          },
        }),
    ...(inputSnapshot.travel === undefined
      ? {}
      : {
          travel: {
            ...inputSnapshot.travel,
            source_ref: redactSourceRef(inputSnapshot.travel.source_ref),
          },
        }),
  };
}

/**
 * Field-level redaction for persisted review traces.
 */
export function redactReviewTrace(trace: ReviewTrace): ReviewTrace {
  return {
    ...trace,
    input_snapshot: redactInputSnapshot(trace.input_snapshot),
    checks: trace.checks.map(checkResult => ({
      ...checkResult,
      evidence: checkResult.evidence.map(evidenceRef => ({
        ...evidenceRef,
        source_ref: redactSourceRef(evidenceRef.source_ref),
      })),
    })),
    decisions: trace.decisions.map(decision => ({
      ...decision,
      actor_id: maskIdentifier(decision.actor_id),
    })),
  };
}
