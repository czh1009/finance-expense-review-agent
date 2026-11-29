import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readCliArgument } from './check-claim.ts';
import { buildFinanceCliContext } from './context.ts';
import { resolveSourceMappingPath } from './import-expense-data.ts';
import { parseSourceMapping } from '../connectors/csv-connector.ts';
import { loadPolicyDocuments } from '../knowledge/policy-library.ts';
import { ReviewTraceSchema } from '../review/trace.ts';
import { findLatestFinanceAuditEvent } from '../audit/audit-log.ts';
import {
  assertExistingDirectory,
  resolveFinanceWorkspacePaths,
} from '../security/paths.ts';

export type FinanceHealthStatus = 'pass' | 'warn' | 'fail';

export interface FinanceHealthCheck {
  name: string;
  status: FinanceHealthStatus;
  message: string;
}

export interface FinanceHealthReport {
  generated_at: string;
  workspace_path: string;
  healthy: boolean;
  checks: FinanceHealthCheck[];
  missing_items: string[];
}

export interface FinanceHealthCliOptions {
  workspacePath: string;
  staleHours?: number;
  readCurrentTime?: () => Date;
}

const DEFAULT_STALE_HOURS = 24;
const NORMALIZED_FILE_NAMES = [
  'claims.json',
  'invoices.json',
  'contracts.json',
  'purchase_orders.json',
  'travels.json',
  'policies.json',
] as const;

export function runFinanceHealthCli(
  options: FinanceHealthCliOptions,
): FinanceHealthReport {
  const workspacePath = resolve(options.workspacePath);
  assertExistingDirectory(workspacePath, 'workspace');
  const currentTime = options.readCurrentTime?.() ?? new Date();
  const staleMilliseconds =
    (options.staleHours ?? DEFAULT_STALE_HOURS) * 60 * 60 * 1000;
  const financePaths = resolveFinanceWorkspacePaths(workspacePath);
  const checks: FinanceHealthCheck[] = [];
  const missingItems: string[] = [];

  const financeDirectoryExists = existsSync(financePaths.financeDirectoryPath);
  checks.push({
    name: 'finance_data_directory',
    status: financeDirectoryExists ? 'pass' : 'fail',
    message: financeDirectoryExists
      ? 'finance data directory exists'
      : 'finance data directory is missing',
  });
  if (!financeDirectoryExists) {
    missingItems.push('data/finance');
  }

  checks.push(checkMappings(workspacePath, missingItems));
  checks.push(checkNormalizedDocuments(financePaths.normalizedDirectoryPath, missingItems));
  checks.push(checkReviews(workspacePath, currentTime, staleMilliseconds));
  checks.push(checkAudit(workspacePath, currentTime, staleMilliseconds));
  checks.push(checkPolicyVersions(currentTime));
  checks.push(checkValidationReport(financePaths.validationReportPath));
  checks.push(checkDirectoryPermissions(financePaths.financeDirectoryPath));

  return {
    generated_at: currentTime.toISOString(),
    workspace_path: workspacePath,
    healthy: checks.every(check => check.status !== 'fail'),
    checks,
    missing_items: missingItems,
  };
}

function checkMappings(
  workspacePath: string,
  missingItems: string[],
): FinanceHealthCheck {
  const mappingFilePath = resolveSourceMappingPath(workspacePath);
  if (!existsSync(mappingFilePath)) {
    missingItems.push('data/finance/mappings/source-mapping.json');
    return {
      name: 'mapping',
      status: 'fail',
      message: 'source mapping file is missing',
    };
  }
  try {
    parseSourceMapping(JSON.parse(readFileSync(mappingFilePath, 'utf8')));
    return { name: 'mapping', status: 'pass', message: 'source mapping is valid' };
  } catch {
    return {
      name: 'mapping',
      status: 'fail',
      message: 'source mapping is invalid',
    };
  }
}

function checkNormalizedDocuments(
  normalizedDirectoryPath: string,
  missingItems: string[],
): FinanceHealthCheck {
  if (!existsSync(normalizedDirectoryPath)) {
    missingItems.push('data/finance/normalized');
    return {
      name: 'normalized_documents',
      status: 'warn',
      message: 'normalized document directory is missing',
    };
  }
  const missingFileNames = NORMALIZED_FILE_NAMES.filter(
    fileName => !existsSync(join(normalizedDirectoryPath, fileName)),
  );
  for (const missingFileName of missingFileNames) {
    missingItems.push(`data/finance/normalized/${missingFileName}`);
  }
  return {
    name: 'normalized_documents',
    status: missingFileNames.length === 0 ? 'pass' : 'warn',
    message:
      missingFileNames.length === 0
        ? 'all normalized document files exist'
        : `missing normalized files: ${missingFileNames.join(', ')}`,
  };
}

function checkReviews(
  workspacePath: string,
  currentTime: Date,
  staleMilliseconds: number,
): FinanceHealthCheck {
  const reviewDirectoryPath = join(workspacePath, 'data', 'finance', 'reviews');
  if (!existsSync(reviewDirectoryPath)) {
    return {
      name: 'review_traces',
      status: 'warn',
      message: 'review trace directory is missing',
    };
  }
  let latestStartedAt: string | null = null;
  for (const fileName of readdirSync(reviewDirectoryPath).filter(fileName =>
    fileName.endsWith('.json'),
  )) {
    try {
      const parsedTrace = ReviewTraceSchema.safeParse(
        JSON.parse(readFileSync(join(reviewDirectoryPath, fileName), 'utf8')),
      );
      if (
        parsedTrace.success &&
        (latestStartedAt === null ||
          Date.parse(parsedTrace.data.started_at) > Date.parse(latestStartedAt))
      ) {
        latestStartedAt = parsedTrace.data.started_at;
      }
    } catch {
      continue;
    }
  }
  if (!latestStartedAt) {
    return {
      name: 'review_traces',
      status: 'warn',
      message: 'no readable review trace exists',
    };
  }
  const isStale = currentTime.getTime() - Date.parse(latestStartedAt) > staleMilliseconds;
  return {
    name: 'review_traces',
    status: isStale ? 'warn' : 'pass',
    message: isStale
      ? 'latest review trace is older than the stale threshold'
      : 'latest review trace is recent',
  };
}

function checkAudit(
  workspacePath: string,
  currentTime: Date,
  staleMilliseconds: number,
): FinanceHealthCheck {
  const latestEvent = findLatestFinanceAuditEvent(
    buildFinanceCliContext(workspacePath),
  );
  if (!latestEvent) {
    return { name: 'audit_log', status: 'warn', message: 'audit log is empty' };
  }
  const isStale = currentTime.getTime() - Date.parse(latestEvent.at) > staleMilliseconds;
  return {
    name: 'audit_log',
    status: isStale ? 'warn' : 'pass',
    message: isStale ? 'latest audit event is stale' : 'audit log is recent',
  };
}

function checkPolicyVersions(currentTime: Date): FinanceHealthCheck {
  try {
    const policyDocuments = loadPolicyDocuments();
    if (policyDocuments.length === 0) {
      return { name: 'policy_versions', status: 'fail', message: 'no policy document found' };
    }
    const expiredClauseIds = policyDocuments
      .filter(
        policyDocument =>
          policyDocument.effective_to !== undefined &&
          Date.parse(policyDocument.effective_to) < currentTime.getTime(),
      )
      .map(policyDocument => policyDocument.clause_id);
    return {
      name: 'policy_versions',
      status: expiredClauseIds.length === 0 ? 'pass' : 'warn',
      message:
        expiredClauseIds.length === 0
          ? `${policyDocuments.length} policy document(s) loaded`
          : `expired policy clauses: ${expiredClauseIds.join(', ')}`,
    };
  } catch {
    return { name: 'policy_versions', status: 'fail', message: 'policy documents are unreadable' };
  }
}

function checkValidationReport(reportPath: string): FinanceHealthCheck {
  if (!existsSync(reportPath)) {
    return {
      name: 'validation_report',
      status: 'warn',
      message: 'validation report is missing',
    };
  }
  try {
    const report = JSON.parse(readFileSync(reportPath, 'utf8')) as { passed?: unknown };
    return {
      name: 'validation_report',
      status: report.passed === true ? 'pass' : 'warn',
      message:
        report.passed === true
          ? 'validation report passed'
          : 'validation report has unresolved issues',
    };
  } catch {
    return { name: 'validation_report', status: 'warn', message: 'validation report is unreadable' };
  }
}

function checkDirectoryPermissions(financeDirectoryPath: string): FinanceHealthCheck {
  if (process.platform === 'win32') {
    return {
      name: 'permissions',
      status: 'pass',
      message: 'Windows ACL check is not implemented',
    };
  }
  if (!existsSync(financeDirectoryPath)) {
    return { name: 'permissions', status: 'warn', message: 'finance data directory is missing' };
  }
  const mode = statSync(financeDirectoryPath).mode & 0o777;
  return {
    name: 'permissions',
    status: (mode & 0o077) === 0 ? 'pass' : 'warn',
    message:
      (mode & 0o077) === 0
        ? 'finance data directory is private'
        : 'finance data directory is readable by group or others',
  };
}

if (import.meta.main) {
  const workspacePath = readCliArgument(process.argv, '--workspace');
  const staleHoursValue = readCliArgument(process.argv, '--stale-hours');
  const staleHours = staleHoursValue ? Number.parseInt(staleHoursValue, 10) : undefined;

  if (!workspacePath || (staleHours !== undefined && (!Number.isInteger(staleHours) || staleHours < 1))) {
    console.error('Usage: bun run finance-health.ts --workspace <path> [--stale-hours <hours>]');
    process.exitCode = 2;
  } else {
    try {
      const report = runFinanceHealthCli({ workspacePath, staleHours });
      console.log(JSON.stringify(report, null, 2));
      if (!report.healthy) {
        process.exitCode = 1;
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    }
  }
}
