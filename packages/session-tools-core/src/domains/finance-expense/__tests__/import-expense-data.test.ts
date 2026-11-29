import { afterAll, describe, expect, it } from 'bun:test';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  resolveSourceMappingPath,
  runImportExpenseDataCli,
} from '../cli/import-expense-data.ts';
import type { ImportValidationReport } from '../cli/import-expense-data.ts';
import type { ExpenseClaim } from '../schema/claim.ts';
import type { PolicyClause } from '../schema/policy.ts';

const repositoryRootPath = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  '..',
  '..',
  '..',
);
const exampleWorkspacePath = join(repositoryRootPath, 'examples', 'finance-workspace');
const exampleMappingFilePath = join(
  exampleWorkspacePath,
  'data',
  'finance',
  'mappings',
  'source-mapping.example.json',
);
const exampleImportDirectoryPath = join(exampleWorkspacePath, 'import-sample');
const sampleFileNames = [
  'claims.csv',
  'invoices.csv',
  'contracts.csv',
  'purchase-orders.csv',
  'travels.csv',
  'policies.csv',
];
const fixedCurrentTime = new Date('2026-11-29T08:00:00Z');
const temporaryDirectories: string[] = [];

function buildTemporaryDirectory(prefix: string): string {
  const directoryPath = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(directoryPath);
  return directoryPath;
}

function copySampleFiles(targetDirectoryPath: string): void {
  mkdirSync(targetDirectoryPath, { recursive: true });
  for (const fileName of sampleFileNames) {
    copyFileSync(
      join(exampleImportDirectoryPath, fileName),
      join(targetDirectoryPath, fileName),
    );
  }
}

function readReport(reportPath: string): ImportValidationReport {
  return JSON.parse(readFileSync(reportPath, 'utf8')) as ImportValidationReport;
}

function installExampleMapping(workspacePath: string): string {
  const mappingsDirectoryPath = join(workspacePath, 'data', 'finance', 'mappings');
  mkdirSync(mappingsDirectoryPath, { recursive: true });
  const mappingFilePath = join(mappingsDirectoryPath, 'source-mapping.json');
  copyFileSync(exampleMappingFilePath, mappingFilePath);
  return mappingFilePath;
}

afterAll(() => {
  for (const directoryPath of temporaryDirectories.splice(0)) {
    rmSync(directoryPath, { recursive: true, force: true });
  }
});

describe('import-expense-data CLI', () => {
  it('imports the six sample document types and writes the report', () => {
    const workspacePath = buildTemporaryDirectory('finance-import-workspace-');
    const sourceDirectoryPath = join(
      buildTemporaryDirectory('finance-import-source-'),
      'sample',
    );
    copySampleFiles(sourceDirectoryPath);
    const mappingFilePath = installExampleMapping(workspacePath);

    const cliResult = runImportExpenseDataCli({
      sourceDirectoryPath,
      workspacePath,
      mappingFilePath,
      readCurrentTime: () => fixedCurrentTime,
    });

    expect(cliResult.report.passed).toBe(true);
    expect(cliResult.report.total_rows).toBe(13);
    expect(cliResult.report.success_count).toBe(13);
    expect(cliResult.report.bad_row_count).toBe(0);
    expect(cliResult.report.missing_files).toEqual([]);
    expect(cliResult.report.missing_columns).toEqual([]);
    expect(cliResult.report.cross_reference_errors).toEqual([]);
    expect(cliResult.report.documents).toEqual({
      claims: 3,
      invoices: 4,
      contracts: 2,
      purchase_orders: 1,
      travels: 1,
      policies: 2,
    });
    expect(cliResult.report.generated_at).toBe(fixedCurrentTime.toISOString());

    expect(existsSync(cliResult.report_path)).toBe(true);
    expect(readReport(cliResult.report_path)).toEqual(cliResult.report);

    const normalizedClaimsPath = join(
      workspacePath,
      'data',
      'finance',
      'normalized',
      'claims.json',
    );
    const normalizedClaims = JSON.parse(
      readFileSync(normalizedClaimsPath, 'utf8'),
    ) as ExpenseClaim[];
    expect(normalizedClaims).toHaveLength(3);
    expect(normalizedClaims[0]?.amount.amount_minor).toBe(120050);
    expect(normalizedClaims[0]?.submitted_at).toBe('2026-03-05T10:00:00+08:00');
    expect(normalizedClaims[1]?.submitted_at).toBe('2026-03-06T09:30:00+08:00');
    expect(normalizedClaims[2]?.invoice_nos).toEqual(['INV-2003', 'INV-2004']);

    const normalizedPolicies = JSON.parse(
      readFileSync(join(workspacePath, 'data', 'finance', 'normalized', 'policies.json'), 'utf8'),
    ) as PolicyClause[];
    expect(normalizedPolicies).toHaveLength(2);
    expect(normalizedPolicies[0]?.source_ref.source_system).toBe('erp');

    for (const fileName of sampleFileNames) {
      expect(existsSync(join(cliResult.raw_batch_directory, fileName))).toBe(true);
    }
    expect(cliResult.normalized_file_paths).toHaveLength(6);
  });

  it('writes bad rows with their source row numbers', () => {
    const workspacePath = buildTemporaryDirectory('finance-import-workspace-');
    const sourceDirectoryPath = join(
      buildTemporaryDirectory('finance-import-source-'),
      'sample',
    );
    copySampleFiles(sourceDirectoryPath);
    writeFileSync(
      join(sourceDirectoryPath, 'claims.csv'),
      [
        '报销单号,员工编号,项目编号,成本中心,金额(元),币种,含税,税额(分),提交时间,费用日期,发票号,合同号,采购单号,差旅单号,审批链',
        'CLM-1001,E100,P-ALPHA,CC-01,1200.50,CNY,是,0,2026-03-05,2026-03-01,INV-2001,CT-3001,,,',
        'CLM-1001,E100,P-ALPHA,CC-01,1200.50,CNY,是,0,2026-03-05,2026-03-01,INV-2001,CT-3001,,,',
      ].join('\n'),
      'utf8',
    );
    const mappingFilePath = installExampleMapping(workspacePath);

    const cliResult = runImportExpenseDataCli({
      sourceDirectoryPath,
      workspacePath,
      mappingFilePath,
      readCurrentTime: () => fixedCurrentTime,
    });

    expect(cliResult.report.passed).toBe(false);
    expect(cliResult.report.bad_row_count).toBe(1);
    expect(cliResult.report.bad_rows).toHaveLength(1);
    expect(cliResult.report.bad_rows[0]).toMatchObject({
      document_type: 'claims',
      file: 'claims.csv',
      row_number: 3,
    });
    expect(cliResult.report.bad_rows[0]?.reasons[0]?.code).toBe('duplicate_primary_key');

    const normalizedClaims = JSON.parse(
      readFileSync(
        join(workspacePath, 'data', 'finance', 'normalized', 'claims.json'),
        'utf8',
      ),
    ) as ExpenseClaim[];
    expect(normalizedClaims).toHaveLength(1);
  });

  it('reports missing export files without dropping the other documents', () => {
    const workspacePath = buildTemporaryDirectory('finance-import-workspace-');
    const sourceDirectoryPath = join(
      buildTemporaryDirectory('finance-import-source-'),
      'sample',
    );
    copySampleFiles(sourceDirectoryPath);
    rmSync(join(sourceDirectoryPath, 'policies.csv'));
    const mappingFilePath = installExampleMapping(workspacePath);

    const cliResult = runImportExpenseDataCli({
      sourceDirectoryPath,
      workspacePath,
      mappingFilePath,
      readCurrentTime: () => fixedCurrentTime,
    });

    expect(cliResult.report.passed).toBe(false);
    expect(cliResult.report.missing_files).toEqual(['policies.csv']);
    expect(cliResult.report.success_count).toBe(11);
    expect(cliResult.report.documents.policies).toBe(0);
    expect(
      existsSync(
        join(workspacePath, 'data', 'finance', 'normalized', 'policies.json'),
      ),
    ).toBe(true);
  });

  it('resolves the workspace mapping by default and prefers source-mapping.json', () => {
    const workspacePath = buildTemporaryDirectory('finance-import-workspace-');
    const mappingsDirectoryPath = join(workspacePath, 'data', 'finance', 'mappings');
    mkdirSync(mappingsDirectoryPath, { recursive: true });
    copyFileSync(
      exampleMappingFilePath,
      join(mappingsDirectoryPath, 'source-mapping.example.json'),
    );

    expect(resolveSourceMappingPath(workspacePath)).toBe(
      join(mappingsDirectoryPath, 'source-mapping.example.json'),
    );

    copyFileSync(
      exampleMappingFilePath,
      join(mappingsDirectoryPath, 'source-mapping.json'),
    );
    expect(resolveSourceMappingPath(workspacePath)).toBe(
      join(mappingsDirectoryPath, 'source-mapping.json'),
    );
  });

  it('rejects an invalid mapping file', () => {
    const workspacePath = buildTemporaryDirectory('finance-import-workspace-');
    const sourceDirectoryPath = buildTemporaryDirectory('finance-import-source-');
    const mappingsDirectoryPath = join(workspacePath, 'data', 'finance', 'mappings');
    mkdirSync(mappingsDirectoryPath, { recursive: true });
    const invalidMappingFilePath = join(mappingsDirectoryPath, 'source-mapping.json');
    writeFileSync(invalidMappingFilePath, '{}', 'utf8');

    expect(() =>
      runImportExpenseDataCli({
        sourceDirectoryPath,
        workspacePath,
        mappingFilePath: invalidMappingFilePath,
        readCurrentTime: () => fixedCurrentTime,
      }),
    ).toThrow('invalid_source_mapping');

    expect(() =>
      runImportExpenseDataCli({
        sourceDirectoryPath,
        workspacePath,
        mappingFilePath: join(mappingsDirectoryPath, 'missing-mapping.json'),
        readCurrentTime: () => fixedCurrentTime,
      }),
    ).toThrow('source_mapping_not_found');
  });
});
