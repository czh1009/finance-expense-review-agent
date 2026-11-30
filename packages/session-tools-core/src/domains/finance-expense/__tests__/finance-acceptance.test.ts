import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionToolContext } from '../../../context.ts';
import { handleExpenseCheckClaim } from '../../../handlers/finance/check-claim.ts';
import { runFinanceAcceptanceCli } from '../cli/finance-acceptance.ts';

const repositoryRootPath = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  '..',
  '..',
  '..',
);
const exampleMappingFilePath = join(
  repositoryRootPath,
  'examples',
  'finance-workspace',
  'data',
  'finance',
  'mappings',
  'source-mapping.example.json',
);
let workspacePath = '';

function buildContext(): SessionToolContext {
  return {
    workspacePath,
    fs: {
      exists: (filePath: string) => existsSync(filePath),
      readFile: (filePath: string) => readFileSync(filePath, 'utf8'),
      readFileBuffer: (filePath: string) => readFileSync(filePath),
      writeFile: (filePath: string, content: string) => writeFileSync(filePath, content),
      isDirectory: (filePath: string) => statSync(filePath).isDirectory(),
      readdir: (filePath: string) => readdirSync(filePath),
      stat: (filePath: string) => statSync(filePath),
    },
  } as unknown as SessionToolContext;
}

function prepareFinanceWorkspace(): void {
  const financeDirectoryPath = join(workspacePath, 'data', 'finance');
  const mappingsDirectoryPath = join(financeDirectoryPath, 'mappings');
  const normalizedDirectoryPath = join(financeDirectoryPath, 'normalized');
  const evalDirectoryPath = join(financeDirectoryPath, 'eval');
  mkdirSync(mappingsDirectoryPath, { recursive: true });
  mkdirSync(normalizedDirectoryPath, { recursive: true });
  mkdirSync(evalDirectoryPath, { recursive: true });
  copyFileSync(exampleMappingFilePath, join(mappingsDirectoryPath, 'source-mapping.json'));
  for (const fileName of [
    'claims.json',
    'invoices.json',
    'contracts.json',
    'purchase_orders.json',
    'travels.json',
    'policies.json',
  ]) {
    writeFileSync(join(normalizedDirectoryPath, fileName), '[]', 'utf8');
  }
  writeFileSync(
    join(financeDirectoryPath, 'validation-report.json'),
    JSON.stringify({ passed: true }),
    'utf8',
  );
}

function writeSoloEvidenceFiles(): void {
  const financeDirectoryPath = join(workspacePath, 'data', 'finance');
  writeFileSync(
    join(financeDirectoryPath, 'load-test-report.json'),
    JSON.stringify({ passed: true, sizes: [1000, 10000] }),
    'utf8',
  );
  writeFileSync(
    join(financeDirectoryPath, 'security-self-assessment.json'),
    JSON.stringify({
      reviewed_at: '2026-11-30T10:00:00+08:00',
      reviewer: 'project-owner',
      critical_count: 0,
      high_count: 2,
      path_escape_passed: true,
      prompt_injection_passed: true,
      secret_leak_passed: true,
      privilege_passed: true,
      tools: [
        { name: 'dependency_audit', status: 'pass' },
        { name: 'security_tests', status: 'pass' },
      ],
    }),
    'utf8',
  );
  writeFileSync(
    join(financeDirectoryPath, 'uat-report.json'),
    JSON.stringify({
      executed_at: '2026-11-30T12:00:00+08:00',
      executed_by: 'project-owner',
      platform: 'Windows 11 x64',
      gui_uat_executed: true,
      steps: [
        { name: 'install', status: 'pass' },
        { name: 'import_csv', status: 'pass' },
        { name: 'run_review', status: 'pass' },
        { name: 'record_decision', status: 'pass' },
        { name: 'backup_restore', status: 'pass' },
      ],
    }),
    'utf8',
  );
  writeFileSync(
    join(financeDirectoryPath, 'release-checklist.json'),
    JSON.stringify({
      signed_by: 'project-owner',
      signed_at: '2026-11-30T00:00:00+08:00',
      checks: {
        claims_reviewed: true,
        rollback_drill: true,
        no_production_claim: true,
        version_tagged: true,
      },
    }),
    'utf8',
  );
}

function writeEvidenceFiles(): void {
  const financeDirectoryPath = join(workspacePath, 'data', 'finance');
  writeFileSync(join(financeDirectoryPath, 'eval', 'cases.csv'), [
    'claim_id,anomaly_type,expected_conclusion,annotator,annotated_at',
    'CLM-0001,duplicate,fail,alice,2026-11-29',
  ].join('\n'), 'utf8');
  writeFileSync(
    join(financeDirectoryPath, 'load-test-report.json'),
    JSON.stringify({ passed: true, sizes: [1000, 10000] }),
    'utf8',
  );
  writeFileSync(
    join(financeDirectoryPath, 'security-review.json'),
    JSON.stringify({
      reviewed_at: '2026-11-29T10:00:00+08:00',
      reviewer: 'security-reviewer',
      high_severity_count: 0,
      path_escape_passed: true,
      prompt_injection_passed: true,
      secret_leak_passed: true,
      privilege_passed: true,
    }),
    'utf8',
  );
  writeFileSync(
    join(financeDirectoryPath, 'pilot-report.json'),
    JSON.stringify({
      participant_count: 12,
      false_positive_rate: 0.05,
      miss_rate: 0.02,
      manual_minutes: 4.5,
      signed_by: 'finance-pilot-owner',
    }),
    'utf8',
  );
  writeFileSync(
    join(financeDirectoryPath, 'go-no-go.json'),
    JSON.stringify({
      decision: 'go',
      signed_at: '2026-11-30T18:00:00+08:00',
      approvals: {
        business: true,
        finance: true,
        security: true,
        operations: true,
      },
    }),
    'utf8',
  );
}

function rewriteTraceConclusion(reviewId: string): void {
  const tracePath = join(
    workspacePath,
    'data',
    'finance',
    'reviews',
    `${reviewId}.json`,
  );
  const trace = JSON.parse(readFileSync(tracePath, 'utf8')) as {
    conclusion: Record<string, unknown>;
    checks: unknown[];
  };
  trace.conclusion = {
    ...trace.conclusion,
    overall: 'fail',
    anomaly_candidates: ['duplicate_claim'],
  };
  trace.checks = [];
  writeFileSync(tracePath, JSON.stringify(trace, null, 2), 'utf8');
}

beforeEach(() => {
  workspacePath = mkdtempSync(join(tmpdir(), 'finance-acceptance-'));
});

afterEach(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

describe('finance acceptance gate', () => {
  it('reports solo blockers when self-assessment, UAT and checklist are missing', () => {
    const report = runFinanceAcceptanceCli({
      workspacePath,
      readCurrentTime: () => new Date('2026-11-29T08:00:00Z'),
    });

    expect(report.profile).toBe('solo');
    expect(report.production_ready).toBe(false);
    expect(report.passed).toBe(false);
    expect(report.blockers.join('\n')).toContain('security_self_assessment');
    expect(report.blockers.join('\n')).toContain('uat_report');
    expect(report.blockers.join('\n')).toContain('release_checklist');
    expect(report.disclaimer).toBeDefined();
    expect(
      existsSync(join(workspacePath, 'data', 'finance', 'pilot-acceptance-report.json')),
    ).toBe(true);
  });

  it('passes the solo profile with real self-assessment, UAT and checklist evidence', () => {
    prepareFinanceWorkspace();
    writeSoloEvidenceFiles();

    const report = runFinanceAcceptanceCli({
      workspacePath,
      readCurrentTime: () => new Date(),
    });

    expect(report.profile).toBe('solo');
    expect(report.passed).toBe(true);
    expect(report.production_ready).toBe(false);
    expect(report.blockers).toEqual([]);
    expect(report.checks.map(check => check.name)).toContain('uat_report');
    expect(report.checks.map(check => check.name)).not.toContain('security_review');
  });

  it('rejects solo evidence under the production profile', () => {
    prepareFinanceWorkspace();
    writeSoloEvidenceFiles();

    const report = runFinanceAcceptanceCli({
      workspacePath,
      profile: 'production',
      readCurrentTime: () => new Date(),
    });

    expect(report.production_ready).toBe(false);
    expect(report.passed).toBe(false);
    expect(report.blockers.join('\n')).toContain('real_eval');
    expect(report.blockers.join('\n')).toContain('security_review');
    expect(report.blockers.join('\n')).toContain('pilot_report');
    expect(report.blockers.join('\n')).toContain('go_no_go');
  });

  it('passes the production profile when enterprise evidence exists', async () => {
    prepareFinanceWorkspace();
    const checkResult = await handleExpenseCheckClaim(buildContext(), {
      claimId: 'CLM-0001',
    });
    const reviewId = (checkResult.structuredContent as Record<string, unknown>)
      .review_id as string;
    rewriteTraceConclusion(reviewId);
    writeEvidenceFiles();

    const report = runFinanceAcceptanceCli({
      workspacePath,
      profile: 'production',
      readCurrentTime: () => new Date(),
    });

    expect(report.passed).toBe(true);
    expect(report.production_ready).toBe(true);
    expect(report.blockers).toEqual([]);
    expect(report.checks.map(check => check.status)).toEqual(
      report.checks.map(() => 'pass'),
    );
  });
});
