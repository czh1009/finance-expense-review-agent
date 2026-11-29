import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FINANCE_DEFAULT_MAPPING_FILE_NAMES,
  installFinanceWorkspaceDefaults,
} from '../cli/install-defaults.ts';

let workspacePath = '';

beforeEach(() => {
  workspacePath = mkdtempSync(join(tmpdir(), 'finance-defaults-'));
});

afterEach(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

describe('finance workspace defaults', () => {
  it('installs mappings and example policies once', () => {
    const firstResult = installFinanceWorkspaceDefaults({ workspacePath });
    const secondResult = installFinanceWorkspaceDefaults({ workspacePath });

    for (const mappingFileName of FINANCE_DEFAULT_MAPPING_FILE_NAMES) {
      expect(
        existsSync(join(workspacePath, 'data', 'finance', 'mappings', mappingFileName)),
      ).toBe(true);
    }
    expect(
      existsSync(join(workspacePath, 'data', 'finance', 'policies', 'split-order.md')),
    ).toBe(true);
    expect(firstResult.installedFileNames).toContain('source-mapping.json');
    expect(firstResult.errors).toEqual([]);
    expect(secondResult.installedFileNames).toEqual([]);
    expect(secondResult.skippedFileNames.length).toBeGreaterThan(0);
  });

  it('does not overwrite a user-modified mapping', () => {
    installFinanceWorkspaceDefaults({ workspacePath });
    const mappingPath = join(
      workspacePath,
      'data',
      'finance',
      'mappings',
      'source-mapping.json',
    );
    writeFileSync(mappingPath, '{"version":999}', 'utf8');

    const result = installFinanceWorkspaceDefaults({ workspacePath });

    expect(readFileSync(mappingPath, 'utf8')).toBe('{"version":999}');
    expect(result.skippedFileNames).toContain('source-mapping.json');
  });
});
