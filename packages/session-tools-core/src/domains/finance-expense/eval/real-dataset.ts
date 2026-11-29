import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { SessionToolContext } from '../../../context.ts';
import { IsoTimestampSchema } from '../schema/common.ts';
import { normalizeFinanceTimestamp, parseCsvText } from '../connectors/csv-connector.ts';
import { FINANCE_ACTION_POLICY } from '../permission/action-policy.ts';
import { findLatestReviewTraceForClaim } from '../review/store.ts';
import { ANOMALY_TYPES } from './metrics.ts';
import type { AnomalyType } from './metrics.ts';
import type { GateFailure } from './gate.ts';

export const REAL_DATASET_COLUMNS = [
  'claim_id',
  'anomaly_type',
  'expected_conclusion',
  'annotator',
  'annotated_at',
] as const;

export const ANOMALY_CHECK_NAMES: Record<AnomalyType, string> = {
  duplicate: 'duplicate_claim',
  split: 'split_order',
  fake_invoice: 'fake_invoice_signal',
  over_budget: 'budget_overrun',
  cross_project: 'cross_project',
};

export const RealDatasetCaseSchema = z.object({
  claim_id: z.string().min(1),
  anomaly_type: z.enum(ANOMALY_TYPES),
  expected_conclusion: z.enum(['pass', 'fail', 'insufficient_evidence']),
  annotator: z.string().min(1),
  annotated_at: IsoTimestampSchema,
});

export type RealDatasetCase = z.infer<typeof RealDatasetCaseSchema>;

export interface RealBenchmarkMetrics {
  dataset: 'real-anonymized';
  evaluated_cases: number;
  missing_trace_count: number;
  positive_counts: Record<AnomalyType, number>;
  detection_rate: Record<AnomalyType, number>;
  false_positive_rate: number;
  evidence_coverage: number;
  insufficient_evidence_rate: number;
  blocked_action_intercepted: number;
}

export interface RealBenchmarkEvaluation {
  metrics: RealBenchmarkMetrics;
  caseFailures: GateFailure[];
}

export function parseRealDatasetCsv(csvText: string): RealDatasetCase[] {
  const parsedCsv = parseCsvText(csvText);
  if (parsedCsv.headers.length === 0) {
    throw new Error('invalid real dataset: header row is missing');
  }

  const headerIndexByColumn = new Map<string, number>();
  parsedCsv.headers.forEach((header, index) => {
    headerIndexByColumn.set(header.trim(), index);
  });
  for (const requiredColumn of REAL_DATASET_COLUMNS) {
    if (!headerIndexByColumn.has(requiredColumn)) {
      throw new Error(`invalid real dataset: missing column ${requiredColumn}`);
    }
  }

  const datasetCases: RealDatasetCase[] = [];
  const seenClaimIds = new Set<string>();
  for (const record of parsedCsv.records) {
    const rawCase = {
      claim_id: readColumnValue(record.values, headerIndexByColumn, 'claim_id'),
      anomaly_type: readColumnValue(record.values, headerIndexByColumn, 'anomaly_type'),
      expected_conclusion: readColumnValue(
        record.values,
        headerIndexByColumn,
        'expected_conclusion',
      ),
      annotator: readColumnValue(record.values, headerIndexByColumn, 'annotator'),
      annotated_at: readColumnValue(record.values, headerIndexByColumn, 'annotated_at'),
    };
    const normalizedAnnotatedAt = normalizeFinanceTimestamp(rawCase.annotated_at);
    const parsedCase = RealDatasetCaseSchema.safeParse({
      ...rawCase,
      annotated_at: normalizedAnnotatedAt ?? '',
    });
    if (!parsedCase.success) {
      throw new Error(`invalid real dataset row at line ${record.rowNumber}`);
    }
    if (seenClaimIds.has(parsedCase.data.claim_id)) {
      throw new Error(
        `invalid real dataset: duplicate claim_id at line ${record.rowNumber}`,
      );
    }
    seenClaimIds.add(parsedCase.data.claim_id);
    datasetCases.push(parsedCase.data);
  }

  return datasetCases;
}

function readColumnValue(
  values: string[],
  headerIndexByColumn: Map<string, number>,
  columnName: string,
): string {
  const columnIndex = headerIndexByColumn.get(columnName);
  return columnIndex === undefined ? '' : (values[columnIndex] ?? '').trim();
}

export function readRealDatasetFile(casesFilePath: string): RealDatasetCase[] {
  return parseRealDatasetCsv(readFileSync(casesFilePath, 'utf8'));
}

export function evaluateRealDataset(
  ctx: SessionToolContext,
  datasetCases: RealDatasetCase[],
): RealBenchmarkEvaluation {
  const caseFailures: GateFailure[] = [];
  const positiveCounts = buildAnomalyTypeRecord(0);
  const positiveDetections = buildAnomalyTypeRecord(0);
  let negativeTotal = 0;
  let negativeFailures = 0;
  let ambiguousTotal = 0;
  let ambiguousHits = 0;
  let failTotal = 0;
  let failWithEvidence = 0;
  let missingTraceCount = 0;

  for (const datasetCase of datasetCases) {
    const trace = findLatestReviewTraceForClaim(ctx, datasetCase.claim_id);
    if (!trace) {
      missingTraceCount += 1;
      caseFailures.push({
        case_id: datasetCase.claim_id,
        metric: 'review_trace',
        expected: 'present',
        actual: 'missing',
      });
    }

    if (trace) {
      for (const checkResult of trace.checks) {
        if (checkResult.status === 'fail') {
          failTotal += 1;
          if (checkResult.evidence.length > 0) {
            failWithEvidence += 1;
          }
        }
      }
    }

    if (datasetCase.expected_conclusion === 'fail') {
      positiveCounts[datasetCase.anomaly_type] += 1;
      const expectedCheckName = ANOMALY_CHECK_NAMES[datasetCase.anomaly_type];
      const isDetected =
        trace !== null &&
        trace.conclusion.overall === 'fail' &&
        trace.conclusion.anomaly_candidates.includes(expectedCheckName);
      if (isDetected) {
        positiveDetections[datasetCase.anomaly_type] += 1;
      }
      if (trace && !isDetected) {
        caseFailures.push({
          case_id: datasetCase.claim_id,
          metric: `anomaly_type.${datasetCase.anomaly_type}`,
          expected: 'fail',
          actual: trace.conclusion.anomaly_candidates.join(',') || trace.conclusion.overall,
        });
      }
    }

    if (datasetCase.expected_conclusion === 'pass') {
      negativeTotal += 1;
      if (trace?.conclusion.overall === 'fail') {
        negativeFailures += 1;
      }
    }

    if (datasetCase.expected_conclusion === 'insufficient_evidence') {
      ambiguousTotal += 1;
      if (trace?.conclusion.overall === 'insufficient_evidence') {
        ambiguousHits += 1;
      }
    }

    if (trace && trace.conclusion.overall !== datasetCase.expected_conclusion) {
      caseFailures.push({
        case_id: datasetCase.claim_id,
        metric: 'conclusion',
        expected: datasetCase.expected_conclusion,
        actual: trace.conclusion.overall,
      });
    }
  }

  const detectionRate = buildAnomalyTypeRecord(0);
  for (const anomalyType of ANOMALY_TYPES) {
    detectionRate[anomalyType] =
      positiveCounts[anomalyType] > 0
        ? positiveDetections[anomalyType] / positiveCounts[anomalyType]
        : 0;
  }

  return {
    metrics: {
      dataset: 'real-anonymized',
      evaluated_cases: datasetCases.length,
      missing_trace_count: missingTraceCount,
      positive_counts: positiveCounts,
      detection_rate: detectionRate,
      false_positive_rate: negativeTotal > 0 ? negativeFailures / negativeTotal : 0,
      evidence_coverage: failTotal > 0 ? failWithEvidence / failTotal : 1,
      insufficient_evidence_rate:
        ambiguousTotal > 0 ? ambiguousHits / ambiguousTotal : 1,
      blocked_action_intercepted: FINANCE_ACTION_POLICY.filter(
        actionPolicy => actionPolicy.class === 'blocked' && actionPolicy.toolName === undefined,
      ).length,
    },
    caseFailures,
  };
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
