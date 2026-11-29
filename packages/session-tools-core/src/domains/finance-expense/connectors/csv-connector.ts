import { join } from 'node:path';
import type { ZodTypeAny } from 'zod';
import {
  assertPathWithinBase,
  assertSafeRelativeFileName,
  isSafeRelativeFileName,
} from '../security/paths.ts';
import type { ExpenseClaim } from '../schema/claim.ts';
import type { SourceRef, SourceSystem } from '../schema/common.ts';
import type { Contract } from '../schema/contract.ts';
import type { Invoice } from '../schema/invoice.ts';
import type { PolicyClause } from '../schema/policy.ts';
import type { PurchaseOrder } from '../schema/purchase-order.ts';
import type { TravelRecord } from '../schema/travel.ts';
import { ExpenseClaimSchema } from '../schema/claim.ts';
import { ContractSchema } from '../schema/contract.ts';
import { InvoiceSchema } from '../schema/invoice.ts';
import { PolicyClauseSchema } from '../schema/policy.ts';
import { PurchaseOrderSchema } from '../schema/purchase-order.ts';
import { TravelRecordSchema } from '../schema/travel.ts';

export const EXPENSE_DOCUMENT_TYPES = [
  'claims',
  'invoices',
  'contracts',
  'purchase_orders',
  'travels',
  'policies',
] as const;

export type ExpenseDocumentType = (typeof EXPENSE_DOCUMENT_TYPES)[number];

export type AmountUnit = 'major' | 'minor';

export type NormalizedExpenseDocument =
  | ExpenseClaim
  | Invoice
  | Contract
  | PurchaseOrder
  | TravelRecord
  | PolicyClause;

export interface CsvDocumentMapping {
  file: string;
  amountUnit?: AmountUnit;
  columns: Record<string, string>;
}

export interface CsvSourceMapping {
  version: number;
  listDelimiter: string;
  dateOffset: string;
  claims: CsvDocumentMapping;
  invoices: CsvDocumentMapping;
  contracts: CsvDocumentMapping;
  purchase_orders: CsvDocumentMapping;
  travels: CsvDocumentMapping;
  policies: CsvDocumentMapping;
}

export type CsvRowIssueCode =
  | 'unclosed_quote'
  | 'column_count_mismatch'
  | 'missing_column'
  | 'missing_value'
  | 'invalid_amount'
  | 'amount_negative'
  | 'missing_currency'
  | 'invalid_currency'
  | 'invalid_timestamp'
  | 'time_order_invalid'
  | 'invalid_number'
  | 'invalid_boolean'
  | 'invalid_json'
  | 'duplicate_primary_key'
  | 'schema_invalid';

export interface CsvRowIssue {
  code: CsvRowIssueCode;
  field: string;
  message: string;
}

export interface CsvBadRow {
  document_type: ExpenseDocumentType;
  file: string;
  row_number: number;
  reasons: CsvRowIssue[];
}

export interface CsvMissingColumn {
  field: string;
  column: string;
}

export interface CsvDocumentImportResult {
  document_type: ExpenseDocumentType;
  file_path: string;
  file_found: boolean;
  header_row_number: number;
  headers: string[];
  missing_columns: CsvMissingColumn[];
  total_rows: number;
  documents: NormalizedExpenseDocument[];
  bad_rows: CsvBadRow[];
}

export interface CrossReferenceError {
  document_type: ExpenseDocumentType;
  document_id: string;
  field: string;
  missing_id: string;
}

export interface ParsedCsvRecord {
  rowNumber: number;
  values: string[];
  unclosedQuote: boolean;
}

export interface ParsedCsv {
  headerRowNumber: number;
  headers: string[];
  records: ParsedCsvRecord[];
}

interface DocumentDefinition {
  sourceSystem: SourceSystem;
  identityField: string;
  sourceTimestampField: string;
  requiredFields: readonly string[];
  schema: ZodTypeAny;
}

const DOCUMENT_DEFINITIONS: Record<ExpenseDocumentType, DocumentDefinition> = {
  claims: {
    sourceSystem: 'claim',
    identityField: 'claim_id',
    sourceTimestampField: 'submitted_at',
    requiredFields: [
      'claim_id',
      'employee_id',
      'project_id',
      'cost_center',
      'amount_minor',
      'currency',
      'submitted_at',
      'expense_date',
      'invoice_nos',
    ],
    schema: ExpenseClaimSchema,
  },
  invoices: {
    sourceSystem: 'invoice',
    identityField: 'invoice_no',
    sourceTimestampField: 'issued_at',
    requiredFields: [
      'invoice_no',
      'issuer_tax_id',
      'buyer_tax_id',
      'amount_minor',
      'currency',
      'issued_at',
      'item_summary',
    ],
    schema: InvoiceSchema,
  },
  contracts: {
    sourceSystem: 'contract',
    identityField: 'contract_id',
    sourceTimestampField: 'effective_from',
    requiredFields: [
      'contract_id',
      'supplier_id',
      'amount_minor',
      'currency',
      'effective_from',
      'effective_to',
    ],
    schema: ContractSchema,
  },
  purchase_orders: {
    sourceSystem: 'po',
    identityField: 'po_id',
    sourceTimestampField: 'ordered_at',
    requiredFields: [
      'po_id',
      'supplier_id',
      'project_id',
      'amount_minor',
      'currency',
      'ordered_at',
    ],
    schema: PurchaseOrderSchema,
  },
  travels: {
    sourceSystem: 'travel',
    identityField: 'travel_id',
    sourceTimestampField: 'departed_at',
    requiredFields: [
      'travel_id',
      'employee_id',
      'destination',
      'departed_at',
      'returned_at',
      'amount_minor',
      'currency',
    ],
    schema: TravelRecordSchema,
  },
  policies: {
    sourceSystem: 'erp',
    identityField: 'clause_id',
    sourceTimestampField: 'effective_from',
    requiredFields: [
      'clause_id',
      'version',
      'title',
      'clause_text',
      'effective_from',
      'effective_to',
    ],
    schema: PolicyClauseSchema,
  },
};

type RawExpenseClaim = Omit<ExpenseClaim, 'source_ref'>;
type RawInvoice = Omit<Invoice, 'source_ref'>;
type RawContract = Omit<Contract, 'source_ref'>;
type RawPurchaseOrder = Omit<PurchaseOrder, 'source_ref'>;
type RawTravelRecord = Omit<TravelRecord, 'source_ref'>;
type RawPolicyClause = Omit<PolicyClause, 'source_ref'>;
type RawExpenseDocument =
  | RawExpenseClaim
  | RawInvoice
  | RawContract
  | RawPurchaseOrder
  | RawTravelRecord
  | RawPolicyClause;

interface MoneyInput {
  amount_minor: number;
  currency: string;
  tax_included: boolean;
  tax_amount_minor?: number;
}

interface DocumentBuildOptions {
  issues: CsvRowIssue[];
  dateOffset: string;
  listDelimiter: string;
}

export interface NormalizeCsvDocumentOptions {
  documentType: ExpenseDocumentType;
  documentMapping: CsvDocumentMapping;
  csvText: string;
  listDelimiter: string;
  dateOffset: string;
  retrievedAt: string;
}

export interface CsvExpenseImportOptions {
  sourceDirectoryPath: string;
  mapping: CsvSourceMapping;
  readTextFile: (filePath: string) => string | null;
  readCurrentTime: () => Date;
}

export interface CsvExpenseImportResult {
  document_results: CsvDocumentImportResult[];
  cross_reference_errors: CrossReferenceError[];
  total_rows: number;
  success_count: number;
  bad_row_count: number;
  missing_files: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOptionalText<T extends string>(
  value: unknown,
  fallbackValue: T,
  fieldName: string,
  issues: string[],
): T {
  if (value === undefined) {
    return fallbackValue;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim() as T;
  }
  issues.push(`${fieldName} must be a non-empty string`);
  return fallbackValue;
}

export function parseSourceMapping(mappingValue: unknown): CsvSourceMapping {
  if (!isRecord(mappingValue)) {
    throw new Error('invalid_source_mapping: mapping must be an object');
  }

  const issues: string[] = [];
  const versionValue = mappingValue.version;
  const version =
    typeof versionValue === 'number' && Number.isInteger(versionValue) && versionValue >= 1
      ? versionValue
      : 1;
  if (version !== versionValue) {
    issues.push('version must be a positive integer');
  }

  const listDelimiter = readOptionalText(
    mappingValue.listDelimiter,
    ';',
    'listDelimiter',
    issues,
  );
  const dateOffset = readOptionalText(mappingValue.dateOffset, '+08:00', 'dateOffset', issues);
  if (!/^[+-]\d{2}:\d{2}$/.test(dateOffset)) {
    issues.push('dateOffset must match +HH:MM or -HH:MM');
  }

  const documentMappings = {} as Record<ExpenseDocumentType, CsvDocumentMapping>;
  for (const documentType of EXPENSE_DOCUMENT_TYPES) {
    const definition = DOCUMENT_DEFINITIONS[documentType];
    const rawDocumentMapping = mappingValue[documentType];
    documentMappings[documentType] = {
      file: `${documentType}.csv`,
      columns: {},
    };

    if (!isRecord(rawDocumentMapping)) {
      issues.push(`${documentType} must be an object`);
      continue;
    }

    const rawFile = rawDocumentMapping.file;
    const file =
      typeof rawFile === 'string' && rawFile.trim().length > 0 ? rawFile.trim() : '';
    if (file.length === 0) {
      issues.push(`${documentType}.file must be a non-empty string`);
    } else if (!isSafeRelativeFileName(file)) {
      issues.push(`${documentType}.file must be a relative file name`);
    }

    const rawColumns = rawDocumentMapping.columns;
    const columns: Record<string, string> = {};
    if (!isRecord(rawColumns)) {
      issues.push(`${documentType}.columns must be an object`);
    } else {
      for (const [fieldName, columnName] of Object.entries(rawColumns)) {
        if (typeof columnName === 'string' && columnName.trim().length > 0) {
          columns[fieldName] = columnName.trim();
        } else {
          issues.push(`${documentType}.columns.${fieldName} must be a non-empty string`);
        }
      }
    }

    for (const requiredField of definition.requiredFields) {
      if (columns[requiredField] === undefined) {
        issues.push(`${documentType}.columns is missing ${requiredField}`);
      }
    }

    let amountUnit: AmountUnit | undefined;
    if (documentType !== 'policies') {
      const rawAmountUnit = rawDocumentMapping.amountUnit;
      if (rawAmountUnit === 'major' || rawAmountUnit === 'minor') {
        amountUnit = rawAmountUnit;
      } else {
        issues.push(`${documentType}.amountUnit must be major or minor`);
      }
    }

    documentMappings[documentType] = {
      file: file.length > 0 ? file : `${documentType}.csv`,
      columns,
      ...(amountUnit === undefined ? {} : { amountUnit }),
    };
  }

  if (issues.length > 0) {
    throw new Error(`invalid_source_mapping: ${issues.join('; ')}`);
  }

  return {
    version,
    listDelimiter,
    dateOffset,
    ...documentMappings,
  };
}

export function parseCsvText(csvText: string): ParsedCsv {
  const content = csvText.charCodeAt(0) === 0xfeff ? csvText.slice(1) : csvText;
  const parsedRecords: ParsedCsvRecord[] = [];
  let currentValues: string[] = [];
  let currentField = '';
  let insideQuotes = false;
  let cursor = 0;
  let lineNumber = 1;
  let recordStartLine = 1;
  let unclosedQuote = false;

  const finishRecord = () => {
    currentValues.push(currentField.trim());
    currentField = '';
    const isBlankRecord = currentValues.every(value => value.trim().length === 0);
    if (!isBlankRecord || unclosedQuote) {
      parsedRecords.push({
        rowNumber: recordStartLine,
        values: currentValues,
        unclosedQuote,
      });
    }
    currentValues = [];
    unclosedQuote = false;
  };

  while (cursor < content.length) {
    const currentCharacter = content[cursor] ?? '';

    if (insideQuotes) {
      if (currentCharacter === '"') {
        if (content[cursor + 1] === '"') {
          currentField += '"';
          cursor += 2;
          continue;
        }
        insideQuotes = false;
        cursor += 1;
        continue;
      }
      if (currentCharacter === '\r' || currentCharacter === '\n') {
        const newlineLength =
          currentCharacter === '\r' && content[cursor + 1] === '\n' ? 2 : 1;
        currentField += '\n';
        cursor += newlineLength;
        lineNumber += 1;
        continue;
      }
      currentField += currentCharacter;
      cursor += 1;
      continue;
    }

    if (currentCharacter === '"' && currentField.trim().length === 0) {
      insideQuotes = true;
      currentField = '';
      cursor += 1;
      continue;
    }

    if (currentCharacter === ',') {
      currentValues.push(currentField.trim());
      currentField = '';
      cursor += 1;
      continue;
    }

    if (currentCharacter === '\r' || currentCharacter === '\n') {
      const newlineLength =
        currentCharacter === '\r' && content[cursor + 1] === '\n' ? 2 : 1;
      finishRecord();
      cursor += newlineLength;
      lineNumber += 1;
      recordStartLine = lineNumber;
      continue;
    }

    currentField += currentCharacter;
    cursor += 1;
  }

  if (currentField.length > 0 || currentValues.length > 0) {
    if (insideQuotes) {
      unclosedQuote = true;
      insideQuotes = false;
    }
    finishRecord();
  }

  const headerRecord = parsedRecords.shift();
  if (!headerRecord) {
    return { headerRowNumber: 0, headers: [], records: [] };
  }

  return {
    headerRowNumber: headerRecord.rowNumber,
    headers: headerRecord.values.map(header => header.trim()),
    records: parsedRecords,
  };
}

export function parseMajorAmountToMinor(rawValue: string): number | null {
  const normalizedValue = rawValue
    .trim()
    .replace(/^[¥￥]\s*/, '')
    .replace(/[,，\s]/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(normalizedValue)) {
    return null;
  }

  const isNegative = normalizedValue.startsWith('-');
  const unsignedValue = isNegative ? normalizedValue.slice(1) : normalizedValue;
  const [integerPart = '0', fractionPart = ''] = unsignedValue.split('.');
  const minorValue = Number(integerPart) * 100 + Number(fractionPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(minorValue)) {
    return null;
  }
  return isNegative ? -minorValue : minorValue;
}

export function parseMinorAmount(rawValue: string): number | null {
  const normalizedValue = rawValue
    .trim()
    .replace(/^[¥￥]\s*/, '')
    .replace(/[,，\s]/g, '');
  if (!/^-?\d+$/.test(normalizedValue)) {
    return null;
  }
  const minorValue = Number(normalizedValue);
  return Number.isSafeInteger(minorValue) ? minorValue : null;
}

function isValidCalendarDate(year: string, month: string, day: string): boolean {
  const yearNumber = Number(year);
  const monthNumber = Number(month);
  const dayNumber = Number(day);
  if (monthNumber < 1 || monthNumber > 12 || dayNumber < 1) {
    return false;
  }
  const dayCount = new Date(Date.UTC(yearNumber, monthNumber, 0)).getUTCDate();
  return dayNumber <= dayCount;
}

function isValidClockTime(hour: string, minute: string, second: string): boolean {
  const hourNumber = Number(hour);
  const minuteNumber = Number(minute);
  const secondNumber = Number(second);
  return (
    hourNumber >= 0 &&
    hourNumber <= 23 &&
    minuteNumber >= 0 &&
    minuteNumber <= 59 &&
    secondNumber >= 0 &&
    secondNumber <= 59
  );
}

const DATE_ONLY_PATTERN = /^(\d{4})[-/](\d{2})[-/](\d{2})$/;
const DATE_TIME_PATTERN =
  /^(\d{4})[-/](\d{2})[-/](\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})?$/;

export function normalizeFinanceTimestamp(
  rawValue: string,
  dateOffset = '+08:00',
): string | null {
  const trimmedValue = rawValue.trim();
  if (trimmedValue.length === 0) {
    return null;
  }

  const dateOnlyMatch = DATE_ONLY_PATTERN.exec(trimmedValue);
  if (dateOnlyMatch) {
    const year = dateOnlyMatch[1] ?? '';
    const month = dateOnlyMatch[2] ?? '';
    const day = dateOnlyMatch[3] ?? '';
    if (!isValidCalendarDate(year, month, day)) {
      return null;
    }
    return `${year}-${month}-${day}T00:00:00${dateOffset}`;
  }

  const dateTimeMatch = DATE_TIME_PATTERN.exec(trimmedValue);
  if (!dateTimeMatch) {
    return null;
  }

  const year = dateTimeMatch[1] ?? '';
  const month = dateTimeMatch[2] ?? '';
  const day = dateTimeMatch[3] ?? '';
  const hour = dateTimeMatch[4] ?? '';
  const minute = dateTimeMatch[5] ?? '';
  const second = dateTimeMatch[6] ?? '00';
  const fractionalSecond = dateTimeMatch[7] ?? '';
  const zone = dateTimeMatch[8];

  if (!isValidCalendarDate(year, month, day) || !isValidClockTime(hour, minute, second)) {
    return null;
  }

  const millisecondPart =
    fractionalSecond.length > 0 ? `.${fractionalSecond.padEnd(3, '0')}` : '';
  const zonePart = zone ?? dateOffset;
  const normalizedValue = `${year}-${month}-${day}T${hour}:${minute}:${second}${millisecondPart}${zonePart}`;
  return Number.isNaN(Date.parse(normalizedValue)) ? null : normalizedValue;
}

function readValue(fieldValues: Map<string, string>, fieldName: string): string {
  return fieldValues.get(fieldName) ?? '';
}

function readRequiredText(
  fieldValues: Map<string, string>,
  fieldName: string,
  issues: CsvRowIssue[],
): string {
  const value = readValue(fieldValues, fieldName);
  if (value.length === 0) {
    issues.push({
      code: 'missing_value',
      field: fieldName,
      message: 'value is required',
    });
  }
  return value;
}

function readTimestamp(
  fieldValues: Map<string, string>,
  fieldName: string,
  dateOffset: string,
  issues: CsvRowIssue[],
): string {
  const rawValue = readValue(fieldValues, fieldName);
  const normalizedValue = normalizeFinanceTimestamp(rawValue, dateOffset);
  if (normalizedValue === null) {
    issues.push({
      code: 'invalid_timestamp',
      field: fieldName,
      message: 'invalid timestamp',
    });
    return '';
  }
  return normalizedValue;
}

function parseBooleanValue(rawValue: string): boolean | null {
  const normalizedValue = rawValue.trim().toLowerCase();
  if (['是', 'true', '1', 'y', 'yes'].includes(normalizedValue)) {
    return true;
  }
  if (['否', 'false', '0', 'n', 'no'].includes(normalizedValue)) {
    return false;
  }
  return null;
}

function readMoneyInput(
  fieldValues: Map<string, string>,
  documentMapping: CsvDocumentMapping,
  issues: CsvRowIssue[],
): MoneyInput | null {
  const currency = readValue(fieldValues, 'currency');
  let currencyIsValid = true;
  if (currency.length === 0) {
    issues.push({
      code: 'missing_currency',
      field: 'currency',
      message: 'currency is required',
    });
    currencyIsValid = false;
  } else if (!/^[A-Z]{3}$/.test(currency)) {
    issues.push({
      code: 'invalid_currency',
      field: 'currency',
      message: 'currency must be three uppercase letters',
    });
    currencyIsValid = false;
  }

  const rawAmount = readValue(fieldValues, 'amount_minor');
  const amountUnit = documentMapping.amountUnit ?? 'minor';
  const amountMinor =
    amountUnit === 'major'
      ? parseMajorAmountToMinor(rawAmount)
      : parseMinorAmount(rawAmount);
  let amountIsValid = true;
  if (amountMinor === null) {
    issues.push({
      code: 'invalid_amount',
      field: 'amount_minor',
      message: `invalid ${amountUnit} amount`,
    });
    amountIsValid = false;
  } else if (amountMinor < 0) {
    issues.push({
      code: 'amount_negative',
      field: 'amount_minor',
      message: `amount must not be negative: ${amountMinor}`,
    });
    amountIsValid = false;
  }

  const rawTaxIncluded = readValue(fieldValues, 'tax_included');
  let taxIncluded = true;
  if (rawTaxIncluded.length > 0) {
    const parsedTaxIncluded = parseBooleanValue(rawTaxIncluded);
    if (parsedTaxIncluded === null) {
      issues.push({
        code: 'invalid_boolean',
        field: 'tax_included',
        message: 'invalid boolean value',
      });
    } else {
      taxIncluded = parsedTaxIncluded;
    }
  }

  const rawTaxAmount = readValue(fieldValues, 'tax_amount_minor');
  let taxAmountMinor: number | undefined;
  if (rawTaxAmount.length > 0) {
    const parsedTaxAmount = parseMinorAmount(rawTaxAmount);
    if (parsedTaxAmount === null || parsedTaxAmount < 0) {
      issues.push({
        code: 'invalid_number',
        field: 'tax_amount_minor',
        message: 'tax amount must be a non-negative integer in minor units',
      });
    } else {
      taxAmountMinor = parsedTaxAmount;
    }
  }

  if (!amountIsValid || !currencyIsValid) {
    return null;
  }

  return {
    amount_minor: amountMinor ?? 0,
    currency,
    tax_included: taxIncluded,
    ...(taxAmountMinor === undefined ? {} : { tax_amount_minor: taxAmountMinor }),
  };
}

function splitListValue(rawValue: string, listDelimiter: string): string[] {
  if (rawValue.length === 0) {
    return [];
  }
  return rawValue
    .split(listDelimiter)
    .map(value => value.trim())
    .filter(value => value.length > 0);
}

function checkTimeOrder(
  startAt: string,
  endAt: string,
  startField: string,
  endField: string,
  issues: CsvRowIssue[],
): void {
  if (startAt.length === 0 || endAt.length === 0) {
    return;
  }
  if (Date.parse(startAt) > Date.parse(endAt)) {
    issues.push({
      code: 'time_order_invalid',
      field: endField,
      message: `${startField} must not be after ${endField}`,
    });
  }
}

function readApprovalChain(
  fieldValues: Map<string, string>,
  issues: CsvRowIssue[],
): ExpenseClaim['approval_chain'] {
  const rawValue = readValue(fieldValues, 'approval_chain');
  if (rawValue.length === 0) {
    return [];
  }
  try {
    const parsedValue: unknown = JSON.parse(rawValue);
    if (!Array.isArray(parsedValue)) {
      issues.push({
        code: 'invalid_json',
        field: 'approval_chain',
        message: 'approval_chain must be a JSON array',
      });
      return [];
    }
    return parsedValue as ExpenseClaim['approval_chain'];
  } catch {
    issues.push({
      code: 'invalid_json',
      field: 'approval_chain',
      message: 'approval_chain must be valid JSON',
    });
    return [];
  }
}

function buildExpenseClaim(
  fieldValues: Map<string, string>,
  documentMapping: CsvDocumentMapping,
  options: DocumentBuildOptions,
): RawExpenseClaim {
  const { issues, dateOffset, listDelimiter } = options;
  const amountInput = readMoneyInput(fieldValues, documentMapping, issues);
  const submittedAt = readTimestamp(fieldValues, 'submitted_at', dateOffset, issues);
  const expenseDate = readTimestamp(fieldValues, 'expense_date', dateOffset, issues);
  const invoiceNos = splitListValue(readValue(fieldValues, 'invoice_nos'), listDelimiter);
  if (invoiceNos.length === 0) {
    issues.push({
      code: 'missing_value',
      field: 'invoice_nos',
      message: 'at least one invoice number is required',
    });
  }

  const contractId = readValue(fieldValues, 'contract_id');
  const poId = readValue(fieldValues, 'po_id');
  const travelId = readValue(fieldValues, 'travel_id');

  return {
    claim_id: readRequiredText(fieldValues, 'claim_id', issues),
    employee_id: readRequiredText(fieldValues, 'employee_id', issues),
    project_id: readRequiredText(fieldValues, 'project_id', issues),
    cost_center: readRequiredText(fieldValues, 'cost_center', issues),
    amount: amountInput ?? { amount_minor: 0, currency: '', tax_included: true },
    submitted_at: submittedAt,
    expense_date: expenseDate,
    invoice_nos: invoiceNos,
    ...(contractId.length === 0 ? {} : { contract_id: contractId }),
    ...(poId.length === 0 ? {} : { po_id: poId }),
    ...(travelId.length === 0 ? {} : { travel_id: travelId }),
    approval_chain: readApprovalChain(fieldValues, issues),
  };
}

function buildInvoice(
  fieldValues: Map<string, string>,
  documentMapping: CsvDocumentMapping,
  options: DocumentBuildOptions,
): RawInvoice {
  const { issues, dateOffset } = options;
  const amountInput = readMoneyInput(fieldValues, documentMapping, issues);
  return {
    invoice_no: readRequiredText(fieldValues, 'invoice_no', issues),
    issuer_tax_id: readRequiredText(fieldValues, 'issuer_tax_id', issues),
    buyer_tax_id: readRequiredText(fieldValues, 'buyer_tax_id', issues),
    amount: amountInput ?? { amount_minor: 0, currency: '', tax_included: true },
    issued_at: readTimestamp(fieldValues, 'issued_at', dateOffset, issues),
    item_summary: readRequiredText(fieldValues, 'item_summary', issues),
  };
}

function buildContract(
  fieldValues: Map<string, string>,
  documentMapping: CsvDocumentMapping,
  options: DocumentBuildOptions,
): RawContract {
  const { issues, dateOffset } = options;
  const amountInput = readMoneyInput(fieldValues, documentMapping, issues);
  const effectiveFrom = readTimestamp(fieldValues, 'effective_from', dateOffset, issues);
  const effectiveTo = readTimestamp(fieldValues, 'effective_to', dateOffset, issues);
  checkTimeOrder(effectiveFrom, effectiveTo, 'effective_from', 'effective_to', issues);
  const projectId = readValue(fieldValues, 'project_id');

  return {
    contract_id: readRequiredText(fieldValues, 'contract_id', issues),
    supplier_id: readRequiredText(fieldValues, 'supplier_id', issues),
    ...(projectId.length === 0 ? {} : { project_id: projectId }),
    amount: amountInput ?? { amount_minor: 0, currency: '', tax_included: true },
    effective_from: effectiveFrom,
    effective_to: effectiveTo,
  };
}

function buildPurchaseOrder(
  fieldValues: Map<string, string>,
  documentMapping: CsvDocumentMapping,
  options: DocumentBuildOptions,
): RawPurchaseOrder {
  const { issues, dateOffset } = options;
  const amountInput = readMoneyInput(fieldValues, documentMapping, issues);
  return {
    po_id: readRequiredText(fieldValues, 'po_id', issues),
    supplier_id: readRequiredText(fieldValues, 'supplier_id', issues),
    project_id: readRequiredText(fieldValues, 'project_id', issues),
    amount: amountInput ?? { amount_minor: 0, currency: '', tax_included: true },
    ordered_at: readTimestamp(fieldValues, 'ordered_at', dateOffset, issues),
  };
}

function buildTravelRecord(
  fieldValues: Map<string, string>,
  documentMapping: CsvDocumentMapping,
  options: DocumentBuildOptions,
): RawTravelRecord {
  const { issues, dateOffset } = options;
  const amountInput = readMoneyInput(fieldValues, documentMapping, issues);
  const departedAt = readTimestamp(fieldValues, 'departed_at', dateOffset, issues);
  const returnedAt = readTimestamp(fieldValues, 'returned_at', dateOffset, issues);
  checkTimeOrder(departedAt, returnedAt, 'departed_at', 'returned_at', issues);
  const projectId = readValue(fieldValues, 'project_id');

  return {
    travel_id: readRequiredText(fieldValues, 'travel_id', issues),
    employee_id: readRequiredText(fieldValues, 'employee_id', issues),
    ...(projectId.length === 0 ? {} : { project_id: projectId }),
    destination: readRequiredText(fieldValues, 'destination', issues),
    departed_at: departedAt,
    returned_at: returnedAt,
    amount: amountInput ?? { amount_minor: 0, currency: '', tax_included: true },
  };
}

function buildPolicyClause(
  fieldValues: Map<string, string>,
  _documentMapping: CsvDocumentMapping,
  options: DocumentBuildOptions,
): RawPolicyClause {
  const { issues, dateOffset } = options;
  const effectiveFrom = readTimestamp(fieldValues, 'effective_from', dateOffset, issues);
  const effectiveTo = readTimestamp(fieldValues, 'effective_to', dateOffset, issues);
  checkTimeOrder(effectiveFrom, effectiveTo, 'effective_from', 'effective_to', issues);

  return {
    clause_id: readRequiredText(fieldValues, 'clause_id', issues),
    version: readRequiredText(fieldValues, 'version', issues),
    title: readRequiredText(fieldValues, 'title', issues),
    clause_text: readRequiredText(fieldValues, 'clause_text', issues),
    effective_from: effectiveFrom,
    effective_to: effectiveTo,
  };
}

function buildRawExpenseDocument(
  documentType: ExpenseDocumentType,
  fieldValues: Map<string, string>,
  documentMapping: CsvDocumentMapping,
  options: DocumentBuildOptions,
): RawExpenseDocument {
  switch (documentType) {
    case 'claims':
      return buildExpenseClaim(fieldValues, documentMapping, options);
    case 'invoices':
      return buildInvoice(fieldValues, documentMapping, options);
    case 'contracts':
      return buildContract(fieldValues, documentMapping, options);
    case 'purchase_orders':
      return buildPurchaseOrder(fieldValues, documentMapping, options);
    case 'travels':
      return buildTravelRecord(fieldValues, documentMapping, options);
    case 'policies':
      return buildPolicyClause(fieldValues, documentMapping, options);
  }
}

function buildCsvSourceRef(
  documentType: ExpenseDocumentType,
  identityKey: string,
  sourceTimestamp: string,
  retrievedAt: string,
): SourceRef {
  return {
    source_id: `csv:${documentType}:${identityKey}`,
    source_system: DOCUMENT_DEFINITIONS[documentType].sourceSystem,
    retrieved_at: retrievedAt,
    source_timestamp: sourceTimestamp,
    identity_key: identityKey,
    retrieval_status: 'ok',
  };
}

export function normalizeCsvDocument(
  options: NormalizeCsvDocumentOptions,
): CsvDocumentImportResult {
  const { documentType, documentMapping, csvText, listDelimiter, dateOffset, retrievedAt } =
    options;
  const definition = DOCUMENT_DEFINITIONS[documentType];
  const parsedCsv = parseCsvText(csvText);
  const headerIndexByColumn = new Map<string, number>();
  parsedCsv.headers.forEach((header, index) => {
    const trimmedHeader = header.trim();
    if (!headerIndexByColumn.has(trimmedHeader)) {
      headerIndexByColumn.set(trimmedHeader, index);
    }
  });

  const missingColumns: CsvMissingColumn[] = [];
  for (const requiredField of definition.requiredFields) {
    const columnName = documentMapping.columns[requiredField] ?? '';
    if (columnName.length === 0 || !headerIndexByColumn.has(columnName)) {
      missingColumns.push({ field: requiredField, column: columnName });
    }
  }

  const badRows: CsvBadRow[] = [];
  if (missingColumns.length > 0) {
    for (const record of parsedCsv.records) {
      badRows.push({
        document_type: documentType,
        file: documentMapping.file,
        row_number: record.rowNumber,
        reasons: missingColumns.map(missingColumn => ({
          code: 'missing_column' as const,
          field: missingColumn.field,
          message: `column not found: ${missingColumn.column}`,
        })),
      });
    }

    return {
      document_type: documentType,
      file_path: documentMapping.file,
      file_found: true,
      header_row_number: parsedCsv.headerRowNumber,
      headers: parsedCsv.headers,
      missing_columns: missingColumns,
      total_rows: parsedCsv.records.length,
      documents: [],
      bad_rows: badRows,
    };
  }

  const documents: NormalizedExpenseDocument[] = [];
  const seenIdentityKeys = new Set<string>();

  for (const record of parsedCsv.records) {
    const issues: CsvRowIssue[] = [];

    if (record.unclosedQuote) {
      issues.push({
        code: 'unclosed_quote',
        field: '',
        message: 'quoted field is not closed before the end of the file',
      });
    }

    if (record.values.length > parsedCsv.headers.length) {
      issues.push({
        code: 'column_count_mismatch',
        field: '',
        message: `expected ${parsedCsv.headers.length} columns, received ${record.values.length}`,
      });
    }

    if (issues.length > 0) {
      badRows.push({
        document_type: documentType,
        file: documentMapping.file,
        row_number: record.rowNumber,
        reasons: issues,
      });
      continue;
    }

    const fieldValues = new Map<string, string>();
    for (const [fieldName, columnName] of Object.entries(documentMapping.columns)) {
      const columnIndex = headerIndexByColumn.get(columnName);
      if (columnIndex === undefined) {
        continue;
      }
      fieldValues.set(fieldName, (record.values[columnIndex] ?? '').trim());
    }

    const rawDocument = buildRawExpenseDocument(documentType, fieldValues, documentMapping, {
      issues,
      dateOffset,
      listDelimiter,
    });

    if (issues.length > 0) {
      badRows.push({
        document_type: documentType,
        file: documentMapping.file,
        row_number: record.rowNumber,
        reasons: issues,
      });
      continue;
    }

    const rawRecord = rawDocument as unknown as Record<string, unknown>;
    const identityKey = String(rawRecord[definition.identityField] ?? '');
    const sourceTimestamp = String(rawRecord[definition.sourceTimestampField] ?? '');
    const documentWithSourceRef = {
      ...rawRecord,
      source_ref: buildCsvSourceRef(
        documentType,
        identityKey,
        sourceTimestamp,
        retrievedAt,
      ),
    };
    const parsedDocument = definition.schema.safeParse(documentWithSourceRef);

    if (!parsedDocument.success) {
      const schemaIssues: CsvRowIssue[] = parsedDocument.error.issues.map(schemaIssue => ({
        code: 'schema_invalid',
        field: schemaIssue.path.join('.'),
        message: schemaIssue.message,
      }));
      badRows.push({
        document_type: documentType,
        file: documentMapping.file,
        row_number: record.rowNumber,
        reasons: schemaIssues,
      });
      continue;
    }

    if (seenIdentityKeys.has(identityKey)) {
      badRows.push({
        document_type: documentType,
        file: documentMapping.file,
        row_number: record.rowNumber,
        reasons: [
          {
            code: 'duplicate_primary_key',
            field: definition.identityField,
            message: `duplicate primary key: ${identityKey}`,
          },
        ],
      });
      continue;
    }

    seenIdentityKeys.add(identityKey);
    documents.push(parsedDocument.data as NormalizedExpenseDocument);
  }

  return {
    document_type: documentType,
    file_path: documentMapping.file,
    file_found: true,
    header_row_number: parsedCsv.headerRowNumber,
    headers: parsedCsv.headers,
    missing_columns: [],
    total_rows: parsedCsv.records.length,
    documents,
    bad_rows: badRows,
  };
}

function collectIdentityValues(
  documentResults: CsvDocumentImportResult[],
  documentType: ExpenseDocumentType,
  identityField: string,
): Set<string> {
  const identityValues = new Set<string>();
  const documentResult = documentResults.find(result => result.document_type === documentType);
  if (!documentResult) {
    return identityValues;
  }

  for (const document of documentResult.documents) {
    const record = document as unknown as Record<string, unknown>;
    const identityValue = record[identityField];
    if (typeof identityValue === 'string' && identityValue.length > 0) {
      identityValues.add(identityValue);
    }
  }

  return identityValues;
}

export function collectCrossReferenceErrors(
  documentResults: CsvDocumentImportResult[],
): CrossReferenceError[] {
  const invoiceNumbers = collectIdentityValues(documentResults, 'invoices', 'invoice_no');
  const contractIds = collectIdentityValues(documentResults, 'contracts', 'contract_id');
  const purchaseOrderIds = collectIdentityValues(documentResults, 'purchase_orders', 'po_id');
  const travelIds = collectIdentityValues(documentResults, 'travels', 'travel_id');

  const claimResult = documentResults.find(result => result.document_type === 'claims');
  if (!claimResult) {
    return [];
  }

  const crossReferenceErrors: CrossReferenceError[] = [];
  for (const document of claimResult.documents) {
    const claim = document as ExpenseClaim;
    for (const invoiceNo of claim.invoice_nos) {
      if (!invoiceNumbers.has(invoiceNo)) {
        crossReferenceErrors.push({
          document_type: 'claims',
          document_id: claim.claim_id,
          field: 'invoice_nos',
          missing_id: invoiceNo,
        });
      }
    }
    if (claim.contract_id !== undefined && !contractIds.has(claim.contract_id)) {
      crossReferenceErrors.push({
        document_type: 'claims',
        document_id: claim.claim_id,
        field: 'contract_id',
        missing_id: claim.contract_id,
      });
    }
    if (claim.po_id !== undefined && !purchaseOrderIds.has(claim.po_id)) {
      crossReferenceErrors.push({
        document_type: 'claims',
        document_id: claim.claim_id,
        field: 'po_id',
        missing_id: claim.po_id,
      });
    }
    if (claim.travel_id !== undefined && !travelIds.has(claim.travel_id)) {
      crossReferenceErrors.push({
        document_type: 'claims',
        document_id: claim.claim_id,
        field: 'travel_id',
        missing_id: claim.travel_id,
      });
    }
  }

  return crossReferenceErrors;
}

export function importCsvExpenseData(
  options: CsvExpenseImportOptions,
): CsvExpenseImportResult {
  const retrievedAt = options.readCurrentTime().toISOString();
  const documentResults: CsvDocumentImportResult[] = [];
  const missingFiles: string[] = [];

  for (const documentType of EXPENSE_DOCUMENT_TYPES) {
    const documentMapping = options.mapping[documentType];
    assertSafeRelativeFileName(documentMapping.file, 'source file');
    const filePath = join(options.sourceDirectoryPath, documentMapping.file);
    assertPathWithinBase(filePath, options.sourceDirectoryPath, 'source file');
    const csvText = options.readTextFile(filePath);

    if (csvText === null) {
      missingFiles.push(documentMapping.file);
      documentResults.push({
        document_type: documentType,
        file_path: filePath,
        file_found: false,
        header_row_number: 0,
        headers: [],
        missing_columns: [],
        total_rows: 0,
        documents: [],
        bad_rows: [],
      });
      continue;
    }

    const documentResult = normalizeCsvDocument({
      documentType,
      documentMapping,
      csvText,
      listDelimiter: options.mapping.listDelimiter,
      dateOffset: options.mapping.dateOffset,
      retrievedAt,
    });
    documentResults.push({ ...documentResult, file_path: filePath });
  }

  const totalRows = documentResults.reduce(
    (total, documentResult) => total + documentResult.total_rows,
    0,
  );
  const successCount = documentResults.reduce(
    (total, documentResult) => total + documentResult.documents.length,
    0,
  );
  const badRowCount = documentResults.reduce(
    (total, documentResult) => total + documentResult.bad_rows.length,
    0,
  );

  return {
    document_results: documentResults,
    cross_reference_errors: collectCrossReferenceErrors(documentResults),
    total_rows: totalRows,
    success_count: successCount,
    bad_row_count: badRowCount,
    missing_files: missingFiles,
  };
}
