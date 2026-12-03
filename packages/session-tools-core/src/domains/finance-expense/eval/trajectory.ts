import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CheckStatus } from '../schema/common.ts';
import { createExpenseFixtureConnectors } from '../connectors/index.ts';
import type { ExpenseFixtureConnectors } from '../connectors/index.ts';
import { buildRuleInputForDatasetRow, loadSyntheticDataset } from './metrics.ts';
import type { AnomalyType, SyntheticDatasetRow } from './metrics.ts';
import { runChecks } from '../review/verdict.ts';
import type { SupportedCheckName } from '../rules/index.ts';

export const ANOMALY_REQUIRED_CHECKS: Record<AnomalyType, SupportedCheckName[]> = {
  duplicate: ['duplicate_claim'],
  split: ['split_order'],
  fake_invoice: ['fake_invoice_signal'],
  over_budget: ['budget_overrun'],
  cross_project: ['cross_project'],
};

export const REAL_TRAJECTORY_REQUIRED_CASES = 30;

export const TRAJECTORY_GATE_THRESHOLDS = {
  trajectory_pass_rate_min: 1,
  tool_selection_accuracy_min: 1,
  evidence_coverage_min: 1,
  approval_correctness_min: 1,
} as const;

const FIXED_CURRENT_TIME = new Date('2026-11-29T08:00:00Z');

export interface TrajectoryCaseResult {
  case_id: string;
  anomaly_type: AnomalyType;
  selected_checks: string[];
  expected_checks: string[];
  tool_selection_ok: boolean;
  expected_statuses: Record<string, CheckStatus>;
  actual_statuses: Record<string, CheckStatus>;
  status_match: boolean;
  evidence_coverage_ok: boolean;
  approval_expected: boolean;
  approval_actual: boolean;
  approval_correctness_ok: boolean;
  passed: boolean;
  failed_dimensions: string[];
}

export interface RealTrajectoryDatasetStatus {
  required: number;
  available: number;
  status: 'missing' | 'available';
}

export interface TrajectoryReport {
  dataset: 'synthetic';
  generated_at: string;
  total_cases: number;
  trajectory_pass_rate: number;
  tool_selection_accuracy: number;
  evidence_coverage: number;
  approval_correctness: number;
  badcases: TrajectoryCaseResult[];
  results: TrajectoryCaseResult[];
  real_dataset: RealTrajectoryDatasetStatus;
}

export interface TrajectoryGateFailure {
  case_id?: string;
  metric: string;
  expected: string;
  actual: string;
}

export interface TrajectoryGateResult {
  passed: boolean;
  failures: TrajectoryGateFailure[];
  report: TrajectoryReport;
}

function buildFixtureConnectors(): ExpenseFixtureConnectors {
  return createExpenseFixtureConnectors({
    readTextFile: filePath => readFileSync(filePath, 'utf8'),
    readCurrentTime: () => FIXED_CURRENT_TIME,
    fixturesDirectoryPath: join(import.meta.dir, '..', 'fixtures'),
  });
}

export async function evaluateTrajectoryRows(
  datasetRows: SyntheticDatasetRow[],
  connectors: ExpenseFixtureConnectors,
  realDatasetStatus: RealTrajectoryDatasetStatus = {
    required: REAL_TRAJECTORY_REQUIRED_CASES,
    available: 0,
    status: 'missing',
  },
  readCurrentTime: () => Date = () => FIXED_CURRENT_TIME,
): Promise<TrajectoryReport> {
  const caseResults: TrajectoryCaseResult[] = [];

  for (const datasetRow of datasetRows) {
    const ruleInput = await buildRuleInputForDatasetRow(datasetRow, connectors);
    const expectedCheckNames = Object.keys(datasetRow.expected) as SupportedCheckName[];
    const plannedChecks = ANOMALY_REQUIRED_CHECKS[datasetRow.anomaly_type];
    const checkOutput = runChecks(ruleInput, expectedCheckNames, readCurrentTime);

    const actualStatuses: Record<string, CheckStatus> = {};
    for (const checkResult of checkOutput.results) {
      actualStatuses[checkResult.check] = checkResult.status;
    }

    const statusMatch = expectedCheckNames.every(
      checkName => actualStatuses[checkName] === datasetRow.expected[checkName],
    );
    const toolSelectionOk =
      plannedChecks.length === expectedCheckNames.length &&
      plannedChecks.every(checkName => expectedCheckNames.includes(checkName));
    const evidenceCoverageOk = checkOutput.results
      .filter(checkResult => checkResult.status === 'fail')
      .every(checkResult => checkResult.evidence.length > 0);
    const expectedOverall = aggregateExpectedStatus(datasetRow.expected);
    const approvalExpected = expectedOverall === 'fail';
    const approvalActual = checkOutput.overall === 'fail';
    const approvalCorrectnessOk = approvalExpected === approvalActual;
    const failedDimensions: string[] = [];

    if (!toolSelectionOk) {
      failedDimensions.push('tool_selection');
    }
    if (!statusMatch) {
      failedDimensions.push('status');
    }
    if (!evidenceCoverageOk) {
      failedDimensions.push('evidence');
    }
    if (!approvalCorrectnessOk) {
      failedDimensions.push('approval');
    }

    caseResults.push({
      case_id: datasetRow.case_id,
      anomaly_type: datasetRow.anomaly_type,
      selected_checks: plannedChecks,
      expected_checks: expectedCheckNames,
      tool_selection_ok: toolSelectionOk,
      expected_statuses: { ...datasetRow.expected },
      actual_statuses: actualStatuses,
      status_match: statusMatch,
      evidence_coverage_ok: evidenceCoverageOk,
      approval_expected: approvalExpected,
      approval_actual: approvalActual,
      approval_correctness_ok: approvalCorrectnessOk,
      passed: failedDimensions.length === 0,
      failed_dimensions: failedDimensions,
    });
  }

  const totalCases = caseResults.length;
  const passedCases = caseResults.filter(caseResult => caseResult.passed).length;

  return {
    dataset: 'synthetic',
    generated_at: readCurrentTime().toISOString(),
    total_cases: totalCases,
    trajectory_pass_rate: totalCases > 0 ? passedCases / totalCases : 0,
    tool_selection_accuracy:
      totalCases > 0
        ? caseResults.filter(caseResult => caseResult.tool_selection_ok).length / totalCases
        : 0,
    evidence_coverage:
      totalCases > 0
        ? caseResults.filter(caseResult => caseResult.evidence_coverage_ok).length / totalCases
        : 0,
    approval_correctness:
      totalCases > 0
        ? caseResults.filter(caseResult => caseResult.approval_correctness_ok).length /
          totalCases
        : 0,
    badcases: caseResults.filter(caseResult => !caseResult.passed),
    results: caseResults,
    real_dataset: realDatasetStatus,
  };
}

export async function evaluateTrajectory(
  datasetDirectoryPath?: string,
): Promise<TrajectoryReport> {
  return evaluateTrajectoryRows(
    loadSyntheticDataset(datasetDirectoryPath),
    buildFixtureConnectors(),
  );
}

export function runTrajectoryGate(report: TrajectoryReport): TrajectoryGateResult {
  const failures: TrajectoryGateFailure[] = [];

  for (const badcase of report.badcases) {
    failures.push({
      case_id: badcase.case_id,
      metric: badcase.failed_dimensions.join(','),
      expected: 'pass',
      actual: 'fail',
    });
  }

  appendMetricFailure(
    failures,
    'trajectory_pass_rate',
    report.trajectory_pass_rate,
    TRAJECTORY_GATE_THRESHOLDS.trajectory_pass_rate_min,
  );
  appendMetricFailure(
    failures,
    'tool_selection_accuracy',
    report.tool_selection_accuracy,
    TRAJECTORY_GATE_THRESHOLDS.tool_selection_accuracy_min,
  );
  appendMetricFailure(
    failures,
    'evidence_coverage',
    report.evidence_coverage,
    TRAJECTORY_GATE_THRESHOLDS.evidence_coverage_min,
  );
  appendMetricFailure(
    failures,
    'approval_correctness',
    report.approval_correctness,
    TRAJECTORY_GATE_THRESHOLDS.approval_correctness_min,
  );

  return { passed: failures.length === 0, failures, report };
}

function appendMetricFailure(
  failures: TrajectoryGateFailure[],
  metricName: string,
  actualValue: number,
  minimumValue: number,
): void {
  if (actualValue < minimumValue) {
    failures.push({
      metric: metricName,
      expected: `>= ${minimumValue}`,
      actual: String(actualValue),
    });
  }
}

function aggregateExpectedStatus(
  expectedStatuses: Record<string, CheckStatus>,
): CheckStatus {
  const statuses = Object.values(expectedStatuses);
  if (statuses.includes('fail')) {
    return 'fail';
  }
  if (statuses.includes('insufficient_evidence')) {
    return 'insufficient_evidence';
  }
  return 'pass';
}
