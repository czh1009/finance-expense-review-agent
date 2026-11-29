import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Check,
  ClipboardCheck,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react'
import type {
  FinanceApprovalDetail,
  FinanceApprovalRequest,
  FinancePendingApproval,
} from '@craft-agent/shared/protocol'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import {
  canSubmitFinanceDecision,
  describeFinanceAnomaly,
  describeFinanceCheck,
  findPendingFinanceRequest,
  formatFinanceAmount,
  formatFinanceDate,
  getFinanceCheckStatusLabel,
  resolveSelectedPendingApproval,
} from './finance-workbench'

interface FinanceWorkbenchDialogProps {
  workspaceId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

type FinanceDecision = 'approved' | 'denied'

function readErrorMessage(error: unknown, fallbackMessage: string): string {
  return error instanceof Error ? error.message : fallbackMessage
}

function getCheckStatusClassName(status: FinanceApprovalDetail['checks'][number]['status']): string {
  if (status === 'pass') {
    return 'bg-success/10 text-success'
  }
  if (status === 'fail') {
    return 'bg-destructive/10 text-destructive'
  }
  return 'bg-warning/10 text-warning'
}

export function FinanceWorkbenchDialog({
  workspaceId,
  open,
  onOpenChange,
}: FinanceWorkbenchDialogProps) {
  const [pendingApprovals, setPendingApprovals] = useState<FinancePendingApproval[]>([])
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null)
  const [approvalDetail, setApprovalDetail] = useState<FinanceApprovalDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [detailLoading, setDetailLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const [reviewerId, setReviewerId] = useState('')
  const [note, setNote] = useState('')
  const [submittingDecision, setSubmittingDecision] = useState<FinanceDecision | null>(null)

  const loadPendingApprovals = useCallback(async () => {
    setLoading(true)
    setErrorMessage(null)
    try {
      const items = await window.electronAPI.listFinancePendingApprovals(workspaceId)
      setPendingApprovals(items)
      setSelectedRequestId(currentRequestId => {
        return resolveSelectedPendingApproval(items, currentRequestId)?.request_id ?? null
      })
    } catch (error) {
      setErrorMessage(readErrorMessage(error, 'Failed to load pending approvals'))
    } finally {
      setLoading(false)
    }
  }, [workspaceId])

  useEffect(() => {
    if (!open) {
      return
    }
    setActionError(null)
    setActionMessage(null)
    void loadPendingApprovals()
  }, [open, loadPendingApprovals])

  const selectedApproval =
    pendingApprovals.find(item => item.request_id === selectedRequestId) ?? null
  const selectedReviewId = selectedApproval?.review_id ?? null
  const selectedDetailRequestId = selectedApproval?.request_id ?? null

  useEffect(() => {
    if (!open || !selectedReviewId) {
      setApprovalDetail(null)
      return
    }

    let cancelled = false
    setDetailLoading(true)
    window.electronAPI
      .getFinanceApprovalDetail(workspaceId, selectedReviewId)
      .then(detail => {
        if (!cancelled) {
          setApprovalDetail(detail)
        }
      })
      .catch(error => {
        if (!cancelled) {
          setApprovalDetail(null)
          setErrorMessage(readErrorMessage(error, 'Failed to load approval detail'))
        }
      })
      .finally(() => {
        if (!cancelled) {
          setDetailLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [open, workspaceId, selectedReviewId, selectedDetailRequestId])

  const refreshAll = async () => {
    await loadPendingApprovals()
    if (selectedReviewId) {
      try {
        const detail = await window.electronAPI.getFinanceApprovalDetail(
          workspaceId,
          selectedReviewId,
        )
        setApprovalDetail(detail)
      } catch (error) {
        setErrorMessage(readErrorMessage(error, 'Failed to refresh approval detail'))
      }
    }
  }

  const submitDecision = async (decision: FinanceDecision) => {
    if (!selectedApproval) {
      return
    }
    if (!canSubmitFinanceDecision(reviewerId)) {
      setActionError('Reviewer ID is required')
      return
    }

    setSubmittingDecision(decision)
    setActionError(null)
    setActionMessage(null)
    const decidedReviewId = selectedApproval.review_id

    try {
      await window.electronAPI.recordFinanceReviewDecision(workspaceId, {
        claimId: selectedApproval.claim_id,
        requestId: selectedApproval.request_id,
        decision,
        decidedBy: reviewerId.trim(),
        ...(note.trim().length === 0 ? {} : { note: note.trim() }),
      })
      setActionMessage(`Recorded ${decision} for ${selectedApproval.claim_id}.`)
      setNote('')
      await loadPendingApprovals()
      try {
        const detail = await window.electronAPI.getFinanceApprovalDetail(
          workspaceId,
          decidedReviewId,
        )
        setApprovalDetail(detail)
      } catch {
        setApprovalDetail(null)
      }
    } catch (error) {
      setActionError(readErrorMessage(error, 'Failed to record decision'))
    } finally {
      setSubmittingDecision(null)
    }
  }

  const pendingRequest = findPendingFinanceRequest(approvalDetail, selectedRequestId)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="h-[82vh] max-w-6xl gap-0 overflow-hidden p-0 sm:max-w-6xl">
        <DialogHeader className="border-b border-foreground/10 px-5 py-4">
          <div className="flex items-start justify-between gap-4 pr-8">
            <div>
              <DialogTitle className="flex items-center gap-2 text-sm">
                <ClipboardCheck className="h-4 w-4 text-foreground/70" />
                Finance review workbench
              </DialogTitle>
              <DialogDescription className="mt-1 text-xs">
                Review pending approvals, inspect the trace, and record a human decision.
              </DialogDescription>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={loading}
              onClick={() => void refreshAll()}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
              Refresh
            </Button>
          </div>
          {actionMessage && <div className="mt-2 text-xs text-success">{actionMessage}</div>}
          {errorMessage && <div className="mt-2 text-xs text-destructive">{errorMessage}</div>}
        </DialogHeader>

        <div className="flex min-h-0 flex-1">
          <aside className="flex w-80 shrink-0 flex-col border-r border-foreground/10">
            <div className="border-b border-foreground/10 px-4 py-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              Pending approvals ({pendingApprovals.length})
            </div>
            <ScrollArea className="min-h-0 flex-1">
              {loading && pendingApprovals.length === 0 ? (
                <div className="p-4 text-xs text-muted-foreground">Loading approvals...</div>
              ) : pendingApprovals.length === 0 ? (
                <div className="p-4 text-xs text-muted-foreground">
                  No pending approval requests.
                </div>
              ) : (
                pendingApprovals.map(item => (
                  <button
                    key={item.request_id}
                    type="button"
                    onClick={() => {
                      setSelectedRequestId(item.request_id)
                      setActionError(null)
                      setActionMessage(null)
                    }}
                    className={cn(
                      'w-full border-b border-foreground/5 px-4 py-3 text-left transition-colors hover:bg-foreground/3',
                      item.request_id === selectedRequestId && 'bg-foreground/5',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-foreground">{item.claim_id}</span>
                      <span className="text-[10px] tabular-nums text-muted-foreground">
                        {formatFinanceAmount(item.impact_amount_minor, item.currency)}
                      </span>
                    </div>
                    <div className="mt-1 truncate text-xs text-muted-foreground">
                      {describeFinanceAnomaly(item.anomaly_type)} · {item.impact_project}
                    </div>
                    <div className="mt-1 text-[10px] text-muted-foreground">
                      {formatFinanceDate(item.requested_at)} · {item.action}
                    </div>
                  </button>
                ))
              )}
            </ScrollArea>
          </aside>

          <section className="flex min-w-0 flex-1 flex-col">
            {detailLoading ? (
              <div className="p-5 text-xs text-muted-foreground">Loading trace...</div>
            ) : !approvalDetail ? (
              <div className="flex flex-1 items-center justify-center p-5 text-center text-xs text-muted-foreground">
                Select a pending approval to inspect its trace.
              </div>
            ) : (
              <>
                <ScrollArea className="min-h-0 flex-1">
                  <div className="space-y-4 p-5">
                    <ClaimSummary detail={approvalDetail} />
                    {pendingRequest && (
                      <RequestSummary request={pendingRequest} />
                    )}
                    <ChecksSection detail={approvalDetail} />
                    <ConclusionSection detail={approvalDetail} />
                    <PolicySection detail={approvalDetail} />
                    <DecisionHistory detail={approvalDetail} />
                  </div>
                </ScrollArea>

                {pendingRequest && (
                  <div className="shrink-0 space-y-2 border-t border-foreground/10 p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        value={reviewerId}
                        onChange={event => setReviewerId(event.target.value)}
                        placeholder="Reviewer ID"
                        className="h-8 max-w-[220px] text-xs"
                      />
                      <Button
                        size="sm"
                        className="h-8"
                        disabled={submittingDecision !== null}
                        onClick={() => void submitDecision('approved')}
                      >
                        <Check className="h-3.5 w-3.5" />
                        {submittingDecision === 'approved' ? 'Recording...' : 'Approve'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 text-destructive"
                        disabled={submittingDecision !== null}
                        onClick={() => void submitDecision('denied')}
                      >
                        <X className="h-3.5 w-3.5" />
                        {submittingDecision === 'denied' ? 'Recording...' : 'Deny'}
                      </Button>
                    </div>
                    <Textarea
                      value={note}
                      onChange={event => setNote(event.target.value)}
                      placeholder="Decision note (optional)"
                      className="min-h-14 text-xs"
                    />
                    {actionError && <div className="text-xs text-destructive">{actionError}</div>}
                    <div className="text-[10px] text-muted-foreground">
                      This records a human decision in the review trace. It does not submit, pay, or
                      change a claim.
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ClaimSummary({ detail }: { detail: FinanceApprovalDetail }) {
  const summaryItems = [
    ['Claim', detail.claim.claim_id],
    ['Employee', detail.claim.employee_id],
    ['Project', detail.claim.project_id],
    ['Cost center', detail.claim.cost_center],
    ['Claim amount', formatFinanceAmount(detail.claim.amount_minor, detail.claim.currency)],
    ['Submitted', formatFinanceDate(detail.claim.submitted_at)],
    ['Expense date', formatFinanceDate(detail.claim.expense_date)],
  ]

  return (
    <section>
      <SectionTitle>Claim summary</SectionTitle>
      <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg border border-foreground/10 p-3 sm:grid-cols-4">
        {summaryItems.map(([label, value]) => (
          <div key={label}>
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
            <div className="truncate text-xs text-foreground">{value}</div>
          </div>
        ))}
      </div>
    </section>
  )
}

function RequestSummary({ request }: { request: FinanceApprovalRequest }) {
  const impactAmount = request.payload.impactAmount as
    | { amount_minor?: unknown; currency?: unknown }
    | undefined
  const impactAmountMinor =
    typeof impactAmount?.amount_minor === 'number' ? impactAmount.amount_minor : 0
  const impactCurrency =
    typeof impactAmount?.currency === 'string' ? impactAmount.currency : ''
  const anomalyType =
    typeof request.payload.anomalyType === 'string' ? request.payload.anomalyType : 'unknown'
  const impactProject =
    typeof request.payload.impactProject === 'string'
      ? request.payload.impactProject
      : undefined
  const suggestedAction =
    typeof request.payload.suggestedAction === 'string'
      ? request.payload.suggestedAction
      : undefined
  const evidenceRefs = Array.isArray(request.payload.evidenceRefs)
    ? request.payload.evidenceRefs.filter(
        (evidenceRef): evidenceRef is string => typeof evidenceRef === 'string',
      )
    : []

  return (
    <section>
      <SectionTitle>Approval request</SectionTitle>
      <div className="mt-2 space-y-1.5 rounded-lg border border-info/30 bg-info/5 p-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <ShieldAlert className="h-3.5 w-3.5 text-info" />
          <span className="font-medium text-foreground">{describeFinanceAnomaly(anomalyType)}</span>
          <span className="text-muted-foreground">{request.action}</span>
          {impactCurrency && (
            <span className="ml-auto tabular-nums text-foreground">
              {formatFinanceAmount(impactAmountMinor, impactCurrency)}
            </span>
          )}
        </div>
        {impactProject && (
          <div className="text-xs text-muted-foreground">Impact project: {impactProject}</div>
        )}
        {suggestedAction && (
          <div className="text-xs text-muted-foreground">Suggested action: {suggestedAction}</div>
        )}
        {evidenceRefs.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {evidenceRefs.map(evidenceRef => (
              <span
                key={evidenceRef}
                className="rounded bg-foreground/5 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
              >
                {evidenceRef}
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

function ChecksSection({ detail }: { detail: FinanceApprovalDetail }) {
  return (
    <section>
      <SectionTitle>Checks ({detail.checks.length})</SectionTitle>
      <div className="mt-2 space-y-2">
        {detail.checks.map(check => (
          <div key={check.check} className="rounded-lg border border-foreground/10 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium capitalize text-foreground">
                {describeFinanceCheck(check.check)}
              </span>
              <span
                className={cn(
                  'rounded px-1.5 py-0.5 text-[10px] font-medium',
                  getCheckStatusClassName(check.status),
                )}
              >
                {getFinanceCheckStatusLabel(check.status)}
              </span>
            </div>
            <div className="mt-1 text-xs text-muted-foreground">{check.reason}</div>
            {(check.expected || check.actual) && (
              <div className="mt-1 text-[10px] text-muted-foreground">
                {check.expected ? `Expected: ${check.expected}` : ''}
                {check.expected && check.actual ? ' · ' : ''}
                {check.actual ? `Actual: ${check.actual}` : ''}
              </div>
            )}
            {check.evidence.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {check.evidence.map(evidence => (
                  <span
                    key={`${evidence.artifact}:${evidence.id}:${evidence.field ?? ''}`}
                    className="rounded bg-foreground/5 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                  >
                    {evidence.artifact}:{evidence.id}
                    {evidence.field ? `.${evidence.field}` : ''}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}

function ConclusionSection({ detail }: { detail: FinanceApprovalDetail }) {
  return (
    <section>
      <SectionTitle>Conclusion</SectionTitle>
      <div className="mt-2 rounded-lg border border-foreground/10 p-3 text-xs">
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">Overall</span>
          <span className="font-medium text-foreground">
            {getFinanceCheckStatusLabel(detail.conclusion.overall)}
          </span>
        </div>
        <div className="mt-1 text-muted-foreground">
          Anomaly candidates: {detail.conclusion.anomaly_candidates.join(', ') || 'none'}
        </div>
        <div className="mt-1 text-muted-foreground">
          Supplement suggestions:{' '}
          {detail.conclusion.supplement_suggestions.join('; ') || 'none'}
        </div>
      </div>
    </section>
  )
}

function PolicySection({ detail }: { detail: FinanceApprovalDetail }) {
  if (detail.policy_clauses.length === 0) {
    return null
  }
  return (
    <section>
      <SectionTitle>Policy references</SectionTitle>
      <div className="mt-2 space-y-2">
        {detail.policy_clauses.map(clause => (
          <div key={clause.clause_id} className="rounded-lg border border-foreground/10 p-3">
            <div className="text-xs font-medium text-foreground">
              {clause.clause_id} · {clause.version}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">{clause.text}</div>
          </div>
        ))}
      </div>
    </section>
  )
}

function DecisionHistory({ detail }: { detail: FinanceApprovalDetail }) {
  if (detail.decisions.length === 0) {
    return null
  }
  return (
    <section>
      <SectionTitle>Recorded decisions</SectionTitle>
      <div className="mt-2 space-y-2">
        {detail.decisions.map(decision => (
          <div
            key={`${decision.request_id}:${decision.at}`}
            className="rounded-lg border border-foreground/10 p-3 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-foreground">{decision.decision}</span>
              <span className="text-[10px] text-muted-foreground">
                {decision.actor_id} · {formatFinanceDate(decision.at)}
              </span>
            </div>
            <div className="mt-1 text-muted-foreground">{decision.action}</div>
            {decision.note && <div className="mt-1 text-muted-foreground">{decision.note}</div>}
          </div>
        ))}
      </div>
    </section>
  )
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h3 className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
      {children}
    </h3>
  )
}
