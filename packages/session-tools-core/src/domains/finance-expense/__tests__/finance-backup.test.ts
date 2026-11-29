import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  existsSync,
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
import { findLatestReviewTraceForClaim } from '../review/store.ts';
import {
  exportFinanceBackup,
  importFinanceBackup,
} from '../cli/finance-backup.ts';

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

beforeEach(() => {
  workspacePath = mkdtempSync(join(tmpdir(), 'finance-backup-'));
});

afterEach(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

describe('finance backup', () => {
  it('exports and restores finance data with readable traces', async () => {
    await handleExpenseCheckClaim(buildContext(), { claimId: 'CLM-0001' });
    const backupDirectoryPath = join(
      mkdtempSync(join(tmpdir(), 'finance-backup-output-')),
      'snapshot',
    );

    const exportResult = exportFinanceBackup(workspacePath, backupDirectoryPath);

    expect(existsSync(exportResult.manifest_path)).toBe(true);
    expect(exportResult.manifest.format_version).toBe(1);
    expect(exportResult.manifest.file_count).toBeGreaterThan(0);

    rmSync(join(workspacePath, 'data', 'finance'), { recursive: true, force: true });
    const importResult = importFinanceBackup(workspacePath, backupDirectoryPath);

    expect(importResult.file_count).toBeGreaterThan(0);
    expect(findLatestReviewTraceForClaim(buildContext(), 'CLM-0001')).not.toBeNull();
    expect(
      existsSync(join(workspacePath, 'data', 'finance', 'audit', 'events.jsonl')),
    ).toBe(true);
  });

  it('requires overwrite when finance data already exists', async () => {
    await handleExpenseCheckClaim(buildContext(), { claimId: 'CLM-0001' });
    const backupDirectoryPath = join(
      mkdtempSync(join(tmpdir(), 'finance-backup-output-')),
      'snapshot',
    );
    exportFinanceBackup(workspacePath, backupDirectoryPath);

    expect(() => importFinanceBackup(workspacePath, backupDirectoryPath)).toThrow(
      'pass --overwrite',
    );
    expect(importFinanceBackup(workspacePath, backupDirectoryPath, true).file_count).toBeGreaterThan(0);
  });

  it('rejects a backup output inside the workspace', async () => {
    await handleExpenseCheckClaim(buildContext(), { claimId: 'CLM-0001' });

    expect(() =>
      exportFinanceBackup(workspacePath, join(workspacePath, 'backup')),
    ).toThrow('backup output must be outside the workspace');
  });
});
