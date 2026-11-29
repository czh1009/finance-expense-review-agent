import type {
  FinanceApprovalDetail,
  FinanceApprovalRequest,
  FinanceCheckStatus,
  FinancePendingApproval,
} from '@craft-agent/shared/protocol'

const ANOMALY_LABELS: Record<string, string> = {
  duplicate: 'Duplicate claim',
  split: 'Split order',
  fake_invoice: 'Suspicious invoice',
  over_budget: 'Budget overrun',
  cross_project: 'Cross-project',
}

const CHECK_STATUS_LABELS: Record<FinanceCheckStatus, string> = {
  pass: 'Pass',
  fail: 'Fail',
  insufficient_evidence: 'Needs evidence',
}

export function formatFinanceAmount(amountMinor: number, currency: string): string {
  const amount = amountMinor / 100
  const formattedAmount = amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return `${formattedAmount} ${currency}`
}

export function formatFinanceDate(value: string): string {
  return value.length >= 10 ? value.slice(0, 10) : value
}

export function describeFinanceAnomaly(anomalyType: string): string {
  return ANOMALY_LABELS[anomalyType] ?? anomalyType.replace(/_/g, ' ')
}

export function getFinanceCheckStatusLabel(status: FinanceCheckStatus): string {
  return CHECK_STATUS_LABELS[status]
}

export function describeFinanceCheck(check: string): string {
  return check.replace(/_/g, ' ')
}

export function resolveSelectedPendingApproval(
  items: FinancePendingApproval[],
  selectedRequestId: string | null,
): FinancePendingApproval | null {
  if (items.length === 0) {
    return null
  }
  return (
    items.find(item => item.request_id === selectedRequestId) ?? items[0] ?? null
  )
}

export function findPendingFinanceRequest(
  detail: FinanceApprovalDetail | null,
  requestId: string | null,
): FinanceApprovalRequest | null {
  if (!detail || !requestId) {
    return null
  }
  const decidedRequestIds = new Set(
    detail.decisions.map(decision => decision.request_id),
  )
  if (decidedRequestIds.has(requestId)) {
    return null
  }
  return (
    detail.approval_requests.find(request => request.request_id === requestId) ?? null
  )
}

export function canSubmitFinanceDecision(reviewerId: string): boolean {
  return reviewerId.trim().length > 0
}
