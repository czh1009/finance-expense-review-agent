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
export const FINANCE_SECURITY_SELF_ASSESSMENT_FILE_NAME = 'security-self-assessment.json';
export const FINANCE_UAT_REPORT_FILE_NAME = 'uat-report.json';
export const FINANCE_RELEASE_CHECKLIST_FILE_NAME = 'release-checklist.json';
export const FINANCE_LOAD_TEST_REPORT_FILE_NAME = 'load-test-report.json';
export const FINANCE_ACCEPTANCE_REPORT_FILE_NAME = 'pilot-acceptance-report.json';

export type FinanceAcceptanceProfile = 'solo' | 'production';

export const DEFAULT_FINANCE_ACCEPTANCE_PROFILE: FinanceAcceptanceProfile = 'solo';

export type FinanceAcceptanceStatus = 'pass' | 'fail';

export interface FinanceAcceptanceCheck {
  name: string;
  status: FinanceAcceptanceStatus;
  message: string;
}

export interface FinanceAcceptanceReport {
  generated_at: string;
  workspace_path: string;
  profile: FinanceAcceptanceProfile;
  production_ready: boolean;
  passed: boolean;
  checks: FinanceAcceptanceCheck[];
  blockers: string[];
  disclaimer?: string;
}

export interface FinanceAcceptanceCliOptions {
  workspacePath: string;
  profile?: FinanceAcceptanceProfile;
  readCurrentTime?: () => Date;
}

export function runFinanceAcceptanceCli(
  options: FinanceAcceptanceCliOptions,
): FinanceAcceptanceReport {
  const workspacePath = resolve(options.workspacePath);
  assertExistingDirectory(workspacePath, 'workspace');
  const financePaths = resolveFinanceWorkspacePaths(workspacePath);
  const currentTime = options.readCurrentTime?.() ?? new Date();
  const profile = options.profile ?? DEFAULT_FINANCE_ACCEPTANCE_PROFILE;
  const checks: FinanceAcceptanceCheck[] = [];

  checks.push(checkWorkspaceHealth(workspacePath, currentTime));
  checks.push(checkBackupRestore(workspacePath));
  checks.push(checkPerformanceReport(financePaths.financeDirectoryPath));
  if (profile === 'production') {
    checks.push(checkRealEvaluation(workspacePath, currentTime));
    checks.push(checkSecurityReview(financePaths.financeDirectoryPath));
    checks.push(checkPilotReport(financePaths.financeDirectoryPath));
    checks.push(checkGoNoGo(financePaths.financeDirectoryPath));
  } else {
    checks.push(checkSecuritySelfAssessment(financePaths.financeDirectoryPath));
    checks.push(checkUatReport(financePaths.financeDirectoryPath));
    checks.push(checkReleaseChecklist(financePaths.financeDirectoryPath));
  }

  const blockers = checks
    .filter(check => check.status === 'fail')
    .map(check => `${check.name}: ${check.message}`);
  const productionReady = profile === 'production' && blockers.length === 0;
  const report: FinanceAcceptanceReport = {
    generated_at: currentTime.toISOString(),
    workspace_path: workspacePath,
    profile,
    production_ready: productionReady,
    passed: blockers.length === 0,
    checks,
    blockers,
    ...(profile === 'solo'
      ? {
          disclaimer:
            'solo acceptance tier; this is not a production sign-off and must not be reported as production ready',
        }
      : {}),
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
  const profileArgument = readCliArgument(process.argv, '--profile');
  const profile = profileArgument ?? DEFAULT_FINANCE_ACCEPTANCE_PROFILE;

  if (
    !workspacePath ||
    (profile !== 'solo' && profile !== 'production')
  ) {
    console.error(
      'Usage: bun run finance-acceptance.ts --workspace <path> [--profile solo|production]',
    );
    process.exitCode = 2;
  } else {
    try {
      const report = runFinanceAcceptanceCli({ workspacePath, profile });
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
