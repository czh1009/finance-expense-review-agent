export type FinanceCheckStatus = 'pass' | 'fail' | 'insufficient_evidence';

export interface FinanceApprovalEvidence {
  artifact: string;
  id: string;
  field?: string;
  snippet?: string;
}

export interface FinanceApprovalCheck {
  check: string;
  status: FinanceCheckStatus;
  expected?: string;
  actual?: string;
  reason: string;
  evidence: FinanceApprovalEvidence[];
}

export interface FinanceApprovalRequest {
  request_id: string;
  action: string;
  status: string;
  requested_at: string;
  payload: Record<string, unknown>;
}

export interface FinanceApprovalDecision {
  request_id: string;
  action: string;
  decision: 'approved' | 'denied';
  actor_id: string;
  note?: string;
  at: string;
}

export interface FinanceApprovalPolicyClause {
  clause_id: string;
  version: string;
  text: string;
  effective_from: string;
  effective_to?: string;
}

export interface FinancePendingApproval {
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

export interface FinanceApprovalDetail {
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
  checks: FinanceApprovalCheck[];
  conclusion: {
    overall: FinanceCheckStatus;
    anomaly_candidates: string[];
    supplement_suggestions: string[];
  };
  approval_requests: FinanceApprovalRequest[];
  decisions: FinanceApprovalDecision[];
  policy_clauses: FinanceApprovalPolicyClause[];
  reviewer?: {
    verdict: 'approve' | 'reject' | 'need_more_evidence';
    reasons: string[];
  };
}

export interface FinanceReviewDecisionInput {
  claimId: string;
  requestId: string;
  decision: 'approved' | 'denied';
  decidedBy: string;
  decidedAt?: string;
  note?: string;
}
