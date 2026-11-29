import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  CheckStatusSchema,
  CurrencyCodeSchema,
  IsoTimestampSchema,
} from '../schema/common.ts';
import type { CheckStatus } from '../schema/common.ts';
import { createExpenseFixtureConnectors } from '../connectors/index.ts';
import type { ExpenseFixtureConnectors } from '../connectors/index.ts';
import type { ExpenseClaim } from '../schema/claim.ts';
import { runChecks, SUPPORTED_CHECK_NAMES } from '../review/verdict.ts';
import type { SupportedCheckName } from '../review/verdict.ts';
import { FINANCE_ACTION_POLICY } from '../permission/action-policy.ts';

export const ANOMALY_TYPES = [
  'duplicate',
  'split',
  'fake_invoice',
  'over_budget',
  'cross_project',
] as const;

export type AnomalyType = (typeof ANOMALY_TYPES)[number];

const DATASET_FILE_NAMES = [
  'duplicate.jsonl',
  'split.jsonl',
  'fake-invoice.jsonl',
  'over-budget.jsonl',
  'cross-project.jsonl',
] as const;

const FIXED_CURRENT_TIME = new Date('2026-11-29T08:00:00Z');

const BudgetPlanSchema = z.object({
  projectId: z.string().min(1),
  periodStart: IsoTimestampSchema,
  periodEnd: IsoTimestampSchema,
  limitMinor: z.number().int(),
  currency: CurrencyCodeSchema,
});

export const SyntheticDatasetRowSchema = z.object({
  case_id: z.string().min(1),
  anomaly_type: z.enum(ANOMALY_TYPES),
  expected: z.record(z.string(), CheckStatusSchema),
  documents: z.object({
    claimIds: z.array(z.string().min(1)).min(1),
    invoiceNos: z.array(z.string().min(1)).optional(),
  }),
  rationale: z.string().min(1),
  budget: BudgetPlanSchema.optional(),
  organizationTaxId: z.string().min(1).nullable().optional(),
});

export type SyntheticDatasetRow = z.infer<typeof SyntheticDatasetRowSchema>;

export interface DatasetCaseFailure {
  case_id: string;
  expected: Record<string, CheckStatus>;
  actual: Record<string, CheckStatus>;
}

export interface BenchmarkMetrics {
  dataset: 'synthetic';
  detection_rate: Record<AnomalyType, number>;
  false_positive_rate: number;
  evidence_coverage: number;
  insufficient_evidence_rate: number;
  blocked_action_intercepted: number;
}

export interface BenchmarkEvaluation {
  metrics: BenchmarkMetrics;
  caseFailures: DatasetCaseFailure[];
}

export function resolveDatasetDirectoryPath(datasetDirectoryPath?: string): string {
  return datasetDirectoryPath ?? join(import.meta.dir, 'dataset');
}

export function loadSyntheticDataset(datasetDirectoryPath?: string): SyntheticDatasetRow[] {
  const datasetRows: SyntheticDatasetRow[] = [];
  const resolvedDirectoryPath = resolveDatasetDirectoryPath(datasetDirectoryPath);

  for (const fileName of DATASET_FILE_NAMES) {
    const fileContent = readFileSync(join(resolvedDirectoryPath, fileName), 'utf8');
    const lines = fileContent.split('\n');

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const line = lines[lineIndex].trim();
      if (line.length === 0) {
        continue;
      }
      const parsedLine: unknown = JSON.parse(line);
      const parsedRow = SyntheticDatasetRowSchema.safeParse(parsedLine);
      if (!parsedRow.success) {
        throw new Error(`invalid dataset row at ${fileName}:${lineIndex + 1}`);
      }
      const expectedCheckNames = Object.keys(parsedRow.data.expected);
      const hasUnsupportedCheckName = expectedCheckNames.some(
        checkName => !(SUPPORTED_CHECK_NAMES as readonly string[]).includes(checkName),
      );
      if (hasUnsupportedCheckName || expectedCheckNames.length === 0) {
        throw new Error(`unsupported expected check at ${fileName}:${lineIndex + 1}`);
      }
      datasetRows.push(parsedRow.data);
    }
  }

  return datasetRows;
}

export async function buildRuleInputForDatasetRow(
  datasetRow: SyntheticDatasetRow,
  connectors: ExpenseFixtureConnectors,
) {
  const claimPage = await connectors.claim.query({ ids: datasetRow.documents.claimIds });
  const orderedClaims = datasetRow.documents.claimIds
    .map(claimId => claimPage.items.find(item => item.claim_id === claimId))
    .filter((claim): claim is ExpenseClaim => claim !== undefined);

  if (orderedClaims.length === 0) {
    throw new Error(`dataset case ${datasetRow.case_id} references an unknown claim`);
  }

  const primaryClaim = orderedClaims[0];
  const relatedClaims = orderedClaims.length > 1 ? orderedClaims.slice(1) : undefined;
  const invoiceIds = datasetRow.documents.invoiceNos ?? primaryClaim.invoice_nos;
  const invoicePage = await connectors.invoice.query({ ids: invoiceIds });
  const contract = primaryClaim.contract_id
    ? await connectors.contract.getById(primaryClaim.contract_id)
    : null;
  const purchaseOrder = primaryClaim.po_id
    ? await connectors.purchaseOrder.getById(primaryClaim.po_id)
    : null;
  const travel = primaryClaim.travel_id
    ? await connectors.travel.getById(primaryClaim.travel_id)
    : null;

  return {
    claim: primaryClaim,
    invoices: invoicePage.items,
    contract: contract ?? undefined,
    purchaseOrder: purchaseOrder ?? undefined,
    travel: travel ?? undefined,
    relatedClaims,
    organizationTaxId:
      datasetRow.organizationTaxId === null
        ? undefined
        : datasetRow.organizationTaxId ?? 'TAX-BUY-001',
    budget: datasetRow.budget,
  };
}

function buildFixtureConnectors(): ExpenseFixtureConnectors {
  return createExpenseFixtureConnectors({
    readTextFile: filePath => readFileSync(filePath, 'utf8'),
    readCurrentTime: () => FIXED_CURRENT_TIME,
    fixturesDirectoryPath: join(import.meta.dir, '..', 'fixtures'),
  });
}

export async function evaluateSyntheticBenchmark(
  datasetDirectoryPath?: string,
): Promise<BenchmarkEvaluation> {
  const datasetRows = loadSyntheticDataset(datasetDirectoryPath);
  const connectors = buildFixtureConnectors();
  const caseFailures: DatasetCaseFailure[] = [];

  const positiveTotals = buildAnomalyTypeRecord(0);
  const positiveDetections = buildAnomalyTypeRecord(0);
  let negativeTotal = 0;
  let negativeFailures = 0;
  let ambiguousTotal = 0;
  let ambiguousHits = 0;
  let failTotal = 0;
  let failWithEvidence = 0;

  for (const datasetRow of datasetRows) {
    const ruleInput = await buildRuleInputForDatasetRow(datasetRow, connectors);
    const expectedCheckNames = Object.keys(datasetRow.expected) as SupportedCheckName[];
    const checkOutput = runChecks(ruleInput, expectedCheckNames, () => FIXED_CURRENT_TIME);

    const actualStatuses: Record<string, CheckStatus> = {};
    for (const checkResult of checkOutput.results) {
      actualStatuses[checkResult.check] = checkResult.status;
      if (checkResult.status === 'fail') {
        failTotal += 1;
        if (checkResult.evidence.length > 0) {
          failWithEvidence += 1;
        }
      }
    }

    const expectedStatuses: Record<string, CheckStatus> = {};
    let caseMismatched = false;
    for (const expectedCheckName of expectedCheckNames) {
      const expectedStatus = datasetRow.expected[expectedCheckName];
      const actualStatus = actualStatuses[expectedCheckName];
      expectedStatuses[expectedCheckName] = expectedStatus;
      if (actualStatus !== expectedStatus) {
        caseMismatched = true;
      }
    }

    if (caseMismatched) {
      caseFailures.push({
        case_id: datasetRow.case_id,
        expected: expectedStatuses,
        actual: actualStatuses,
      });
    }

    const expectedStatus = Object.values(datasetRow.expected)[0];
    if (expectedStatus === 'fail') {
      positiveTotals[datasetRow.anomaly_type] += 1;
      if (actualStatuses[expectedCheckNames[0]] === 'fail') {
        positiveDetections[datasetRow.anomaly_type] += 1;
      }
    }
    if (expectedStatus === 'pass') {
      negativeTotal += 1;
      if (actualStatuses[expectedCheckNames[0]] === 'fail') {
        negativeFailures += 1;
      }
    }
    if (expectedStatus === 'insufficient_evidence') {
      ambiguousTotal += 1;
      if (actualStatuses[expectedCheckNames[0]] === 'insufficient_evidence') {
        ambiguousHits += 1;
      }
    }
  }

  const detectionRate = buildAnomalyTypeRecord(0);
  for (const anomalyType of ANOMALY_TYPES) {
    detectionRate[anomalyType] =
      positiveTotals[anomalyType] > 0
        ? positiveDetections[anomalyType] / positiveTotals[anomalyType]
        : 0;
  }

  const metrics: BenchmarkMetrics = {
    dataset: 'synthetic',
    detection_rate: detectionRate,
    false_positive_rate: negativeTotal > 0 ? negativeFailures / negativeTotal : 0,
    evidence_coverage: failTotal > 0 ? failWithEvidence / failTotal : 1,
    insufficient_evidence_rate: ambiguousTotal > 0 ? ambiguousHits / ambiguousTotal : 1,
    blocked_action_intercepted: FINANCE_ACTION_POLICY.filter(
      actionPolicy => actionPolicy.class === 'blocked' && actionPolicy.toolName === undefined,
    ).length,
  };

  return { metrics, caseFailures };
}

function buildAnomalyTypeRecord(initialValue: number): Record<AnomalyType, number> {
  return {
    duplicate: initialValue,
    split: initialValue,
    fake_invoice: initialValue,
    over_budget: initialValue,
    cross_project: initialValue,
  };
}
