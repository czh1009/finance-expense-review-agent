import { describe, expect, it } from 'bun:test';
import { basename } from 'node:path';
import {
  collectCrossReferenceErrors,
  importCsvExpenseData,
  normalizeCsvDocument,
  normalizeFinanceTimestamp,
  parseCsvText,
  parseMajorAmountToMinor,
  parseMinorAmount,
  parseSourceMapping,
} from '../connectors/csv-connector.ts';
import type {
  CsvSourceMapping,
  ExpenseDocumentType,
  NormalizedExpenseDocument,
} from '../connectors/csv-connector.ts';
import type { ExpenseClaim } from '../schema/claim.ts';
import type { Contract } from '../schema/contract.ts';
import type { Invoice } from '../schema/invoice.ts';
import type { PolicyClause } from '../schema/policy.ts';
import type { TravelRecord } from '../schema/travel.ts';

const fixedRetrievedAt = '2026-11-29T08:00:00.000Z';

const testMapping: CsvSourceMapping = {
  version: 2,
  listDelimiter: ';',
  dateOffset: '+08:00',
  claims: {
    file: 'claims.csv',
    amountUnit: 'major',
    columns: {
      claim_id: 'claim_id',
      employee_id: 'employee_id',
      project_id: 'project_id',
      cost_center: 'cost_center',
      amount_minor: 'amount',
      currency: 'currency',
      tax_included: 'tax_included',
      tax_amount_minor: 'tax_amount',
      submitted_at: 'submitted_at',
      expense_date: 'expense_date',
      invoice_nos: 'invoice_nos',
      contract_id: 'contract_id',
      po_id: 'po_id',
      travel_id: 'travel_id',
      approval_chain: 'approval_chain',
    },
  },
  invoices: {
    file: 'invoices.csv',
    amountUnit: 'minor',
    columns: {
      invoice_no: 'invoice_no',
      issuer_tax_id: 'issuer_tax_id',
      buyer_tax_id: 'buyer_tax_id',
      amount_minor: 'amount',
      currency: 'currency',
      tax_included: 'tax_included',
      tax_amount_minor: 'tax_amount',
      issued_at: 'issued_at',
      item_summary: 'item_summary',
    },
  },
  contracts: {
    file: 'contracts.csv',
    amountUnit: 'major',
    columns: {
      contract_id: 'contract_id',
      project_id: 'project_id',
      supplier_id: 'supplier_id',
      amount_minor: 'amount',
      currency: 'currency',
      effective_from: 'effective_from',
      effective_to: 'effective_to',
    },
  },
  purchase_orders: {
    file: 'purchase-orders.csv',
    amountUnit: 'major',
    columns: {
      po_id: 'po_id',
      project_id: 'project_id',
      supplier_id: 'supplier_id',
      amount_minor: 'amount',
      currency: 'currency',
      ordered_at: 'ordered_at',
    },
  },
  travels: {
    file: 'travels.csv',
    amountUnit: 'major',
    columns: {
      travel_id: 'travel_id',
      employee_id: 'employee_id',
      project_id: 'project_id',
      destination: 'destination',
      departed_at: 'departed_at',
      returned_at: 'returned_at',
      amount_minor: 'amount',
      currency: 'currency',
    },
  },
  policies: {
    file: 'policies.csv',
    columns: {
      clause_id: 'clause_id',
      version: 'version',
      title: 'title',
      clause_text: 'clause_text',
      effective_from: 'effective_from',
      effective_to: 'effective_to',
    },
  },
};

function normalizeDocument(
  documentType: ExpenseDocumentType,
  csvText: string,
): ReturnType<typeof normalizeCsvDocument> {
  return normalizeCsvDocument({
    documentType,
    documentMapping: testMapping[documentType],
    csvText,
    listDelimiter: testMapping.listDelimiter,
    dateOffset: testMapping.dateOffset,
    retrievedAt: fixedRetrievedAt,
  });
}

function getDocuments<T extends NormalizedExpenseDocument>(
  documents: NormalizedExpenseDocument[],
): T[] {
  return documents as T[];
}

describe('parseCsvText', () => {
  it('handles BOM, CRLF, quoted commas, escaped quotes and blank lines', () => {
    const parsedCsv = parseCsvText(
      '\uFEFFname,amount,note\r\nAlice,100,"hello, world"\r\n\r\nBob,200,"say ""hi"""\r\n',
    );

    expect(parsedCsv.headerRowNumber).toBe(1);
    expect(parsedCsv.headers).toEqual(['name', 'amount', 'note']);
    expect(parsedCsv.records).toHaveLength(2);
    expect(parsedCsv.records[0]).toMatchObject({
      rowNumber: 2,
      values: ['Alice', '100', 'hello, world'],
      unclosedQuote: false,
    });
    expect(parsedCsv.records[1]?.rowNumber).toBe(4);
    expect(parsedCsv.records[1]?.values).toEqual(['Bob', '200', 'say "hi"']);
  });

  it('keeps the start line number for quoted multi-line values', () => {
    const parsedCsv = parseCsvText('a,b\n"line1\nline2",2\n');

    expect(parsedCsv.records).toHaveLength(1);
    expect(parsedCsv.records[0]?.rowNumber).toBe(2);
    expect(parsedCsv.records[0]?.values).toEqual(['line1\nline2', '2']);
  });

  it('marks an unclosed quoted field', () => {
    const parsedCsv = parseCsvText('a,b\n"open,2\n');

    expect(parsedCsv.records).toHaveLength(1);
    expect(parsedCsv.records[0]?.rowNumber).toBe(2);
    expect(parsedCsv.records[0]?.unclosedQuote).toBe(true);
  });
});

describe('amount normalization', () => {
  it('converts major units to minor units without floating point drift', () => {
    expect(parseMajorAmountToMinor('1200')).toBe(120000);
    expect(parseMajorAmountToMinor('1200.5')).toBe(120050);
    expect(parseMajorAmountToMinor('1200.50')).toBe(120050);
    expect(parseMajorAmountToMinor('1,200.50')).toBe(120050);
    expect(parseMajorAmountToMinor('￥1,200.50')).toBe(120050);
    expect(parseMajorAmountToMinor('0.01')).toBe(1);
    expect(parseMajorAmountToMinor('-1.00')).toBe(-100);
    expect(parseMajorAmountToMinor('0.1')).toBe(10);
  });

  it('rejects invalid major unit values', () => {
    expect(parseMajorAmountToMinor('1.234')).toBeNull();
    expect(parseMajorAmountToMinor('1200.')).toBeNull();
    expect(parseMajorAmountToMinor('abc')).toBeNull();
    expect(parseMajorAmountToMinor('')).toBeNull();
    expect(parseMajorAmountToMinor('  ')).toBeNull();
  });

  it('parses minor unit values as integers', () => {
    expect(parseMinorAmount('120050')).toBe(120050);
    expect(parseMinorAmount('120,050')).toBe(120050);
    expect(parseMinorAmount('-100')).toBe(-100);
    expect(parseMinorAmount('120.50')).toBeNull();
    expect(parseMinorAmount('abc')).toBeNull();
  });
});

describe('timestamp normalization', () => {
  it('normalizes date-only input with the configured offset', () => {
    expect(normalizeFinanceTimestamp('2026-03-01')).toBe('2026-03-01T00:00:00+08:00');
    expect(normalizeFinanceTimestamp('2026/03/01')).toBe('2026-03-01T00:00:00+08:00');
    expect(normalizeFinanceTimestamp('2026/03/01', '-05:00')).toBe(
      '2026-03-01T00:00:00-05:00',
    );
  });

  it('keeps ISO8601 input with an explicit offset', () => {
    expect(normalizeFinanceTimestamp('2026-03-01T10:20:30+08:00')).toBe(
      '2026-03-01T10:20:30+08:00',
    );
    expect(normalizeFinanceTimestamp('2026-03-01T10:20:30Z')).toBe('2026-03-01T10:20:30Z');
    expect(normalizeFinanceTimestamp('2026-03-01T10:20:30.500+08:00')).toBe(
      '2026-03-01T10:20:30.500+08:00',
    );
  });

  it('adds the configured offset to local date-time input', () => {
    expect(normalizeFinanceTimestamp('2026-03-01 10:20:30')).toBe(
      '2026-03-01T10:20:30+08:00',
    );
    expect(normalizeFinanceTimestamp('2026/03/01 10:20')).toBe(
      '2026-03-01T10:20:00+08:00',
    );
  });

  it('rejects invalid calendar dates and unknown formats', () => {
    expect(normalizeFinanceTimestamp('2026-02-30')).toBeNull();
    expect(normalizeFinanceTimestamp('2026-13-01')).toBeNull();
    expect(normalizeFinanceTimestamp('2026-03-01T24:00:00+08:00')).toBeNull();
    expect(normalizeFinanceTimestamp('not-a-date')).toBeNull();
    expect(normalizeFinanceTimestamp('')).toBeNull();
  });
});

describe('normalizeCsvDocument', () => {
  it('normalizes a claim with major unit amount and slash separated dates', () => {
    const documentResult = normalizeDocument(
      'claims',
      [
        'claim_id,employee_id,project_id,cost_center,amount,currency,tax_included,tax_amount,submitted_at,expense_date,invoice_nos,contract_id,po_id,travel_id,approval_chain',
        'CLM-1,E1,P1,CC1,1200.50,CNY,是,0,2026/03/05 10:00:00,2026-03-01,INV-1;INV-2,CT-1,PO-1,TR-1,',
      ].join('\n'),
    );

    expect(documentResult.bad_rows).toEqual([]);
    expect(documentResult.documents).toHaveLength(1);

    const claim = getDocuments<ExpenseClaim>(documentResult.documents)[0];
    expect(claim?.claim_id).toBe('CLM-1');
    expect(claim?.amount).toEqual({
      amount_minor: 120050,
      currency: 'CNY',
      tax_included: true,
      tax_amount_minor: 0,
    });
    expect(claim?.submitted_at).toBe('2026-03-05T10:00:00+08:00');
    expect(claim?.expense_date).toBe('2026-03-01T00:00:00+08:00');
    expect(claim?.invoice_nos).toEqual(['INV-1', 'INV-2']);
    expect(claim?.contract_id).toBe('CT-1');
    expect(claim?.po_id).toBe('PO-1');
    expect(claim?.travel_id).toBe('TR-1');
    expect(claim?.approval_chain).toEqual([]);
    expect(claim?.source_ref).toEqual({
      source_id: 'csv:claims:CLM-1',
      source_system: 'claim',
      retrieved_at: fixedRetrievedAt,
      source_timestamp: '2026-03-05T10:00:00+08:00',
      identity_key: 'CLM-1',
      retrieval_status: 'ok',
    });
  });

  it('reports duplicate keys, negative amounts, missing currency and invalid dates', () => {
    const documentResult = normalizeDocument(
      'claims',
      [
        'claim_id,employee_id,project_id,cost_center,amount,currency,tax_included,tax_amount,submitted_at,expense_date,invoice_nos',
        'CLM-1,E1,P1,CC1,100,CNY,是,0,2026-03-05,2026-03-01,INV-1',
        'CLM-1,E2,P2,CC2,200,CNY,是,0,2026-03-06,2026-03-02,INV-2',
        'CLM-3,E3,P3,CC3,-5,CNY,是,0,2026-03-07,2026-03-03,INV-3',
        'CLM-4,E4,P4,CC4,10,,是,0,2026-03-08,2026-03-04,INV-4',
        'CLM-5,E5,P5,CC5,10,CNY,是,0,2026-02-30,2026-03-05,INV-5',
      ].join('\n'),
    );

    expect(documentResult.total_rows).toBe(5);
    expect(documentResult.documents).toHaveLength(1);
    expect(documentResult.bad_rows.map(badRow => badRow.row_number)).toEqual([3, 4, 5, 6]);
    expect(documentResult.bad_rows.map(badRow => badRow.reasons[0]?.code)).toEqual([
      'duplicate_primary_key',
      'amount_negative',
      'missing_currency',
      'invalid_timestamp',
    ]);
  });

  it('reports rows with more values than headers', () => {
    const documentResult = normalizeDocument(
      'invoices',
      [
        'invoice_no,issuer_tax_id,buyer_tax_id,amount,currency,issued_at,item_summary',
        'INV-1,ISSUER,BUYER,100,CNY,2026-03-01,item,extra',
      ].join('\n'),
    );

    expect(documentResult.bad_rows).toHaveLength(1);
    expect(documentResult.bad_rows[0]?.row_number).toBe(2);
    expect(documentResult.bad_rows[0]?.reasons[0]?.code).toBe('column_count_mismatch');
  });

  it('reports missing required columns for every row', () => {
    const documentResult = normalizeDocument(
      'contracts',
      ['contract_id,supplier_id,amount,currency,effective_from', 'CT-1,SUP-1,100,CNY,2026-01-01'].join(
        '\n',
      ),
    );

    expect(documentResult.missing_columns).toEqual([
      { field: 'effective_to', column: 'effective_to' },
    ]);
    expect(documentResult.documents).toEqual([]);
    expect(documentResult.bad_rows).toHaveLength(1);
    expect(documentResult.bad_rows[0]?.reasons[0]?.code).toBe('missing_column');
  });

  it('reports inverted travel windows', () => {
    const documentResult = normalizeDocument(
      'travels',
      [
        'travel_id,employee_id,project_id,destination,departed_at,returned_at,amount,currency',
        'TR-1,E1,P1,Shenzhen,2026-03-05,2026-03-01,100.00,CNY',
      ].join('\n'),
    );

    expect(documentResult.bad_rows).toHaveLength(1);
    expect(documentResult.bad_rows[0]?.reasons[0]?.code).toBe('time_order_invalid');
  });

  it('normalizes policy clauses with the erp source system', () => {
    const documentResult = normalizeDocument(
      'policies',
      [
        'clause_id,version,title,clause_text,effective_from,effective_to',
        'POL-1,v1.0,Travel limit,One night up to 800 CNY.,2026-01-01,2026-12-31',
      ].join('\n'),
    );

    expect(documentResult.bad_rows).toEqual([]);
    const policyClause = getDocuments<PolicyClause>(documentResult.documents)[0];
    expect(policyClause?.clause_id).toBe('POL-1');
    expect(policyClause?.effective_from).toBe('2026-01-01T00:00:00+08:00');
    expect(policyClause?.source_ref.source_system).toBe('erp');
  });

  it('normalizes invoices, contracts and travel records', () => {
    const invoiceResult = normalizeDocument(
      'invoices',
      [
        'invoice_no,issuer_tax_id,buyer_tax_id,amount,currency,issued_at,item_summary',
        'INV-1,ISSUER,BUYER,120050,CNY,2026-03-01,Office supplies',
      ].join('\n'),
    );
    const invoice = getDocuments<Invoice>(invoiceResult.documents)[0];
    expect(invoice?.amount.amount_minor).toBe(120050);
    expect(invoice?.issued_at).toBe('2026-03-01T00:00:00+08:00');

    const contractResult = normalizeDocument(
      'contracts',
      [
        'contract_id,project_id,supplier_id,amount,currency,effective_from,effective_to',
        'CT-1,P1,SUP-1,1200.50,CNY,2026-01-01,2026-12-31',
      ].join('\n'),
    );
    const contract = getDocuments<Contract>(contractResult.documents)[0];
    expect(contract?.supplier_id).toBe('SUP-1');
    expect(contract?.amount.amount_minor).toBe(120050);

    const travelResult = normalizeDocument(
      'travels',
      [
        'travel_id,employee_id,project_id,destination,departed_at,returned_at,amount,currency',
        'TR-1,E1,P1,Shanghai,2026-03-02,2026-03-03,860.00,CNY',
      ].join('\n'),
    );
    const travel = getDocuments<TravelRecord>(travelResult.documents)[0];
    expect(travel?.departed_at).toBe('2026-03-02T00:00:00+08:00');
    expect(travel?.returned_at).toBe('2026-03-03T00:00:00+08:00');
    expect(travel?.amount.amount_minor).toBe(86000);
  });
});

describe('parseSourceMapping', () => {
  it('defaults listDelimiter and dateOffset and accepts all six documents', () => {
    const parsedMapping = parseSourceMapping({
      version: 2,
      claims: testMapping.claims,
      invoices: testMapping.invoices,
      contracts: testMapping.contracts,
      purchase_orders: testMapping.purchase_orders,
      travels: testMapping.travels,
      policies: testMapping.policies,
    });

    expect(parsedMapping.listDelimiter).toBe(';');
    expect(parsedMapping.dateOffset).toBe('+08:00');
    expect(Object.keys(parsedMapping)).toEqual(
      expect.arrayContaining(['claims', 'invoices', 'contracts', 'purchase_orders', 'travels', 'policies']),
    );
  });

  it('rejects a mapping without a required column', () => {
    const invalidMapping = structuredClone(testMapping) as unknown as Record<string, unknown>;
    const claimsMapping = invalidMapping.claims as { columns: Record<string, string> };
    delete claimsMapping.columns.cost_center;

    expect(() => parseSourceMapping(invalidMapping)).toThrow(
      'claims.columns is missing cost_center',
    );
  });

  it('rejects a mapping without an amount unit', () => {
    const invalidMapping = structuredClone(testMapping) as unknown as Record<string, unknown>;
    delete (invalidMapping.contracts as Record<string, unknown>).amountUnit;

    expect(() => parseSourceMapping(invalidMapping)).toThrow(
      'contracts.amountUnit must be major or minor',
    );
  });
});

describe('importCsvExpenseData', () => {
  const csvTexts: Record<string, string> = {
    'claims.csv': [
      'claim_id,employee_id,project_id,cost_center,amount,currency,tax_included,tax_amount,submitted_at,expense_date,invoice_nos,contract_id,po_id,travel_id,approval_chain',
      'CLM-1,E1,P1,CC1,100,CNY,是,0,2026-03-01,2026-03-01,INV-1,CT-9,PO-9,TR-9,',
    ].join('\n'),
    'invoices.csv': [
      'invoice_no,issuer_tax_id,buyer_tax_id,amount,currency,issued_at,item_summary',
      'INV-1,ISSUER,BUYER,10000,CNY,2026-03-01,Office supplies',
    ].join('\n'),
    'contracts.csv': 'contract_id,project_id,supplier_id,amount,currency,effective_from,effective_to\n',
    'purchase-orders.csv': 'po_id,project_id,supplier_id,amount,currency,ordered_at\n',
    'travels.csv':
      'travel_id,employee_id,project_id,destination,departed_at,returned_at,amount,currency\n',
    'policies.csv': 'clause_id,version,title,clause_text,effective_from,effective_to\n',
  };

  it('imports all six document types and reports missing cross references', () => {
    const importResult = importCsvExpenseData({
      sourceDirectoryPath: 'C:\\exports',
      mapping: testMapping,
      readTextFile: filePath => csvTexts[basename(filePath)] ?? null,
      readCurrentTime: () => new Date(fixedRetrievedAt),
    });

    expect(importResult.missing_files).toEqual([]);
    expect(importResult.total_rows).toBe(2);
    expect(importResult.success_count).toBe(2);
    expect(importResult.bad_row_count).toBe(0);
    expect(importResult.document_results).toHaveLength(6);
    expect(importResult.cross_reference_errors).toEqual([
      {
        document_type: 'claims',
        document_id: 'CLM-1',
        field: 'contract_id',
        missing_id: 'CT-9',
      },
      {
        document_type: 'claims',
        document_id: 'CLM-1',
        field: 'po_id',
        missing_id: 'PO-9',
      },
      {
        document_type: 'claims',
        document_id: 'CLM-1',
        field: 'travel_id',
        missing_id: 'TR-9',
      },
    ]);
  });

  it('reports missing files', () => {
    const importResult = importCsvExpenseData({
      sourceDirectoryPath: 'C:\\exports',
      mapping: testMapping,
      readTextFile: filePath =>
        basename(filePath) === 'claims.csv' ? csvTexts['claims.csv'] : null,
      readCurrentTime: () => new Date(fixedRetrievedAt),
    });

    expect(importResult.missing_files).toEqual([
      'invoices.csv',
      'contracts.csv',
      'purchase-orders.csv',
      'travels.csv',
      'policies.csv',
    ]);
  });

  it('collects cross reference errors directly', () => {
    const claimResult = normalizeDocument(
      'claims',
      [
        'claim_id,employee_id,project_id,cost_center,amount,currency,tax_included,tax_amount,submitted_at,expense_date,invoice_nos',
        'CLM-1,E1,P1,CC1,100,CNY,是,0,2026-03-01,2026-03-01,INV-404',
      ].join('\n'),
    );

    expect(collectCrossReferenceErrors([claimResult])).toEqual([
      {
        document_type: 'claims',
        document_id: 'CLM-1',
        field: 'invoice_nos',
        missing_id: 'INV-404',
      },
    ]);
  });
});
