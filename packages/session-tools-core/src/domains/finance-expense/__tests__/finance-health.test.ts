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
import { runFinanceHealthCli } from '../cli/finance-health.ts';

const fixedCurrentTime = new Date('2026-11-29T08:00:00Z');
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

beforeEach(() => {
  workspacePath = mkdtempSync(join(tmpdir(), 'finance-health-'));
});

afterEach(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

describe('finance health check', () => {
  it('reports missing finance data on an empty workspace', () => {
    const healthReport = runFinanceHealthCli({
      workspacePath,
      readCurrentTime: () => fixedCurrentTime,
    });

    expect(healthReport.healthy).toBe(false);
    expect(healthReport.missing_items).toContain('data/finance');
    expect(
      healthReport.checks.find(check => check.name === 'finance_data_directory')?.status,
    ).toBe('fail');
    expect(
      healthReport.checks.find(check => check.name === 'mapping')?.status,
    ).toBe('fail');
  });

  it('passes a prepared workspace with recent trace, audit and mapping', async () => {
    prepareFinanceWorkspace();
    await handleExpenseCheckClaim(buildContext(), { claimId: 'CLM-0001' });

    const healthReport = runFinanceHealthCli({
      workspacePath,
      readCurrentTime: () => new Date(),
    });

    expect(healthReport.healthy).toBe(true);
    expect(healthReport.missing_items).toEqual([]);
    expect(
      healthReport.checks.find(check => check.name === 'mapping')?.status,
    ).toBe('pass');
    expect(
      healthReport.checks.find(check => check.name === 'normalized_documents')?.status,
    ).toBe('pass');
    expect(
      healthReport.checks.find(check => check.name === 'review_traces')?.status,
    ).toBe('pass');
    expect(
      healthReport.checks.find(check => check.name === 'audit_log')?.status,
    ).toBe('pass');
    expect(
      healthReport.checks.find(check => check.name === 'validation_report')?.status,
    ).toBe('pass');
  });
});
