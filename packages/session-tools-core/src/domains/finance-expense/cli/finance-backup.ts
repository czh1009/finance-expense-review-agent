import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { readCliArgument } from './check-claim.ts';
import {
  assertExistingDirectory,
  assertPathWithinBaseForCreation,
  resolveFinanceWorkspacePaths,
} from '../security/paths.ts';
import { isPathWithinDirectory } from '../../../runtime/path-security.ts';

export interface FinanceBackupManifest {
  format_version: 1;
  created_at: string;
  source_directory: 'data/finance';
  file_count: number;
}

export interface FinanceBackupExportResult {
  backup_directory_path: string;
  manifest_path: string;
  manifest: FinanceBackupManifest;
}

export interface FinanceBackupImportResult {
  workspace_path: string;
  finance_directory_path: string;
  file_count: number;
}

export function exportFinanceBackup(
  workspacePath: string,
  outputDirectoryPath: string,
  readCurrentTime: () => Date = () => new Date(),
): FinanceBackupExportResult {
  const resolvedWorkspacePath = resolve(workspacePath);
  assertExistingDirectory(resolvedWorkspacePath, 'workspace');
  const financePaths = resolveFinanceWorkspacePaths(resolvedWorkspacePath);
  assertExistingDirectory(financePaths.financeDirectoryPath, 'finance data directory');
  assertNoSymbolicLinks(financePaths.financeDirectoryPath);

  const resolvedOutputPath = resolve(outputDirectoryPath);
  if (isPathWithinDirectory(resolvedOutputPath, resolvedWorkspacePath)) {
    throw new Error('INVALID_ARGUMENT: backup output must be outside the workspace');
  }
  if (
    existsSync(resolvedOutputPath) &&
    readdirSync(resolvedOutputPath).length > 0
  ) {
    throw new Error('INVALID_ARGUMENT: backup output must be empty');
  }
  mkdirSync(resolvedOutputPath, { recursive: true });
  cpSync(financePaths.financeDirectoryPath, join(resolvedOutputPath, 'finance'), {
    recursive: true,
  });
  const fileCount = countFiles(join(resolvedOutputPath, 'finance'));
  const manifest: FinanceBackupManifest = {
    format_version: 1,
    created_at: readCurrentTime().toISOString(),
    source_directory: 'data/finance',
    file_count: fileCount,
  };
  const manifestPath = join(resolvedOutputPath, 'manifest.json');
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  return {
    backup_directory_path: resolvedOutputPath,
    manifest_path: manifestPath,
    manifest,
  };
}

export function importFinanceBackup(
  workspacePath: string,
  inputDirectoryPath: string,
  overwrite = false,
): FinanceBackupImportResult {
  const resolvedWorkspacePath = resolve(workspacePath);
  assertExistingDirectory(resolvedWorkspacePath, 'workspace');
  const resolvedInputPath = resolve(inputDirectoryPath);
  assertExistingDirectory(resolvedInputPath, 'backup directory');

  const manifestPath = join(resolvedInputPath, 'manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error('INVALID_ARGUMENT: backup manifest is missing');
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Partial<FinanceBackupManifest>;
  if (manifest.format_version !== 1 || manifest.source_directory !== 'data/finance') {
    throw new Error('INVALID_ARGUMENT: backup manifest is invalid');
  }

  const backupFinanceDirectoryPath = join(resolvedInputPath, 'finance');
  assertExistingDirectory(backupFinanceDirectoryPath, 'backup finance directory');
  assertNoSymbolicLinks(backupFinanceDirectoryPath);

  const financePaths = resolveFinanceWorkspacePaths(resolvedWorkspacePath);
  assertPathWithinBaseForCreation(
    financePaths.financeDirectoryPath,
    resolvedWorkspacePath,
    'finance data directory',
  );
  if (
    existsSync(financePaths.financeDirectoryPath) &&
    readdirSync(financePaths.financeDirectoryPath).length > 0 &&
    !overwrite
  ) {
    throw new Error('INVALID_ARGUMENT: finance data exists; pass --overwrite to replace it');
  }
  if (overwrite) {
    rmSync(financePaths.financeDirectoryPath, { recursive: true, force: true });
  }
  cpSync(backupFinanceDirectoryPath, financePaths.financeDirectoryPath, {
    recursive: true,
  });

  return {
    workspace_path: resolvedWorkspacePath,
    finance_directory_path: financePaths.financeDirectoryPath,
    file_count: countFiles(financePaths.financeDirectoryPath),
  };
}

function countFiles(directoryPath: string): number {
  let fileCount = 0;
  for (const entry of readdirSync(directoryPath, { withFileTypes: true })) {
    const entryPath = join(directoryPath, entry.name);
    if (entry.isDirectory()) {
      fileCount += countFiles(entryPath);
    } else if (entry.isFile()) {
      fileCount += 1;
    }
  }
  return fileCount;
}

function assertNoSymbolicLinks(directoryPath: string): void {
  for (const entry of readdirSync(directoryPath, { withFileTypes: true })) {
    const entryPath = join(directoryPath, entry.name);
    if (lstatSync(entryPath).isSymbolicLink()) {
      throw new Error('INVALID_ARGUMENT: backup contains a symbolic link');
    }
    if (entry.isDirectory()) {
      assertNoSymbolicLinks(entryPath);
    }
  }
}

if (import.meta.main) {
  const action = process.argv[2];
  const workspacePath = readCliArgument(process.argv, '--workspace');
  const pathArgument = readCliArgument(process.argv, '--path');
  const overwrite = process.argv.includes('--overwrite');

  if (!workspacePath || !pathArgument || (action !== 'export' && action !== 'import')) {
    console.error(
      'Usage: bun run finance-backup.ts <export|import> --workspace <path> --path <directory> [--overwrite]',
    );
    process.exitCode = 2;
  } else {
    try {
      if (action === 'export') {
        const exportResult = exportFinanceBackup(workspacePath, pathArgument);
        console.log(JSON.stringify(exportResult, null, 2));
      } else {
        const importResult = importFinanceBackup(workspacePath, pathArgument, overwrite);
        console.log(JSON.stringify(importResult, null, 2));
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  }
}
