import { afterAll, describe, expect, it } from 'bun:test';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionToolContext } from '../../../context.ts';
import type { ToolResult } from '../../../types.ts';
import { handleExpenseCheckClaim } from '../../../handlers/finance/check-claim.ts';
import type { RuleInput } from '../rules/index.ts';
import type { SourceSystem } from '../schema/common.ts';
import {
  buildEvidenceSummary,
  enforceEvidenceSummaryBudget,
  estimateTokenCount,
  EVIDENCE_SUMMARY_TOKEN_BUDGET,
} from '../context/evidence-summary.ts';

const workspacePath = mkdtempSync(join(tmpdir(), 'finance-context-budget-'));

const fakeContext = {
  workspacePath,
  fs: {
    exists: (filePath: string) => existsSync(filePath),
    readFile: (filePath: string) => readFileSync(filePath, 'utf8'),
    readFileBuffer: (filePath: string) => readFileSync(filePath),
    writeFile: (filePath: string, content: string) => writeFileSync(filePath, content),
    isDirectory: (filePath: string) => statSync(filePath).isDirectory(),
    readdir: (filePath: string) => readdirSync(filePath),
    stat: (filePath: string) => statSync(filePath),
  },
} as unknown as SessionToolContext;

afterAll(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

function buildSourceRef(sourceSystem: SourceSystem, sourceId: string) {
  return {
    source_id: `fixture:${sourceSystem}:${sourceId}`,
    source_system: sourceSystem,
    retrieved_at: '2026-11-29T00:00:00Z',
    source_timestamp: '2026-11-20T00:00:00+08:00',
    identity_key: sourceId,
    retrieval_status: 'ok' as const,
  };
}

function buildLongRuleInput(caseIndex: number, itemSummaryLength: number): RuleInput {
  const claimId = `CLM-LONG-${caseIndex}`;
  return {
    claim: {
      claim_id: claimId,
      employee_id: `EMP-${caseIndex}`,
      project_id: `PRJ-${caseIndex}`,
      cost_center: `CC-${caseIndex}`,
      amount: { amount_minor: 120000 + caseIndex, currency: 'CNY', tax_included: true },
      submitted_at: '2026-11-20T09:00:00+08:00',
      expense_date: '2026-11-18T09:00:00+08:00',
      invoice_nos: [
        `INV-LONG-${caseIndex}-1`,
        `INV-LONG-${caseIndex}-2`,
        `INV-LONG-${caseIndex}-3`,
      ],
      contract_id: `CT-LONG-${caseIndex}`,
      po_id: `PO-LONG-${caseIndex}`,
      travel_id: `TR-LONG-${caseIndex}`,
      approval_chain: [
        {
          level: 1,
          approver_id: `EMP-APP-${caseIndex}`,
          approved_at: '2026-11-20T10:00:00+08:00',
        },
      ],
      source_ref: buildSourceRef('claim', claimId),
    },
    invoices: [1, 2, 3].map(invoiceIndex => {
      const invoiceNo = `INV-LONG-${caseIndex}-${invoiceIndex}`;
      return {
        invoice_no: invoiceNo,
        issuer_tax_id: `TAX-SELL-${caseIndex}${invoiceIndex}`,
        buyer_tax_id: `TAX-BUY-${caseIndex}${invoiceIndex}`,
        amount: {
          amount_minor: 40000 + invoiceIndex,
          currency: 'CNY',
          tax_included: true,
        },
        issued_at: '2026-11-19T09:00:00+08:00',
        item_summary: '长单据明细'.repeat(Math.ceil(itemSummaryLength / 5)),
        source_ref: buildSourceRef('invoice', invoiceNo),
      };
    }),
    contract: {
      contract_id: `CT-LONG-${caseIndex}`,
      supplier_id: `SUP-${caseIndex}`,
      project_id: `PRJ-${caseIndex}`,
      amount: { amount_minor: 120000, currency: 'CNY', tax_included: true },
      effective_from: '2026-01-01T00:00:00+08:00',
      effective_to: '2026-12-31T23:59:59+08:00',
      source_ref: buildSourceRef('contract', `CT-LONG-${caseIndex}`),
    },
    purchaseOrder: {
      po_id: `PO-LONG-${caseIndex}`,
      supplier_id: `SUP-${caseIndex}`,
      project_id: `PRJ-${caseIndex}`,
      amount: { amount_minor: 120000, currency: 'CNY', tax_included: true },
      ordered_at: '2026-11-10T09:00:00+08:00',
      source_ref: buildSourceRef('po', `PO-LONG-${caseIndex}`),
    },
    travel: {
      travel_id: `TR-LONG-${caseIndex}`,
      employee_id: `EMP-${caseIndex}`,
      project_id: `PRJ-${caseIndex}`,
      destination: '上海',
      departed_at: '2026-11-17T08:00:00+08:00',
      returned_at: '2026-11-19T20:00:00+08:00',
      amount: { amount_minor: 30000, currency: 'CNY', tax_included: true },
      source_ref: buildSourceRef('travel', `TR-LONG-${caseIndex}`),
    },
    organizationTaxId: 'TAX-BUY-001',
  };
}

describe('evidence summary token reduction', () => {
  it('reduces input tokens for ten long documents and keeps every key evidence field', () => {
    let fullTokenTotal = 0;
    let summaryTokenTotal = 0;
    let keyEvidenceRetainedCount = 0;

    for (let caseIndex = 1; caseIndex <= 10; caseIndex += 1) {
      const ruleInput = buildLongRuleInput(caseIndex, 3000);
      const fullSnapshotText = JSON.stringify({
        claim: ruleInput.claim,
        invoices: ruleInput.invoices,
        contract: ruleInput.contract,
        po: ruleInput.purchaseOrder,
        travel: ruleInput.travel,
      });
      const fullTokens = estimateTokenCount(fullSnapshotText);
      const budgetResult = enforceEvidenceSummaryBudget(buildEvidenceSummary(ruleInput));

      fullTokenTotal += fullTokens;
      summaryTokenTotal += budgetResult.estimated_tokens;

      expect(budgetResult.estimated_tokens).toBeLessThan(fullTokens);
      expect(budgetResult.estimated_tokens).toBeLessThanOrEqual(EVIDENCE_SUMMARY_TOKEN_BUDGET);

      const summary = budgetResult.summary;
      const keyEvidenceRetained =
        summary.claim.claim_id === ruleInput.claim.claim_id &&
        summary.claim.amount_minor === ruleInput.claim.amount.amount_minor &&
        summary.claim.currency === ruleInput.claim.amount.currency &&
        summary.invoices.length === ruleInput.invoices.length &&
        ruleInput.invoices.every(invoice =>
          summary.invoices.some(
            summaryInvoice =>
              summaryInvoice.invoice_no === invoice.invoice_no &&
              summaryInvoice.amount_minor === invoice.amount.amount_minor &&
              summaryInvoice.currency === invoice.amount.currency,
          ),
        );
      if (keyEvidenceRetained) {
        keyEvidenceRetainedCount += 1;
      }
    }

    expect(keyEvidenceRetainedCount).toBe(10);
    expect(summaryTokenTotal / fullTokenTotal).toBeLessThan(0.5);
  });

  it('truncates only item summary snippets when the budget is tight', () => {
    const ruleInput = buildLongRuleInput(1, 3000);
    const budgetResult = enforceEvidenceSummaryBudget(buildEvidenceSummary(ruleInput), 500);

    expect(budgetResult.within_budget).toBe(true);
    expect(budgetResult.estimated_tokens).toBeLessThanOrEqual(500);
    expect(budgetResult.truncated_fields.length).toBeGreaterThan(0);
    expect(budgetResult.summary.claim.claim_id).toBe(ruleInput.claim.claim_id);
    expect(budgetResult.summary.claim.amount_minor).toBe(ruleInput.claim.amount.amount_minor);
    expect(budgetResult.summary.invoices.map(invoice => invoice.invoice_no)).toEqual(
      ruleInput.invoices.map(invoice => invoice.invoice_no),
    );
    expect(budgetResult.summary.invoices.map(invoice => invoice.amount_minor)).toEqual(
      ruleInput.invoices.map(invoice => invoice.amount.amount_minor),
    );
  });

  it('reports an impossible budget instead of truncating key fields', () => {
    const ruleInput = buildLongRuleInput(1, 3000);
    const budgetResult = enforceEvidenceSummaryBudget(buildEvidenceSummary(ruleInput), 50);

    expect(budgetResult.within_budget).toBe(false);
    expect(budgetResult.truncated_fields).toContain('invoice_item_summaries:removed');
    expect(budgetResult.summary.claim.claim_id).toBe(ruleInput.claim.claim_id);
    expect(budgetResult.summary.invoices).toHaveLength(ruleInput.invoices.length);
    expect(budgetResult.summary.invoices.map(invoice => invoice.invoice_no)).toEqual(
      ruleInput.invoices.map(invoice => invoice.invoice_no),
    );
  });

  it('counts CJK characters as single tokens and latin text by four characters', () => {
    expect(estimateTokenCount('发票')).toBe(2);
    expect(estimateTokenCount('abcd')).toBe(1);
  });
});

describe('expense_check_claim context budget output', () => {
  it('returns an evidence summary plus a full input artifact on disk', async () => {
    const toolResult = await handleExpenseCheckClaim(fakeContext, { claimId: 'CLM-0001' });
    const structuredResult = toolResult.structuredContent as Record<string, unknown>;
    const contextBudget = structuredResult.context_budget as Record<string, unknown>;
    const contextArtifact = structuredResult.context_artifact as Record<string, unknown>;
    const evidenceSummary = structuredResult.evidence_summary as Record<string, unknown>;

    expect(toolResult.isError).toBe(false);
    expect(contextBudget.max_tokens).toBe(EVIDENCE_SUMMARY_TOKEN_BUDGET);
    expect(contextBudget.within_budget).toBe(true);
    expect(contextBudget.estimated_tokens as number).toBeLessThanOrEqual(
      EVIDENCE_SUMMARY_TOKEN_BUDGET,
    );
    expect(contextArtifact.status).toBe('written');
    expect(evidenceSummary.claim).toBeDefined();

    const artifactFilePath = join(workspacePath, String(contextArtifact.relative_path));
    expect(existsSync(artifactFilePath)).toBe(true);
    const artifactSnapshot = JSON.parse(readFileSync(artifactFilePath, 'utf8')) as {
      claim: { claim_id: string };
      invoices: Array<{ invoice_no: string; item_summary: string }>;
    };
    expect(artifactSnapshot.claim.claim_id).toBe('CLM-0001');
    expect(artifactSnapshot.invoices.length).toBeGreaterThan(0);
    expect(artifactSnapshot.invoices[0]?.item_summary.length).toBeGreaterThan(0);
  });
});
