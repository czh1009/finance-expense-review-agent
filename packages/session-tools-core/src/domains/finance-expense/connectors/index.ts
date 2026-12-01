import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ExpenseClaim } from '../schema/claim.ts';
import type { Invoice } from '../schema/invoice.ts';
import type { Contract } from '../schema/contract.ts';
import type { PurchaseOrder } from '../schema/purchase-order.ts';
import type { TravelRecord } from '../schema/travel.ts';
import { FixtureConnector } from './fixture-connector.ts';

export { FixtureConnector } from './fixture-connector.ts';
export type { FixtureConnectorConfig } from './fixture-connector.ts';
export { HttpConnector } from './http-connector.ts';
export type { HttpConnectorConfig } from './http-connector.ts';
export {
  EXPENSE_DOCUMENT_TYPES,
  collectCrossReferenceErrors,
  importCsvExpenseData,
  normalizeCsvDocument,
  normalizeFinanceTimestamp,
  parseCsvText,
  parseMajorAmountToMinor,
  parseMinorAmount,
  parseSourceMapping,
} from './csv-connector.ts';
export type {
  AmountUnit,
  CrossReferenceError,
  CsvBadRow,
  CsvDocumentImportResult,
  CsvDocumentMapping,
  CsvExpenseImportOptions,
  CsvExpenseImportResult,
  CsvMissingColumn,
  CsvRowIssue,
  CsvRowIssueCode,
  CsvSourceMapping,
  ExpenseDocumentType,
  NormalizedExpenseDocument,
  NormalizeCsvDocumentOptions,
  ParsedCsv,
  ParsedCsvRecord,
} from './csv-connector.ts';
export type { DocumentConnector, PageResult, QuerySpec, SourcedRecord } from './types.ts';

export type RawExpenseClaim = Omit<ExpenseClaim, 'source_ref'>;
export type RawInvoice = Omit<Invoice, 'source_ref'>;
export type RawContract = Omit<Contract, 'source_ref'>;
export type RawPurchaseOrder = Omit<PurchaseOrder, 'source_ref'>;
export type RawTravelRecord = Omit<TravelRecord, 'source_ref'>;

export const EXPENSE_FIXTURES_DIRECTORY_ENV = 'CRAFT_EXPENSE_FIXTURES_DIR';

export const EXPENSE_FIXTURE_FILE_NAMES = [
  'claims.json',
  'invoices.json',
  'contracts.json',
  'pos.json',
  'travels.json',
] as const;

export interface ExpenseFixtureAvailability {
  directoryPath: string;
  available: boolean;
  missingFileNames: string[];
}

export function resolveExpenseFixturesDirectoryPath(explicitPath?: string): string {
  if (explicitPath && explicitPath.trim().length > 0) {
    return explicitPath;
  }

  const environmentPath = process.env[EXPENSE_FIXTURES_DIRECTORY_ENV];
  if (environmentPath && environmentPath.trim().length > 0) {
    return environmentPath;
  }

  return join(import.meta.dir, '..', 'fixtures');
}

export function inspectExpenseFixtures(
  fixturesDirectoryPath?: string,
): ExpenseFixtureAvailability {
  const directoryPath = resolveExpenseFixturesDirectoryPath(fixturesDirectoryPath);
  const missingFileNames = EXPENSE_FIXTURE_FILE_NAMES.filter(
    fileName => !existsSync(join(directoryPath, fileName)),
  );

  return {
    directoryPath,
    available: missingFileNames.length === 0,
    missingFileNames,
  };
}

export interface FixtureConnectorRuntimeOptions {
  readTextFile: (filePath: string) => string;
  readCurrentTime: () => Date;
  fixturesDirectoryPath?: string;
  purchaseOrderFileName?: string;
}

export interface WorkspaceExpenseDataDirectory {
  directoryPath: string;
  purchaseOrderFileName: string;
}

const WORKSPACE_REQUIRED_FILE_NAMES = [
  'claims.json',
  'invoices.json',
  'contracts.json',
] as const;

const WORKSPACE_PURCHASE_ORDER_FILE_NAMES = [
  'pos.json',
  'purchase_orders.json',
] as const;

export function resolveWorkspaceExpenseDataDirectory(
  workspacePath?: string,
): WorkspaceExpenseDataDirectory | undefined {
  if (!workspacePath || workspacePath.trim().length === 0) {
    return undefined;
  }

  const directoryPath = join(workspacePath, 'data', 'finance', 'normalized');
  const hasRequiredFiles = WORKSPACE_REQUIRED_FILE_NAMES.every(fileName =>
    existsSync(join(directoryPath, fileName)),
  );
  if (!hasRequiredFiles) {
    return undefined;
  }

  try {
    const claimRecords: unknown = JSON.parse(
      readFileSync(join(directoryPath, 'claims.json'), 'utf8'),
    );
    if (!Array.isArray(claimRecords) || claimRecords.length === 0) {
      return undefined;
    }
  } catch {
    return undefined;
  }

  const purchaseOrderFileName =
    WORKSPACE_PURCHASE_ORDER_FILE_NAMES.find(fileName =>
      existsSync(join(directoryPath, fileName)),
    ) ?? 'purchase_orders.json';

  return { directoryPath, purchaseOrderFileName };
}

export interface ExpenseFixtureConnectors {
  claim: FixtureConnector<RawExpenseClaim>;
  invoice: FixtureConnector<RawInvoice>;
  contract: FixtureConnector<RawContract>;
  purchaseOrder: FixtureConnector<RawPurchaseOrder>;
  travel: FixtureConnector<RawTravelRecord>;
}

export function createExpenseFixtureConnectors(
  options: FixtureConnectorRuntimeOptions,
): ExpenseFixtureConnectors {
  const fixturesDirectoryPath = resolveExpenseFixturesDirectoryPath(
    options.fixturesDirectoryPath,
  );

  return {
    claim: new FixtureConnector<RawExpenseClaim>({
      system: 'claim',
      fixtureFilePath: join(fixturesDirectoryPath, 'claims.json'),
      identityField: 'claim_id',
      sourceTimestampField: 'submitted_at',
      employeeField: 'employee_id',
      projectField: 'project_id',
      dateField: 'expense_date',
      readTextFile: options.readTextFile,
      readCurrentTime: options.readCurrentTime,
    }),
    invoice: new FixtureConnector<RawInvoice>({
      system: 'invoice',
      fixtureFilePath: join(fixturesDirectoryPath, 'invoices.json'),
      identityField: 'invoice_no',
      sourceTimestampField: 'issued_at',
      dateField: 'issued_at',
      readTextFile: options.readTextFile,
      readCurrentTime: options.readCurrentTime,
    }),
    contract: new FixtureConnector<RawContract>({
      system: 'contract',
      fixtureFilePath: join(fixturesDirectoryPath, 'contracts.json'),
      identityField: 'contract_id',
      sourceTimestampField: 'effective_from',
      projectField: 'project_id',
      dateField: 'effective_from',
      readTextFile: options.readTextFile,
      readCurrentTime: options.readCurrentTime,
    }),
    purchaseOrder: new FixtureConnector<RawPurchaseOrder>({
      system: 'po',
      fixtureFilePath: join(
        fixturesDirectoryPath,
        options.purchaseOrderFileName ?? 'pos.json',
      ),
      identityField: 'po_id',
      sourceTimestampField: 'ordered_at',
      projectField: 'project_id',
      dateField: 'ordered_at',
      readTextFile: options.readTextFile,
      readCurrentTime: options.readCurrentTime,
    }),
    travel: new FixtureConnector<RawTravelRecord>({
      system: 'travel',
      fixtureFilePath: join(fixturesDirectoryPath, 'travels.json'),
      identityField: 'travel_id',
      sourceTimestampField: 'departed_at',
      employeeField: 'employee_id',
      projectField: 'project_id',
      dateField: 'departed_at',
      readTextFile: options.readTextFile,
      readCurrentTime: options.readCurrentTime,
    }),
  };
}
