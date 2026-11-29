import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readCliArgument } from './check-claim.ts';
import { runFinanceHealthCli } from './finance-health.ts';
import { runEvalRealCli } from './eval-real.ts';
import { exportFinanceBackup, importFinanceBackup } from './finance-backup.ts';
import {
  assertExistingDirectory,
  assertPathWithinBaseForCreation,
  resolveFinanceWorkspacePaths,
} from '../security/paths.ts';

export const FINANCE_SECURITY_REVIEW_FILE_NAME = 'security-review.json';
export const FINANCE_PILOT_REPORT_FILE_NAME = 'pilot-report.json';
export const FINANCE_GO_NO_GO_FILE_NAME = 'go-no-go.json';
export const FINANCE_LOAD_TEST_REPORT_FILE_NAME = 'load-test-report.json';
export const FINANCE_ACCEPTANCE_REPORT_FILE_NAME = 'pilot-acceptance-report.json';

export type FinanceAcceptanceStatus = 'pass' | 'fail';

export interface FinanceAcceptanceCheck {
  name: string;
  status: FinanceAcceptanceStatus;
  message: string;
}

export interface FinanceAcceptanceReport {
  generated_at: string;
  workspace_path: string;
  passed: boolean;
  checks: FinanceAcceptanceCheck[];
  blockers: string[];
}

export interface FinanceAcceptanceCliOptions {
  workspacePath: string;
  readCurrentTime?: () => Date;
}

export function runFinanceAcceptanceCli(
  options: FinanceAcceptanceCliOptions,
): FinanceAcceptanceReport {
  const workspacePath = resolve(options.workspacePath);
  assertExistingDirectory(workspacePath, 'workspace');
  const financePaths = resolveFinanceWorkspacePaths(workspacePath);
  const currentTime = options.readCurrentTime?.() ?? new Date();
  const checks: FinanceAcceptanceCheck[] = [];

  checks.push(checkWorkspaceHealth(workspacePath, currentTime));
  checks.push(checkRealEvaluation(workspacePath, currentTime));
  checks.push(checkBackupRestore(workspacePath));
  checks.push(checkPerformanceReport(financePaths.financeDirectoryPath));
  checks.push(checkSecurityReview(financePaths.financeDirectoryPath));
  checks.push(checkPilotReport(financePaths.financeDirectoryPath));
  checks.push(checkGoNoGo(financePaths.financeDirectoryPath));

  const blockers = checks
    .filter(check => check.status === 'fail')
    .map(check => `${check.name}: ${check.message}`);
  const report: FinanceAcceptanceReport = {
    generated_at: currentTime.toISOString(),
    workspace_path: workspacePath,
    passed: blockers.length === 0,
    checks,
    blockers,
  };
  const reportPath = join(
    financePaths.financeDirectoryPath,
    FINANCE_ACCEPTANCE_REPORT_FILE_NAME,
  );
  assertPathWithinBaseForCreation(reportPath, workspacePath, 'acceptance report');
  mkdirSync(financePaths.financeDirectoryPath, { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  return report;
}

function checkWorkspaceHealth(
  workspacePath: string,
  currentTime: Date,
): FinanceAcceptanceCheck {
  try {
    const healthReport = runFinanceHealthCli({
      workspacePath,
      readCurrentTime: () => currentTime,
    });
    return {
      name: 'workspace_health',
      status: healthReport.healthy ? 'pass' : 'fail',
      message: healthReport.healthy
        ? 'workspace health checks passed'
        : `unhealthy checks: ${healthReport.missing_items.join(', ') || 'see health report'}`,
    };
  } catch (error) {
    return {
      name: 'workspace_health',
      status: 'fail',
      message: error instanceof Error ? error.message : 'workspace health check failed',
    };
  }
}

function checkRealEvaluation(
  workspacePath: string,
  currentTime: Date,
): FinanceAcceptanceCheck {
  const financePaths = resolveFinanceWorkspacePaths(workspacePath);
  const casesFilePath = join(financePaths.financeDirectoryPath, 'eval', 'cases.csv');
  if (!existsSync(casesFilePath)) {
    return {
      name: 'real_eval',
      status: 'fail',
      message: 'real labeled dataset is missing',
    };
  }
  try {
    const cliResult = runEvalRealCli({
      workspacePath,
      readCurrentTime: () => currentTime,
    });
    return {
      name: 'real_eval',
      status: cliResult.report.passed ? 'pass' : 'fail',
      message: cliResult.report.passed
        ? `real evaluation passed (${cliResult.report.metrics.evaluated_cases} cases)`
        : `real evaluation has ${cliResult.report.failures.length} failure(s)`,
    };
  } catch (error) {
    return {
      name: 'real_eval',
      status: 'fail',
      message: error instanceof Error ? error.message : 'real evaluation failed',
    };
  }
}

function checkBackupRestore(workspacePath: string): FinanceAcceptanceCheck {
  const backupParentDirectoryPath = mkdtempSync(join(tmpdir(), 'finance-acceptance-backup-'));
  const restoreWorkspacePath = mkdtempSync(join(tmpdir(), 'finance-acceptance-restore-'));
  const backupDirectoryPath = join(backupParentDirectoryPath, 'snapshot');
  try {
    const exportResult = exportFinanceBackup(workspacePath, backupDirectoryPath);
    const importResult = importFinanceBackup(restoreWorkspacePath, backupDirectoryPath);
    return {
      name: 'backup_restore',
      status: importResult.file_count === exportResult.manifest.file_count ? 'pass' : 'fail',
      message:
        importResult.file_count === exportResult.manifest.file_count
          ? `backup restored ${importResult.file_count} file(s)`
          : 'backup file count changed after restore',
    };
  } catch (error) {
    return {
      name: 'backup_restore',
      status: 'fail',
      message: error instanceof Error ? error.message : 'backup restore failed',
    };
  } finally {
    rmSync(backupParentDirectoryPath, { recursive: true, force: true });
    rmSync(restoreWorkspacePath, { recursive: true, force: true });
  }
}

function checkPerformanceReport(financeDirectoryPath: string): FinanceAcceptanceCheck {
  const reportValue = readJsonFile(
    join(financeDirectoryPath, FINANCE_LOAD_TEST_REPORT_FILE_NAME),
  );
  if (!isRecord(reportValue)) {
    return {
      name: 'performance',
      status: 'fail',
      message: 'load test report is missing',
    };
  }
  const sizes = Array.isArray(reportValue.sizes)
    ? reportValue.sizes.filter(size => typeof size === 'number')
    : [];
  const hasRequiredSizes = sizes.includes(1000) && sizes.includes(10000);
  return {
    name: 'performance',
    status: reportValue.passed === true && hasRequiredSizes ? 'pass' : 'fail',
    message:
      reportValue.passed === true && hasRequiredSizes
        ? '1k and 10k load tests passed'
        : 'load test report is incomplete or failed',
  };
}

function checkSecurityReview(financeDirectoryPath: string): FinanceAcceptanceCheck {
  const reviewValue = readJsonFile(
    join(financeDirectoryPath, FINANCE_SECURITY_REVIEW_FILE_NAME),
  );
  if (!isRecord(reviewValue)) {
    return {
      name: 'security_review',
      status: 'fail',
      message: 'security review evidence is missing',
    };
  }
  const passed =
    reviewValue.high_severity_count === 0 &&
    reviewValue.path_escape_passed === true &&
    reviewValue.prompt_injection_passed === true &&
    reviewValue.secret_leak_passed === true &&
    reviewValue.privilege_passed === true &&
    typeof reviewValue.reviewer === 'string' &&
    reviewValue.reviewer.length > 0;
  return {
    name: 'security_review',
    status: passed ? 'pass' : 'fail',
    message: passed
      ? 'security review has zero high severity findings'
      : 'security review evidence is incomplete or has high severity findings',
  };
}

function checkPilotReport(financeDirectoryPath: string): FinanceAcceptanceCheck {
  const pilotValue = readJsonFile(
    join(financeDirectoryPath, FINANCE_PILOT_REPORT_FILE_NAME),
  );
  if (!isRecord(pilotValue)) {
    return {
      name: 'pilot_report',
      status: 'fail',
      message: 'pilot report evidence is missing',
    };
  }
  const passed =
    typeof pilotValue.participant_count === 'number' &&
    pilotValue.participant_count >= 10 &&
    typeof pilotValue.false_positive_rate === 'number' &&
    typeof pilotValue.miss_rate === 'number' &&
    typeof pilotValue.manual_minutes === 'number' &&
    typeof pilotValue.signed_by === 'string' &&
    pilotValue.signed_by.length > 0;
  return {
    name: 'pilot_report',
    status: passed ? 'pass' : 'fail',
    message: passed
      ? 'pilot report has at least 10 participants and signed metrics'
      : 'pilot report evidence is incomplete',
  };
}

function checkGoNoGo(financeDirectoryPath: string): FinanceAcceptanceCheck {
  const goNoGoValue = readJsonFile(
    join(financeDirectoryPath, FINANCE_GO_NO_GO_FILE_NAME),
  );
  if (!isRecord(goNoGoValue)) {
    return {
      name: 'go_no_go',
      status: 'fail',
      message: 'go/no-go evidence is missing',
    };
  }
  const approvals = isRecord(goNoGoValue.approvals) ? goNoGoValue.approvals : null;
  const passed =
    goNoGoValue.decision === 'go' &&
    approvals !== null &&
    approvals.business === true &&
    approvals.finance === true &&
    approvals.security === true &&
    approvals.operations === true &&
    typeof goNoGoValue.signed_at === 'string' &&
    goNoGoValue.signed_at.length > 0;
  return {
    name: 'go_no_go',
    status: passed ? 'pass' : 'fail',
    message: passed
      ? 'business, finance, security and operations approved go'
      : 'go/no-go evidence is missing or not approved',
  };
}

function readJsonFile(filePath: string): unknown {
  if (!existsSync(filePath)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

if (import.meta.main) {
  const workspacePath = readCliArgument(process.argv, '--workspace');

  if (!workspacePath) {
    console.error('Usage: bun run finance-acceptance.ts --workspace <path>');
    process.exitCode = 2;
  } else {
    try {
      const report = runFinanceAcceptanceCli({ workspacePath });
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
