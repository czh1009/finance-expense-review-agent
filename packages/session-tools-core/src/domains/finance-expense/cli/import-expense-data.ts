import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { readCliArgument } from './check-claim.ts';
import {
  assertExistingDirectory,
  assertPathWithinBase,
  assertPathWithinBaseForCreation,
  resolveFinanceWorkspacePaths,
} from '../security/paths.ts';
import { ensurePrivateDirectory } from '../security/permissions.ts';
import {
  EXPENSE_DOCUMENT_TYPES,
  importCsvExpenseData,
  parseSourceMapping,
} from '../connectors/csv-connector.ts';
import type {
  CrossReferenceError,
  CsvBadRow,
  CsvDocumentImportResult,
  CsvMissingColumn,
  CsvSourceMapping,
  ExpenseDocumentType,
} from '../connectors/csv-connector.ts';

export interface ImportExpenseDataCliOptions {
  sourceDirectoryPath: string;
  workspacePath: string;
  mappingFilePath?: string;
  readCurrentTime?: () => Date;
}

export interface ImportValidationMissingColumn extends CsvMissingColumn {
  document_type: ExpenseDocumentType;
  file: string;
}

export interface ImportValidationReport {
  dataset: 'csv-import';
  generated_at: string;
  source_directory: string;
  workspace_path: string;
  mapping_path: string;
  raw_batch_directory: string;
  normalized_directory: string;
  passed: boolean;
  total_rows: number;
  success_count: number;
  bad_row_count: number;
  missing_files: string[];
  missing_columns: ImportValidationMissingColumn[];
  bad_rows: CsvBadRow[];
  cross_reference_errors: CrossReferenceError[];
  documents: Record<ExpenseDocumentType, number>;
}

export interface ImportExpenseDataCliResult {
  report: ImportValidationReport;
  report_path: string;
  normalized_file_paths: string[];
  raw_batch_directory: string;
}

export function resolveSourceMappingPath(
  workspacePath: string,
  explicitMappingFilePath?: string,
): string {
  if (explicitMappingFilePath && explicitMappingFilePath.trim().length > 0) {
    return resolve(explicitMappingFilePath);
  }

  const mappingsDirectoryPath = join(workspacePath, 'data', 'finance', 'mappings');
  const candidateFileNames = ['source-mapping.json', 'source-mapping.example.json'];
  for (const candidateFileName of candidateFileNames) {
    const candidateFilePath = join(mappingsDirectoryPath, candidateFileName);
    if (existsSync(candidateFilePath)) {
      return candidateFilePath;
    }
  }

  return join(mappingsDirectoryPath, 'source-mapping.json');
}

function loadSourceMapping(mappingFilePath: string): CsvSourceMapping {
  let mappingContent: string;
  try {
    mappingContent = readFileSync(mappingFilePath, 'utf8');
  } catch {
    throw new Error(`source_mapping_not_found: ${mappingFilePath}`);
  }

  let mappingValue: unknown;
  try {
    mappingValue = JSON.parse(mappingContent);
  } catch {
    throw new Error(`invalid_source_mapping_json: ${mappingFilePath}`);
  }

  return parseSourceMapping(mappingValue);
}

function buildImportBatchId(currentTime: Date): string {
  return currentTime.toISOString().replace(/[:.]/g, '-');
}

function buildDocumentCounts(
  documentResults: CsvDocumentImportResult[],
): Record<ExpenseDocumentType, number> {
  const documentCounts = {} as Record<ExpenseDocumentType, number>;
  for (const documentType of EXPENSE_DOCUMENT_TYPES) {
    documentCounts[documentType] = 0;
  }
  for (const documentResult of documentResults) {
    documentCounts[documentResult.document_type] = documentResult.documents.length;
  }
  return documentCounts;
}

export function runImportExpenseDataCli(
  options: ImportExpenseDataCliOptions,
): ImportExpenseDataCliResult {
  const currentTime = options.readCurrentTime?.() ?? new Date();
  const sourceDirectoryPath = resolve(options.sourceDirectoryPath);
  const workspacePath = resolve(options.workspacePath);
  assertExistingDirectory(workspacePath, 'workspace');
  assertExistingDirectory(sourceDirectoryPath, 'source directory');

  const financePaths = resolveFinanceWorkspacePaths(workspacePath);
  const mappingFilePath = resolveSourceMappingPath(workspacePath, options.mappingFilePath);
  assertPathWithinBase(mappingFilePath, workspacePath, 'mapping file');
  assertPathWithinBase(
    mappingFilePath,
    financePaths.mappingsDirectoryPath,
    'mapping file',
  );
  const mapping = loadSourceMapping(mappingFilePath);

  const importResult = importCsvExpenseData({
    sourceDirectoryPath,
    mapping,
    readTextFile: filePath => (existsSync(filePath) ? readFileSync(filePath, 'utf8') : null),
    readCurrentTime: () => currentTime,
  });

  const rawBatchDirectoryPath = join(
    financePaths.rawDirectoryPath,
    buildImportBatchId(currentTime),
  );
  const normalizedDirectoryPath = financePaths.normalizedDirectoryPath;
  assertPathWithinBaseForCreation(
    financePaths.financeDirectoryPath,
    workspacePath,
    'finance data directory',
  );
  assertPathWithinBaseForCreation(
    rawBatchDirectoryPath,
    workspacePath,
    'raw batch directory',
  );
  assertPathWithinBaseForCreation(
    normalizedDirectoryPath,
    workspacePath,
    'normalized directory',
  );
  assertPathWithinBaseForCreation(
    financePaths.validationReportPath,
    workspacePath,
    'validation report',
  );
  mkdirSync(rawBatchDirectoryPath, { recursive: true });
  mkdirSync(normalizedDirectoryPath, { recursive: true });
  ensurePrivateDirectory(financePaths.financeDirectoryPath);
  ensurePrivateDirectory(rawBatchDirectoryPath);
  ensurePrivateDirectory(normalizedDirectoryPath);

  for (const documentResult of importResult.document_results) {
    if (!documentResult.file_found) {
      continue;
    }
    copyFileSync(
      documentResult.file_path,
      join(rawBatchDirectoryPath, basename(documentResult.file_path)),
    );
  }

  const normalizedFilePaths: string[] = [];
  for (const documentResult of importResult.document_results) {
    const normalizedFilePath = join(
      normalizedDirectoryPath,
      `${documentResult.document_type}.json`,
    );
    writeFileSync(
      normalizedFilePath,
      `${JSON.stringify(documentResult.documents, null, 2)}\n`,
      'utf8',
    );
    normalizedFilePaths.push(normalizedFilePath);
  }

  const missingColumns: ImportValidationMissingColumn[] = [];
  for (const documentResult of importResult.document_results) {
    for (const missingColumn of documentResult.missing_columns) {
      missingColumns.push({
        document_type: documentResult.document_type,
        file: basename(documentResult.file_path),
        field: missingColumn.field,
        column: missingColumn.column,
      });
    }
  }

  const badRows = importResult.document_results.flatMap(
    documentResult => documentResult.bad_rows,
  );
  const passed =
    importResult.bad_row_count === 0 &&
    importResult.missing_files.length === 0 &&
    missingColumns.length === 0 &&
    importResult.cross_reference_errors.length === 0;

  const report: ImportValidationReport = {
    dataset: 'csv-import',
    generated_at: currentTime.toISOString(),
    source_directory: sourceDirectoryPath,
    workspace_path: workspacePath,
    mapping_path: mappingFilePath,
    raw_batch_directory: rawBatchDirectoryPath,
    normalized_directory: normalizedDirectoryPath,
    passed,
    total_rows: importResult.total_rows,
    success_count: importResult.success_count,
    bad_row_count: importResult.bad_row_count,
    missing_files: importResult.missing_files,
    missing_columns: missingColumns,
    bad_rows: badRows,
    cross_reference_errors: importResult.cross_reference_errors,
    documents: buildDocumentCounts(importResult.document_results),
  };

  const reportPath = financePaths.validationReportPath;
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  return {
    report,
    report_path: reportPath,
    normalized_file_paths: normalizedFilePaths,
    raw_batch_directory: rawBatchDirectoryPath,
  };
}

if (import.meta.main) {
  const sourceDirectoryPath = readCliArgument(process.argv, '--source');
  const workspacePath = readCliArgument(process.argv, '--workspace');
  const mappingFilePath = readCliArgument(process.argv, '--mapping');

  if (!sourceDirectoryPath || !workspacePath) {
    console.error(
      'Usage: bun run import-expense-data.ts --source <directory> --workspace <path> [--mapping <file>]',
    );
    process.exitCode = 2;
  } else {
    try {
      const cliResult = runImportExpenseDataCli({
        sourceDirectoryPath,
        workspacePath,
        mappingFilePath,
      });
      console.log(`Finance import report: ${cliResult.report_path}`);
      console.log(
        `total=${cliResult.report.total_rows} success=${cliResult.report.success_count} bad=${cliResult.report.bad_row_count} missingFiles=${cliResult.report.missing_files.length} crossReferenceErrors=${cliResult.report.cross_reference_errors.length} passed=${cliResult.report.passed}`,
      );
      if (!cliResult.report.passed) {
        process.exitCode = 1;
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    }
  }
}
