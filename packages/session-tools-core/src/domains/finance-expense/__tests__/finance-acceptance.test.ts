import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

function prepareFinanceWorkspace(): void {
  const financeDirectoryPath = join(workspacePath, 'data', 'finance');
  const mappingsDirectoryPath = join(financeDirectoryPath, 'mappings');
  const normalizedDirectoryPath = join(financeDirectoryPath, 'normalized');
  mkdirSync(mappingsDirectoryPath, { recursive: true });
  mkdirSync(normalizedDirectoryPath, { recursive: true });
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

function writeLoadTestReport(): void {
  writeFileSync(
    join(workspacePath, 'data', 'finance', 'load-test-report.json'),
    JSON.stringify({ passed: true, sizes: [1000, 10000] }),
    'utf8',
  );
}

function writeSecuritySelfAssessment(): void {
  writeFileSync(
    join(workspacePath, 'data', 'finance', 'security-self-assessment.json'),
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
}

function writeUatReport(stepNames: string[]): void {
  writeFileSync(
    join(workspacePath, 'data', 'finance', 'uat-report.json'),
    JSON.stringify({
      executed_at: '2026-11-30T12:00:00+08:00',
      executed_by: 'project-owner',
      platform: 'Windows 11 x64',
      gui_uat_executed: true,
      steps: stepNames.map(name => ({ name, status: 'pass' })),
    }),
    'utf8',
  );
}

function writeReleaseChecklist(): void {
  writeFileSync(
    join(workspacePath, 'data', 'finance', 'release-checklist.json'),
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

function writePersonalEvidence(stepNames: string[]): void {
  writeLoadTestReport();
  writeSecuritySelfAssessment();
  writeUatReport(stepNames);
  writeReleaseChecklist();
}

const requiredUatStepNames = [
  'install',
  'import_csv',
  'run_review',
  'record_decision',
  'backup_restore',
];

beforeEach(() => {
  workspacePath = mkdtempSync(join(tmpdir(), 'finance-acceptance-'));
});

afterEach(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

describe('finance acceptance gate', () => {
  it('reports blockers when personal evidence is missing', () => {
    const report = runFinanceAcceptanceCli({
      workspacePath,
      readCurrentTime: () => new Date('2026-11-30T08:00:00Z'),
    });

    expect(report.scope).toBe('personal');
    expect(report.passed).toBe(false);
    expect(report.blockers.join('\n')).toContain('security_self_assessment');
    expect(report.blockers.join('\n')).toContain('uat_report');
    expect(report.blockers.join('\n')).toContain('release_checklist');
    expect(
      existsSync(join(workspacePath, 'data', 'finance', 'pilot-acceptance-report.json')),
    ).toBe(true);
  });

  it('reports a blocker when the UAT report misses a required step', () => {
    prepareFinanceWorkspace();
    writePersonalEvidence(requiredUatStepNames.filter(name => name !== 'record_decision'));

    const report = runFinanceAcceptanceCli({
      workspacePath,
      readCurrentTime: () => new Date(),
    });

    expect(report.passed).toBe(false);
    expect(report.blockers.join('\n')).toContain('uat_report');
    expect(report.blockers.join('\n')).toContain('record_decision');
  });

  it('passes when health, backup, load, self-assessment, UAT and checklist exist', () => {
    prepareFinanceWorkspace();
    writePersonalEvidence(requiredUatStepNames);

    const report = runFinanceAcceptanceCli({
      workspacePath,
      readCurrentTime: () => new Date(),
    });

    expect(report.scope).toBe('personal');
    expect(report.passed).toBe(true);
    expect(report.blockers).toEqual([]);
    expect(report.checks.map(check => check.name)).toEqual([
      'workspace_health',
      'backup_restore',
      'performance',
      'security_self_assessment',
      'uat_report',
      'release_checklist',
    ]);
  });
});
