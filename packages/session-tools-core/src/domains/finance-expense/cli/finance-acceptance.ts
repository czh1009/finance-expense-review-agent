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
import { exportFinanceBackup, importFinanceBackup } from './finance-backup.ts';
import {
  assertExistingDirectory,
  assertPathWithinBaseForCreation,
  resolveFinanceWorkspacePaths,
} from '../security/paths.ts';

export const FINANCE_SECURITY_SELF_ASSESSMENT_FILE_NAME = 'security-self-assessment.json';
export const FINANCE_UAT_REPORT_FILE_NAME = 'uat-report.json';
export const FINANCE_RELEASE_CHECKLIST_FILE_NAME = 'release-checklist.json';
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
  scope: 'personal';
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
  checks.push(checkBackupRestore(workspacePath));
  checks.push(checkPerformanceReport(financePaths.financeDirectoryPath));
  checks.push(checkSecuritySelfAssessment(financePaths.financeDirectoryPath));
  checks.push(checkUatReport(financePaths.financeDirectoryPath));
  checks.push(checkReleaseChecklist(financePaths.financeDirectoryPath));

  const blockers = checks
    .filter(check => check.status === 'fail')
    .map(check => `${check.name}: ${check.message}`);
  const report: FinanceAcceptanceReport = {
    generated_at: currentTime.toISOString(),
    workspace_path: workspacePath,
    scope: 'personal',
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

function checkSecuritySelfAssessment(
  financeDirectoryPath: string,
): FinanceAcceptanceCheck {
  const assessmentValue = readJsonFile(
    join(financeDirectoryPath, FINANCE_SECURITY_SELF_ASSESSMENT_FILE_NAME),
  );
  if (!isRecord(assessmentValue)) {
    return {
      name: 'security_self_assessment',
      status: 'fail',
      message: 'security self-assessment evidence is missing',
    };
  }
  const tools = Array.isArray(assessmentValue.tools)
    ? assessmentValue.tools.filter(isRecord)
    : [];
  const toolNames = new Set(
    tools
      .map(tool => tool.name)
      .filter((name): name is string => typeof name === 'string'),
  );
  const hasDependencyAudit = toolNames.has('dependency_audit');
  const hasSecurityTests = toolNames.has('security_tests');
  const passed =
    assessmentValue.critical_count === 0 &&
    assessmentValue.path_escape_passed === true &&
    assessmentValue.prompt_injection_passed === true &&
    assessmentValue.secret_leak_passed === true &&
    assessmentValue.privilege_passed === true &&
    hasDependencyAudit &&
    hasSecurityTests &&
    typeof assessmentValue.reviewer === 'string' &&
    assessmentValue.reviewer.length > 0;
  return {
    name: 'security_self_assessment',
    status: passed ? 'pass' : 'fail',
    message: passed
      ? 'self-assessment recorded with dependency audit and security tests'
      : 'self-assessment is incomplete or has critical findings',
  };
}

const REQUIRED_UAT_STEP_NAMES = [
  'install',
  'import_csv',
  'run_review',
  'record_decision',
  'backup_restore',
] as const;

function checkUatReport(financeDirectoryPath: string): FinanceAcceptanceCheck {
  const uatValue = readJsonFile(
    join(financeDirectoryPath, FINANCE_UAT_REPORT_FILE_NAME),
  );
  if (!isRecord(uatValue)) {
    return {
      name: 'uat_report',
      status: 'fail',
      message: 'UAT report evidence is missing',
    };
  }
  const steps = Array.isArray(uatValue.steps)
    ? uatValue.steps.filter(isRecord)
    : [];
  const passedStepNames = new Set(
    steps
      .filter(step => step.status === 'pass')
      .map(step => step.name)
      .filter((name): name is string => typeof name === 'string'),
  );
  const missingStepNames = REQUIRED_UAT_STEP_NAMES.filter(
    stepName => !passedStepNames.has(stepName),
  );
  const passed =
    missingStepNames.length === 0 &&
    uatValue.gui_uat_executed === true &&
    typeof uatValue.executed_by === 'string' &&
    uatValue.executed_by.length > 0 &&
    typeof uatValue.platform === 'string' &&
    uatValue.platform.length > 0;
  return {
    name: 'uat_report',
    status: passed ? 'pass' : 'fail',
    message: passed
      ? 'UAT completed on a real machine with GUI verification'
      : missingStepNames.length > 0
        ? `UAT is missing passed steps: ${missingStepNames.join(', ')}`
        : 'UAT report is incomplete or GUI verification is missing',
  };
}

const REQUIRED_RELEASE_CHECKS = [
  'claims_reviewed',
  'rollback_drill',
  'no_production_claim',
  'version_tagged',
] as const;

function checkReleaseChecklist(
  financeDirectoryPath: string,
): FinanceAcceptanceCheck {
  const checklistValue = readJsonFile(
    join(financeDirectoryPath, FINANCE_RELEASE_CHECKLIST_FILE_NAME),
  );
  if (!isRecord(checklistValue)) {
    return {
      name: 'release_checklist',
      status: 'fail',
      message: 'release checklist evidence is missing',
    };
  }
  const checklist = isRecord(checklistValue.checks)
    ? checklistValue.checks
    : null;
  const passed =
    checklist !== null &&
    REQUIRED_RELEASE_CHECKS.every(checkName => checklist[checkName] === true) &&
    typeof checklistValue.signed_by === 'string' &&
    checklistValue.signed_by.length > 0 &&
    typeof checklistValue.signed_at === 'string' &&
    checklistValue.signed_at.length > 0;
  return {
    name: 'release_checklist',
    status: passed ? 'pass' : 'fail',
    message: passed
      ? 'solo release checklist is complete and signed'
      : 'release checklist is incomplete or unsigned',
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
