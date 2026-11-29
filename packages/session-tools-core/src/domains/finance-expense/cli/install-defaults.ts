import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  assertExistingDirectory,
  assertPathWithinBaseForCreation,
} from '../security/paths.ts';

export const FINANCE_DEFAULTS_DIRECTORY_ENV = 'CRAFT_FINANCE_DEFAULTS_DIR';

export const FINANCE_DEFAULT_MAPPING_FILE_NAMES = [
  'source-mapping.json',
  'policy-thresholds.json',
  'gate-thresholds.json',
] as const;

export interface InstallFinanceDefaultsOptions {
  workspacePath: string;
  defaultsDirectoryPath?: string;
}

export interface InstallFinanceDefaultsResult {
  installedFileNames: string[];
  skippedFileNames: string[];
  sourceDirectoryPath: string;
  errors: string[];
}

export function resolveFinanceDefaultsDirectoryPath(
  explicitPath?: string,
): string {
  if (explicitPath && explicitPath.trim().length > 0) {
    return explicitPath;
  }
  if (
    process.env[FINANCE_DEFAULTS_DIRECTORY_ENV] &&
    process.env[FINANCE_DEFAULTS_DIRECTORY_ENV].trim().length > 0
  ) {
    return process.env[FINANCE_DEFAULTS_DIRECTORY_ENV];
  }
  return join(import.meta.dir, '..', 'defaults');
}

export function installFinanceWorkspaceDefaults(
  options: InstallFinanceDefaultsOptions,
): InstallFinanceDefaultsResult {
  const workspacePath = options.workspacePath;
  const sourceDirectoryPath = resolveFinanceDefaultsDirectoryPath(
    options.defaultsDirectoryPath,
  );
  const installedFileNames: string[] = [];
  const skippedFileNames: string[] = [];
  const errors: string[] = [];

  try {
    assertExistingDirectory(workspacePath, 'workspace');
    assertExistingDirectory(sourceDirectoryPath, 'finance defaults directory');
  } catch (error) {
    return {
      installedFileNames,
      skippedFileNames,
      sourceDirectoryPath,
      errors: [error instanceof Error ? error.message : 'finance defaults are unavailable'],
    };
  }

  const mappingsDirectoryPath = join(workspacePath, 'data', 'finance', 'mappings');
  const policiesDirectoryPath = join(workspacePath, 'data', 'finance', 'policies');
  mkdirSync(mappingsDirectoryPath, { recursive: true });
  mkdirSync(policiesDirectoryPath, { recursive: true });

  for (const mappingFileName of FINANCE_DEFAULT_MAPPING_FILE_NAMES) {
    installDefaultFile(
      join(sourceDirectoryPath, mappingFileName),
      join(mappingsDirectoryPath, mappingFileName),
      workspacePath,
      installedFileNames,
      skippedFileNames,
      errors,
    );
  }

  const policiesSourceDirectoryPath = join(sourceDirectoryPath, 'policies');
  if (existsSync(policiesSourceDirectoryPath)) {
    for (const policyFileName of readdirSync(policiesSourceDirectoryPath).filter(fileName =>
      fileName.endsWith('.md'),
    )) {
      installDefaultFile(
        join(policiesSourceDirectoryPath, policyFileName),
        join(policiesDirectoryPath, policyFileName),
        workspacePath,
        installedFileNames,
        skippedFileNames,
        errors,
      );
    }
  }

  return {
    installedFileNames,
    skippedFileNames,
    sourceDirectoryPath,
    errors,
  };
}

function installDefaultFile(
  sourceFilePath: string,
  targetFilePath: string,
  workspacePath: string,
  installedFileNames: string[],
  skippedFileNames: string[],
  errors: string[],
): void {
  const fileName = basename(targetFilePath);
  if (!existsSync(sourceFilePath)) {
    errors.push(`bundled default is missing: ${fileName}`);
    return;
  }
  if (existsSync(targetFilePath)) {
    skippedFileNames.push(fileName);
    return;
  }
  try {
    assertPathWithinBaseForCreation(targetFilePath, workspacePath, 'finance default file');
    copyFileSync(sourceFilePath, targetFilePath);
    installedFileNames.push(fileName);
  } catch (error) {
    errors.push(error instanceof Error ? error.message : `failed to install ${fileName}`);
  }
}
