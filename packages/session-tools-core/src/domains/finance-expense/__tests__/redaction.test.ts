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
import type { ToolResult } from '../../../types.ts';
import { handleExpenseCheckClaim } from '../../../handlers/finance/check-claim.ts';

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

function readStructuredResult(toolResult: ToolResult): Record<string, unknown> {
  return toolResult.structuredContent as Record<string, unknown>;
}

beforeEach(() => {
  workspacePath = mkdtempSync(join(tmpdir(), 'finance-redaction-'));
});

afterEach(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

describe('review trace redaction', () => {
  it('masks tax, approver, supplier and source identifiers before writing', async () => {
    const checkResult = await handleExpenseCheckClaim(buildContext(), { claimId: 'CLM-0001' });
    const reviewId = readStructuredResult(checkResult).review_id as string;
    const traceFilePath = join(
      workspacePath,
      'data',
      'finance',
      'reviews',
      `${reviewId}.json`,
    );
    const rawTrace = readFileSync(traceFilePath, 'utf8');
    const parsedTrace = JSON.parse(rawTrace);

    expect(rawTrace).not.toContain('TAX-SUP-001');
    expect(rawTrace).not.toContain('TAX-BUY-001');
    expect(rawTrace).not.toContain('EMP-2001');
    expect(rawTrace).not.toContain('EMP-3001');
    expect(rawTrace).not.toContain('SUP-001');
    expect(rawTrace).not.toContain('fixture:claim:CLM-0001');
    expect(rawTrace).toContain('***');

    expect(parsedTrace.input_snapshot.claim.employee_id).toBe('EMP-1001');
    expect(parsedTrace.input_snapshot.claim.approval_chain[0].approver_id).toBe('EMP***01');
    expect(parsedTrace.input_snapshot.invoices[0].buyer_tax_id).toBe('TAX***01');
    expect(parsedTrace.input_snapshot.contract.supplier_id).toBe('SUP***01');
    expect(parsedTrace.input_snapshot.claim.source_ref.source_id).toContain('***');
  });
});
