import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  isPathWithinDirectory,
  isPathWithinDirectoryForCreation,
} from '../../../runtime/path-security.ts';

export interface FinanceWorkspacePaths {
  workspacePath: string;
  financeDirectoryPath: string;
  mappingsDirectoryPath: string;
  rawDirectoryPath: string;
  normalizedDirectoryPath: string;
  reviewsDirectoryPath: string;
  auditDirectoryPath: string;
  validationReportPath: string;
}

export function isSafeRelativeFileName(fileName: string): boolean {
  return (
    fileName.length > 0 &&
    fileName !== '.' &&
    fileName !== '..' &&
    !fileName.includes('/') &&
    !fileName.includes('\\') &&
    !fileName.includes('\0')
  );
}

export function assertSafeRelativeFileName(fileName: string, label: string): void {
  if (!isSafeRelativeFileName(fileName)) {
    throw new Error(`INVALID_ARGUMENT: ${label} must be a relative file name`);
  }
}

export function assertExistingDirectory(directoryPath: string, label: string): void {
  if (!existsSync(directoryPath) || !statSync(directoryPath).isDirectory()) {
    throw new Error(`INVALID_ARGUMENT: ${label} must be an existing directory`);
  }
}

export function assertPathWithinBase(
  targetPath: string,
  baseDirectoryPath: string,
  label: string,
): void {
  if (!isPathWithinDirectory(targetPath, baseDirectoryPath)) {
    throw new Error(`INVALID_ARGUMENT: ${label} escapes the allowed directory`);
  }
}

export function assertPathWithinBaseForCreation(
  targetPath: string,
  baseDirectoryPath: string,
  label: string,
): void {
  if (!isPathWithinDirectoryForCreation(targetPath, baseDirectoryPath)) {
    throw new Error(`INVALID_ARGUMENT: ${label} escapes the allowed directory`);
  }
}

export function resolveFinanceWorkspacePaths(workspacePath: string): FinanceWorkspacePaths {
  const resolvedWorkspacePath = resolve(workspacePath);
  const financeDirectoryPath = join(resolvedWorkspacePath, 'data', 'finance');

  return {
    workspacePath: resolvedWorkspacePath,
    financeDirectoryPath,
    mappingsDirectoryPath: join(financeDirectoryPath, 'mappings'),
    rawDirectoryPath: join(financeDirectoryPath, 'raw'),
    normalizedDirectoryPath: join(financeDirectoryPath, 'normalized'),
    reviewsDirectoryPath: join(financeDirectoryPath, 'reviews'),
    auditDirectoryPath: join(financeDirectoryPath, 'audit'),
    validationReportPath: join(financeDirectoryPath, 'validation-report.json'),
  };
}
