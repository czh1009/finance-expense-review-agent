import { describe, expect, it } from 'bun:test'
import type {
  FinanceApprovalDetail,
  FinancePendingApproval,
} from '@craft-agent/shared/protocol'
import {
  canSubmitFinanceDecision,
  describeFinanceAnomaly,
  describeFinanceCheck,
  findPendingFinanceRequest,
  formatFinanceAmount,
  formatFinanceDate,
  getFinanceCheckStatusLabel,
  resolveSelectedPendingApproval,
} from '../finance-workbench'

const firstApproval: FinancePendingApproval = {
  request_id: 'REQ-1',
  review_id: 'REV-1',
  claim_id: 'CLM-1',
  action: 'request_supplement',
  anomaly_type: 'duplicate',
  impact_amount_minor: 128000,
  currency: 'CNY',
  impact_project: 'PRJ-1',
  suggested_action: 'collect the missing invoice copy',
  evidence_count: 1,
  requested_at: '2026-11-29T10:00:00.000Z',
  claim_submitted_at: '2026-11-28T10:00:00.000Z',
  employee_id: 'E-1',
  cost_center: 'CC-1',
  expense_date: '2026-11-27T00:00:00+08:00',
}

const secondApproval: FinancePendingApproval = {
  ...firstApproval,
  request_id: 'REQ-2',
  review_id: 'REV-2',
  claim_id: 'CLM-2',
}

function buildDetail(): FinanceApprovalDetail {
  return {
    review_id: 'REV-1',
    claim_id: 'CLM-1',
    started_at: '2026-11-29T09:00:00.000Z',
    claim: {
      claim_id: 'CLM-1',
      employee_id: 'E-1',
      project_id: 'PRJ-1',
      cost_center: 'CC-1',
      amount_minor: 128000,
      currency: 'CNY',
      submitted_at: '2026-11-28T10:00:00.000Z',
      expense_date: '2026-11-27T00:00:00+08:00',
    },
    checks: [
      {
        check: 'duplicate_claim',
        status: 'fail',
        reason: 'claim duplicates an existing claim',
        evidence: [{ artifact: 'claim', id: 'CLM-0' }],
      },
    ],
    conclusion: {
      overall: 'fail',
      anomaly_candidates: ['duplicate'],
      supplement_suggestions: [],
    },
    approval_requests: [
      {
        request_id: 'REQ-1',
        action: 'request_supplement',
        status: 'pending',
        requested_at: '2026-11-29T10:00:00.000Z',
        payload: { anomalyType: 'duplicate' },
      },
    ],
    decisions: [],
    policy_clauses: [],
  }
}

describe('finance workbench helpers', () => {
  it('formats amounts and dates for display', () => {
    expect(formatFinanceAmount(128000, 'CNY')).toBe('1,280.00 CNY')
    expect(formatFinanceAmount(1, 'CNY')).toBe('0.01 CNY')
    expect(formatFinanceDate('2026-11-29T10:00:00.000Z')).toBe('2026-11-29')
  })

  it('describes anomalies and check names', () => {
    expect(describeFinanceAnomaly('fake_invoice')).toBe('Suspicious invoice')
    expect(describeFinanceAnomaly('unknown_type')).toBe('unknown type')
    expect(describeFinanceCheck('duplicate_claim')).toBe('duplicate claim')
    expect(getFinanceCheckStatusLabel('insufficient_evidence')).toBe('Needs evidence')
  })

  it('keeps the selected approval and falls back to the first item', () => {
    expect(
      resolveSelectedPendingApproval([firstApproval, secondApproval], 'REQ-2')?.request_id,
    ).toBe('REQ-2')
    expect(
      resolveSelectedPendingApproval([firstApproval, secondApproval], 'REQ-MISSING')
        ?.request_id,
    ).toBe('REQ-1')
    expect(resolveSelectedPendingApproval([], 'REQ-1')).toBeNull()
  })

  it('finds only undecided approval requests', () => {
    const detail = buildDetail()

    expect(findPendingFinanceRequest(detail, 'REQ-1')?.request_id).toBe('REQ-1')
    expect(findPendingFinanceRequest(detail, 'REQ-MISSING')).toBeNull()
    expect(findPendingFinanceRequest(detail, null)).toBeNull()

    const decidedDetail: FinanceApprovalDetail = {
      ...detail,
      decisions: [
        {
          request_id: 'REQ-1',
          action: 'request_supplement',
          decision: 'approved',
          actor_id: 'reviewer-1',
          at: '2026-11-29T11:00:00.000Z',
        },
      ],
    }
    expect(findPendingFinanceRequest(decidedDetail, 'REQ-1')).toBeNull()
  })

  it('requires a reviewer id before a decision can be submitted', () => {
    expect(canSubmitFinanceDecision(' reviewer-1 ')).toBe(true)
    expect(canSubmitFinanceDecision('   ')).toBe(false)
  })
})
