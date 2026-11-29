import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readCliArgument } from './check-claim.ts';
import { buildFinanceCliContext } from './context.ts';
import {
  assertExistingDirectory,
  assertPathWithinBase,
  assertPathWithinBaseForCreation,
  resolveFinanceWorkspacePaths,
} from '../security/paths.ts';
import {
  evaluateRealDataset,
  readRealDatasetFile,
} from '../eval/real-dataset.ts';
import type { RealBenchmarkMetrics } from '../eval/real-dataset.ts';
import {
  DEFAULT_REAL_GATE_THRESHOLDS,
  loadRealGateThresholds,
  runRealBenchmarkGate,
} from '../eval/real-gate.ts';
import type { GateFailure } from '../eval/gate.ts';

export interface EvalRealCliOptions {
  workspacePath: string;
  casesFilePath?: string;
  thresholdsFilePath?: string;
  readCurrentTime?: () => Date;
}

export interface RealEvalReport {
  dataset: 'real-anonymized';
  generated_at: string;
  workspace_path: string;
  cases_path: string;
  passed: boolean;
  metrics: RealBenchmarkMetrics;
  failures: GateFailure[];
}

export interface EvalRealCliResult {
  report: RealEvalReport;
  report_path: string;
}

export function runEvalRealCli(options: EvalRealCliOptions): EvalRealCliResult {
  const workspacePath = resolve(options.workspacePath);
  assertExistingDirectory(workspacePath, 'workspace');
  const financePaths = resolveFinanceWorkspacePaths(workspacePath);
  const casesFilePath = resolve(
    options.casesFilePath ?? join(financePaths.financeDirectoryPath, 'eval', 'cases.csv'),
  );
  assertPathWithinBase(casesFilePath, workspacePath, 'cases file');
  if (!existsSync(casesFilePath)) {
    throw new Error('INVALID_ARGUMENT: cases file must exist');
  }

  const defaultThresholdsFilePath = join(
    financePaths.mappingsDirectoryPath,
    'gate-thresholds.json',
  );
  const explicitThresholdsFilePath = options.thresholdsFilePath
    ? resolve(options.thresholdsFilePath)
    : undefined;
  if (explicitThresholdsFilePath) {
    assertPathWithinBase(explicitThresholdsFilePath, workspacePath, 'thresholds file');
    assertPathWithinBase(
      explicitThresholdsFilePath,
      financePaths.mappingsDirectoryPath,
      'thresholds file',
    );
  }
  const thresholdsFilePath =
    explicitThresholdsFilePath ??
    (existsSync(defaultThresholdsFilePath) ? defaultThresholdsFilePath : undefined);
  const thresholds = thresholdsFilePath
    ? loadRealGateThresholds(thresholdsFilePath)
    : DEFAULT_REAL_GATE_THRESHOLDS;

  const datasetCases = readRealDatasetFile(casesFilePath);
  const evaluation = evaluateRealDataset(
    buildFinanceCliContext(workspacePath),
    datasetCases,
  );
  const gateResult = runRealBenchmarkGate(evaluation, thresholds);
  const reportPath = join(financePaths.financeDirectoryPath, 'eval-real-report.json');
  assertPathWithinBaseForCreation(reportPath, workspacePath, 'eval report');
  mkdirSync(financePaths.financeDirectoryPath, { recursive: true });
  const report: RealEvalReport = {
    dataset: 'real-anonymized',
    generated_at: (options.readCurrentTime?.() ?? new Date()).toISOString(),
    workspace_path: workspacePath,
    cases_path: casesFilePath,
    passed: gateResult.passed,
    metrics: gateResult.metrics,
    failures: gateResult.failures,
  };
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  return { report, report_path: reportPath };
}

if (import.meta.main) {
  const workspacePath = readCliArgument(process.argv, '--workspace');
  const casesFilePath = readCliArgument(process.argv, '--cases');
  const thresholdsFilePath = readCliArgument(process.argv, '--thresholds');

  if (!workspacePath) {
    console.error(
      'Usage: bun run eval-real.ts --workspace <path> [--cases <file>] [--thresholds <file>]',
    );
    process.exitCode = 2;
  } else {
    try {
      const cliResult = runEvalRealCli({
        workspacePath,
        casesFilePath,
        thresholdsFilePath,
      });
      console.log(`Finance real evaluation report: ${cliResult.report_path}`);
      console.log(
        `dataset=${cliResult.report.dataset} cases=${cliResult.report.metrics.evaluated_cases} passed=${cliResult.report.passed} failures=${cliResult.report.failures.length}`,
      );
      if (!cliResult.report.passed) {
        process.exitCode = 1;
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    }
  }
}
