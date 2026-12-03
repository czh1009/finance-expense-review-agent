import type { RuleInput } from '../rules/index.ts';
import { maskIdentifier } from '../security/redaction.ts';

export const EVIDENCE_SUMMARY_TOKEN_BUDGET = 1200;

const DEFAULT_SNIPPET_LENGTH = 160;
const FALLBACK_SNIPPET_LENGTHS = [80, 40];

const CJK_CHARACTER_PATTERN = /[\u3400-\u9fff]/g;

export interface ClaimEvidenceSummary {
  claim: {
    claim_id: string;
    employee_id: string;
    project_id: string;
    cost_center: string;
    amount_minor: number;
    currency: string;
    submitted_at: string;
    expense_date: string;
    invoice_nos: string[];
    contract_id?: string;
    po_id?: string;
    travel_id?: string;
  };
  invoices: Array<{
    invoice_no: string;
    amount_minor: number;
    currency: string;
    issued_at: string;
    issuer_tax_id: string;
    buyer_tax_id: string;
    item_summary_snippet?: string;
  }>;
  contract?: {
    contract_id: string;
    project_id?: string;
    supplier_id: string;
    amount_minor: number;
    currency: string;
    effective_from: string;
    effective_to: string;
  };
  purchase_order?: {
    po_id: string;
    project_id: string;
    supplier_id: string;
    amount_minor: number;
    currency: string;
    ordered_at: string;
  };
  travel?: {
    travel_id: string;
    employee_id: string;
    project_id?: string;
    destination: string;
    departed_at: string;
    returned_at: string;
    amount_minor: number;
    currency: string;
  };
  evidence_keys: string[];
}

export interface EvidenceSummaryBudgetResult {
  summary: ClaimEvidenceSummary;
  estimated_tokens: number;
  max_tokens: number;
  within_budget: boolean;
  truncated_fields: string[];
}

export function estimateTokenCount(text: string): number {
  const cjkCharacterCount = (text.match(CJK_CHARACTER_PATTERN) ?? []).length;
  const remainingCharacterCount = text.replace(CJK_CHARACTER_PATTERN, '').length;
  return cjkCharacterCount + Math.ceil(remainingCharacterCount / 4);
}

export function buildEvidenceSummary(ruleInput: RuleInput): ClaimEvidenceSummary {
  const claim = ruleInput.claim;
  const evidenceKeys = [
    `claim:${claim.claim_id}`,
    ...ruleInput.invoices.map(invoice => `invoice:${invoice.invoice_no}`),
    ...(ruleInput.contract === undefined ? [] : [`contract:${ruleInput.contract.contract_id}`]),
    ...(ruleInput.purchaseOrder === undefined ? [] : [`po:${ruleInput.purchaseOrder.po_id}`]),
    ...(ruleInput.travel === undefined ? [] : [`travel:${ruleInput.travel.travel_id}`]),
  ];

  return {
    claim: {
      claim_id: claim.claim_id,
      employee_id: claim.employee_id,
      project_id: claim.project_id,
      cost_center: claim.cost_center,
      amount_minor: claim.amount.amount_minor,
      currency: claim.amount.currency,
      submitted_at: claim.submitted_at,
      expense_date: claim.expense_date,
      invoice_nos: [...claim.invoice_nos],
      ...(claim.contract_id === undefined ? {} : { contract_id: claim.contract_id }),
      ...(claim.po_id === undefined ? {} : { po_id: claim.po_id }),
      ...(claim.travel_id === undefined ? {} : { travel_id: claim.travel_id }),
    },
    invoices: ruleInput.invoices.map(invoice => ({
      invoice_no: invoice.invoice_no,
      amount_minor: invoice.amount.amount_minor,
      currency: invoice.amount.currency,
      issued_at: invoice.issued_at,
      issuer_tax_id: maskIdentifier(invoice.issuer_tax_id),
      buyer_tax_id: maskIdentifier(invoice.buyer_tax_id),
      item_summary_snippet: truncateSnippet(invoice.item_summary, DEFAULT_SNIPPET_LENGTH),
    })),
    ...(ruleInput.contract === undefined
      ? {}
      : {
          contract: {
            contract_id: ruleInput.contract.contract_id,
            ...(ruleInput.contract.project_id === undefined
              ? {}
              : { project_id: ruleInput.contract.project_id }),
            supplier_id: maskIdentifier(ruleInput.contract.supplier_id),
            amount_minor: ruleInput.contract.amount.amount_minor,
            currency: ruleInput.contract.amount.currency,
            effective_from: ruleInput.contract.effective_from,
            effective_to: ruleInput.contract.effective_to,
          },
        }),
    ...(ruleInput.purchaseOrder === undefined
      ? {}
      : {
          purchase_order: {
            po_id: ruleInput.purchaseOrder.po_id,
            project_id: ruleInput.purchaseOrder.project_id,
            supplier_id: maskIdentifier(ruleInput.purchaseOrder.supplier_id),
            amount_minor: ruleInput.purchaseOrder.amount.amount_minor,
            currency: ruleInput.purchaseOrder.amount.currency,
            ordered_at: ruleInput.purchaseOrder.ordered_at,
          },
        }),
    ...(ruleInput.travel === undefined
      ? {}
      : {
          travel: {
            travel_id: ruleInput.travel.travel_id,
            employee_id: ruleInput.travel.employee_id,
            ...(ruleInput.travel.project_id === undefined
              ? {}
              : { project_id: ruleInput.travel.project_id }),
            destination: ruleInput.travel.destination,
            departed_at: ruleInput.travel.departed_at,
            returned_at: ruleInput.travel.returned_at,
            amount_minor: ruleInput.travel.amount.amount_minor,
            currency: ruleInput.travel.amount.currency,
          },
        }),
    evidence_keys: evidenceKeys,
  };
}

export function enforceEvidenceSummaryBudget(
  summary: ClaimEvidenceSummary,
  maxTokens = EVIDENCE_SUMMARY_TOKEN_BUDGET,
): EvidenceSummaryBudgetResult {
  const initialTokens = estimateTokenCount(JSON.stringify(summary));
  if (initialTokens <= maxTokens) {
    return {
      summary,
      estimated_tokens: initialTokens,
      max_tokens: maxTokens,
      within_budget: true,
      truncated_fields: [],
    };
  }

  for (const snippetLength of FALLBACK_SNIPPET_LENGTHS) {
    const shortenedSummary = shortenInvoiceSnippets(summary, snippetLength);
    const shortenedTokens = estimateTokenCount(JSON.stringify(shortenedSummary));
    if (shortenedTokens <= maxTokens) {
      return {
        summary: shortenedSummary,
        estimated_tokens: shortenedTokens,
        max_tokens: maxTokens,
        within_budget: true,
        truncated_fields: [`invoice_item_summaries:${snippetLength}`],
      };
    }
  }

  const summaryWithoutSnippets = removeInvoiceSnippets(summary);
  const tokensWithoutSnippets = estimateTokenCount(JSON.stringify(summaryWithoutSnippets));
  return {
    summary: summaryWithoutSnippets,
    estimated_tokens: tokensWithoutSnippets,
    max_tokens: maxTokens,
    within_budget: tokensWithoutSnippets <= maxTokens,
    truncated_fields: ['invoice_item_summaries:removed'],
  };
}

function truncateSnippet(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength)}...`;
}

function shortenInvoiceSnippets(
  summary: ClaimEvidenceSummary,
  snippetLength: number,
): ClaimEvidenceSummary {
  return {
    ...summary,
    invoices: summary.invoices.map(invoice => ({
      ...invoice,
      ...(invoice.item_summary_snippet === undefined
        ? {}
        : { item_summary_snippet: truncateSnippet(invoice.item_summary_snippet, snippetLength) }),
    })),
  };
}

function removeInvoiceSnippets(summary: ClaimEvidenceSummary): ClaimEvidenceSummary {
  return {
    ...summary,
    invoices: summary.invoices.map(invoice => {
      const { item_summary_snippet: _itemSummarySnippet, ...invoiceWithoutSnippet } = invoice;
      return invoiceWithoutSnippet;
    }),
  };
}
