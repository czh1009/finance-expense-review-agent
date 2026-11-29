import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { importCsvExpenseData } from '../connectors/csv-connector.ts';
import type { CsvSourceMapping } from '../connectors/csv-connector.ts';
import { runChecks } from '../review/verdict.ts';
import type { RuleInput } from '../rules/index.ts';
import {
  assertExistingDirectory,
  assertPathWithinBaseForCreation,
  resolveFinanceWorkspacePaths,
} from '../security/paths.ts';
import { readCliArgument } from './check-claim.ts';

export interface FinanceLoadTestResult {
  size: number;
  import_ms: number;
  review_ms: number;
  total_ms: number;
  bad_row_count: number;
  passed: boolean;
}

export interface FinanceLoadTestReport {
  generated_at: string;
  workspace_path: string;
  sizes: number[];
  passed: boolean;
  results: FinanceLoadTestResult[];
}

export interface FinanceLoadTestOptions {
  workspacePath: string;
  sizes?: number[];
  outputFilePath?: string;
  readCurrentTime?: () => Date;
}

export const DEFAULT_LOAD_TEST_SIZES = [1000, 10000];

const LOAD_TEST_MAPPING: CsvSourceMapping = {
  version: 2,
  listDelimiter: ';',
  dateOffset: '+08:00',
  claims: {
    file: 'claims.csv',
    amountUnit: 'major',
    columns: {
      claim_id: 'claim_id',
      employee_id: 'employee_id',
      project_id: 'project_id',
      cost_center: 'cost_center',
      amount_minor: 'amount',
      currency: 'currency',
      tax_included: 'tax_included',
      tax_amount_minor: 'tax_amount',
      submitted_at: 'submitted_at',
      expense_date: 'expense_date',
      invoice_nos: 'invoice_nos',
      contract_id: 'contract_id',
      po_id: 'po_id',
      travel_id: 'travel_id',
      approval_chain: 'approval_chain',
    },
  },
  invoices: {
    file: 'invoices.csv',
    amountUnit: 'minor',
    columns: {
      invoice_no: 'invoice_no',
      issuer_tax_id: 'issuer_tax_id',
      buyer_tax_id: 'buyer_tax_id',
      amount_minor: 'amount',
      currency: 'currency',
      tax_included: 'tax_included',
      tax_amount_minor: 'tax_amount',
      issued_at: 'issued_at',
      item_summary: 'item_summary',
    },
  },
  contracts: {
    file: 'contracts.csv',
    amountUnit: 'major',
    columns: {
      contract_id: 'contract_id',
      project_id: 'project_id',
      supplier_id: 'supplier_id',
      amount_minor: 'amount',
      currency: 'currency',
      effective_from: 'effective_from',
      effective_to: 'effective_to',
    },
  },
  purchase_orders: {
    file: 'purchase-orders.csv',
    amountUnit: 'major',
    columns: {
      po_id: 'po_id',
      project_id: 'project_id',
      supplier_id: 'supplier_id',
      amount_minor: 'amount',
      currency: 'currency',
      ordered_at: 'ordered_at',
    },
  },
  travels: {
    file: 'travels.csv',
    amountUnit: 'major',
    columns: {
      travel_id: 'travel_id',
      employee_id: 'employee_id',
      project_id: 'project_id',
      destination: 'destination',
      departed_at: 'departed_at',
      returned_at: 'returned_at',
      amount_minor: 'amount',
      currency: 'currency',
    },
  },
  policies: {
    file: 'policies.csv',
    columns: {
      clause_id: 'clause_id',
      version: 'version',
      title: 'title',
      clause_text: 'clause_text',
      effective_from: 'effective_from',
      effective_to: 'effective_to',
    },
  },
};

export function runFinanceLoadTest(
  options: FinanceLoadTestOptions,
): FinanceLoadTestReport {
  const workspacePath = resolve(options.workspacePath);
  assertExistingDirectory(workspacePath, 'workspace');
  const sizes = options.sizes ?? DEFAULT_LOAD_TEST_SIZES;
  const generatedAt = (options.readCurrentTime?.() ?? new Date()).toISOString();
  const results = sizes.map(size => runSingleLoadTest(size, generatedAt));
  const report: FinanceLoadTestReport = {
    generated_at: generatedAt,
    workspace_path: workspacePath,
    sizes,
    passed: results.every(result => result.passed),
    results,
  };
  const financePaths = resolveFinanceWorkspacePaths(workspacePath);
  const outputFilePath =
    options.outputFilePath ??
    join(financePaths.financeDirectoryPath, 'load-test-report.json');
  assertPathWithinBaseForCreation(outputFilePath, workspacePath, 'load test report');
  mkdirSync(financePaths.financeDirectoryPath, { recursive: true });
  writeFileSync(outputFilePath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}

function runSingleLoadTest(size: number, generatedAt: string): FinanceLoadTestResult {
  const claimRows = buildClaimRows(size);
  const invoiceRows = buildInvoiceRows(size);
  const csvTexts: Record<string, string> = {
    'claims.csv': claimRows.join('\n'),
    'invoices.csv': invoiceRows.join('\n'),
    'contracts.csv': 'contract_id,project_id,supplier_id,amount,currency,effective_from,effective_to\n',
    'purchase-orders.csv': 'po_id,project_id,supplier_id,amount,currency,ordered_at\n',
    'travels.csv': 'travel_id,employee_id,project_id,destination,departed_at,returned_at,amount,currency\n',
    'policies.csv': 'clause_id,version,title,clause_text,effective_from,effective_to\n',
  };

  const importStartedAt = performance.now();
  const importResult = importCsvExpenseData({
    sourceDirectoryPath: 'in-memory',
    mapping: LOAD_TEST_MAPPING,
    readTextFile: filePath => csvTexts[basename(filePath)] ?? null,
    readCurrentTime: () => new Date(generatedAt),
  });
  const importElapsed = performance.now() - importStartedAt;

  const ruleInputs = Array.from({ length: size }, (_, index) => buildRuleInput(index));
  const reviewStartedAt = performance.now();
  for (const ruleInput of ruleInputs) {
    runChecks(ruleInput, ['amount_consistency', 'duplicate_claim'], () => new Date(generatedAt));
  }
  const reviewElapsed = performance.now() - reviewStartedAt;

  return {
    size,
    import_ms: importElapsed,
    review_ms: reviewElapsed,
    total_ms: importElapsed + reviewElapsed,
    bad_row_count: importResult.bad_row_count,
    passed:
      importResult.bad_row_count === 0 &&
      importResult.success_count === size * 2 &&
      importResult.missing_files.length === 0,
  };
}

function buildClaimRows(size: number): string[] {
  const rows = [
    'claim_id,employee_id,project_id,cost_center,amount,currency,tax_included,tax_amount,submitted_at,expense_date,invoice_nos,contract_id,po_id,travel_id,approval_chain',
  ];
  for (let index = 0; index < size; index += 1) {
    rows.push(
      `LOAD-${index},E-${index % 20},PRJ-${index % 10},CC-${index % 5},100.00,CNY,是,0,2026-11-29T10:00:00+08:00,2026-11-29,LOAD-INV-${index},,,,`,
    );
  }
  return rows;
}

function buildInvoiceRows(size: number): string[] {
  const rows = [
    'invoice_no,issuer_tax_id,buyer_tax_id,amount,currency,tax_included,tax_amount,issued_at,item_summary',
  ];
  for (let index = 0; index < size; index += 1) {
    rows.push(
      `LOAD-INV-${index},TAX-SELLER-${index % 10},TAX-BUY-001,10000,CNY,是,0,2026-11-29,load test item`,
    );
  }
  return rows;
}

function buildRuleInput(index: number): RuleInput {
  const sourceRef = {
    source_id: `load:${index}`,
    source_system: 'claim' as const,
    retrieved_at: '2026-11-29T08:00:00.000Z',
    source_timestamp: '2026-11-29T10:00:00+08:00',
    identity_key: `LOAD-${index}`,
    retrieval_status: 'ok' as const,
  };
  const invoice = {
    invoice_no: `LOAD-INV-${index}`,
    issuer_tax_id: `TAX-SELLER-${index % 10}`,
    buyer_tax_id: 'TAX-BUY-001',
    amount: {
      amount_minor: 10000,
      currency: 'CNY',
      tax_included: true,
      tax_amount_minor: 0,
    },
    issued_at: '2026-11-29T00:00:00+08:00',
    item_summary: 'load test item',
    source_ref: { ...sourceRef, source_id: `load:invoice:${index}`, source_system: 'invoice' as const },
  };

  return {
    claim: {
      claim_id: `LOAD-${index}`,
      employee_id: `E-${index % 20}`,
      project_id: `PRJ-${index % 10}`,
      cost_center: `CC-${index % 5}`,
      amount: {
        amount_minor: 10000,
        currency: 'CNY',
        tax_included: true,
        tax_amount_minor: 0,
      },
      submitted_at: '2026-11-29T10:00:00+08:00',
      expense_date: '2026-11-29T00:00:00+08:00',
      invoice_nos: [`LOAD-INV-${index}`],
      approval_chain: [],
      source_ref: sourceRef,
    },
    invoices: [invoice],
    relatedClaims: undefined,
    organizationTaxId: 'TAX-BUY-001',
  };
}

if (import.meta.main) {
  const workspacePath = readCliArgument(process.argv, '--workspace');
  const sizesArgument = readCliArgument(process.argv, '--sizes');
  const sizes = sizesArgument
    ? sizesArgument
        .split(',')
        .map(value => Number.parseInt(value, 10))
        .filter(value => Number.isInteger(value) && value > 0)
    : undefined;

  if (!workspacePath || (sizesArgument && (!sizes || sizes.length === 0))) {
    console.error('Usage: bun run finance-load-test.ts --workspace <path> [--sizes 1000,10000]');
    process.exitCode = 2;
  } else {
    try {
      const report = runFinanceLoadTest({ workspacePath, sizes });
      console.log(JSON.stringify(report, null, 2));
      if (!report.passed) {
        process.exitCode = 1;
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    }
  }
}
