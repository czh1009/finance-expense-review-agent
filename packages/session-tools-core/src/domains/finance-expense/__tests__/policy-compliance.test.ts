import { afterAll, describe, expect, it } from 'bun:test';
import {
  existsSync,
  mkdirSync,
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
import { SESSION_TOOL_DEFS } from '../../../tool-defs.ts';
import { handleExpenseCheckPolicy } from '../../../handlers/finance/check-policy.ts';
import {
  checkPolicyCompliance,
  deriveRequiredPolicyTags,
} from '../review/policy-compliance.ts';
import type { ExpenseClaim } from '../schema/claim.ts';

const fixedCurrentTime = new Date('2026-11-29T00:00:00Z');
const temporaryDirectoryPath = mkdtempSync(join(tmpdir(), 'finance-policy-compliance-'));
const emptyPoliciesDirectoryPath = join(temporaryDirectoryPath, 'empty');
const expiredPoliciesDirectoryPath = join(temporaryDirectoryPath, 'expired');

mkdirSync(emptyPoliciesDirectoryPath, { recursive: true });
mkdirSync(expiredPoliciesDirectoryPath, { recursive: true });
writeFileSync(
  join(expiredPoliciesDirectoryPath, 'travel-expired.md'),
  `---
clause_id: POL-TRAVEL-EXPIRED
version: 2024.1
title: 差旅住宿历史标准
tags: [travel, accommodation]
effective_from: 2024-01-01T00:00:00+08:00
effective_to: 2024-12-31T23:59:59+08:00
---

一线城市住宿标准为每晚六百元。
`,
  'utf8',
);

const contractClaim = {
  claim_id: 'CLM-0001',
  employee_id: 'EMP-1001',
  project_id: 'PRJ-ALPHA',
  cost_center: 'CC-RD-01',
  amount: { amount_minor: 128000, currency: 'CNY', tax_included: true },
  submitted_at: '2026-03-10T09:30:00+08:00',
  expense_date: '2026-03-05T14:00:00+08:00',
  invoice_nos: ['INV-0001'],
  contract_id: 'CT-0001',
  approval_chain: [],
} as unknown as ExpenseClaim;

const travelClaim = {
  claim_id: 'CLM-0003',
  employee_id: 'EMP-1001',
  project_id: 'PRJ-ALPHA',
  cost_center: 'CC-RD-01',
  amount: { amount_minor: 320000, currency: 'CNY', tax_included: true },
  submitted_at: '2026-03-21T09:00:00+08:00',
  expense_date: '2026-03-18T09:00:00+08:00',
  invoice_nos: ['INV-0004'],
  travel_id: 'TR-0001',
  approval_chain: [],
} as unknown as ExpenseClaim;

afterAll(() => {
  rmSync(temporaryDirectoryPath, { recursive: true, force: true });
});

describe('policy compliance check', () => {
  it('derives invoice, contract, project and budget tags from a contract claim', () => {
    const requiredTags = deriveRequiredPolicyTags(contractClaim);

    expect(requiredTags).toContain('invoice');
    expect(requiredTags).toContain('contract');
    expect(requiredTags).toContain('project');
    expect(requiredTags).toContain('budget');
  });

  it('passes when every required tag has a current clause', () => {
    const complianceResult = checkPolicyCompliance(
      contractClaim,
      undefined,
      () => fixedCurrentTime,
    );

    expect(complianceResult.status).toBe('pass');
    expect(complianceResult.missing_tags).toEqual([]);
    expect(complianceResult.expired_tags).toEqual([]);
    expect(complianceResult.citations.length).toBeGreaterThan(0);
    for (const citation of complianceResult.citations) {
      expect(citation.status).toBe('current');
      expect(citation.citation.effective_from.length).toBeGreaterThan(0);
    }
  });

  it('passes for a travel claim with current accommodation policy', () => {
    const complianceResult = checkPolicyCompliance(
      travelClaim,
      undefined,
      () => fixedCurrentTime,
    );

    expect(complianceResult.status).toBe('pass');
    expect(complianceResult.required_tags).toContain('travel');
    expect(complianceResult.required_tags).toContain('accommodation');
  });

  it('fails when a required tag is covered only by an expired clause', () => {
    const complianceResult = checkPolicyCompliance(
      travelClaim,
      expiredPoliciesDirectoryPath,
      () => fixedCurrentTime,
      ['travel'],
    );

    expect(complianceResult.status).toBe('fail');
    expect(complianceResult.expired_tags).toEqual(['travel']);
    expect(complianceResult.citations[0]?.status).toBe('expired');
  });

  it('returns insufficient evidence when no clause covers a required tag', () => {
    const complianceResult = checkPolicyCompliance(
      travelClaim,
      emptyPoliciesDirectoryPath,
      () => fixedCurrentTime,
      ['travel'],
    );

    expect(complianceResult.status).toBe('insufficient_evidence');
    expect(complianceResult.missing_tags).toEqual(['travel']);
  });
});

const unusedContext = {
  workspacePath: temporaryDirectoryPath,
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

function readStructuredResult(toolResult: ToolResult): Record<string, unknown> {
  return toolResult.structuredContent as Record<string, unknown>;
}

describe('expense_check_policy tool', () => {
  it('returns citations with clause id, version and effective period', async () => {
    const toolResult = await handleExpenseCheckPolicy(unusedContext, {
      claimId: 'CLM-0001',
    });
    const structuredResult = readStructuredResult(toolResult);
    const citations = structuredResult.citations as Array<Record<string, unknown>>;

    expect(toolResult.isError).toBe(false);
    expect(structuredResult.status).toBe('pass');
    expect(structuredResult.dataset).toBe('synthetic');
    expect(citations.length).toBeGreaterThan(0);
    expect(citations[0].clause_id).toBeDefined();
    expect(citations[0].version).toBeDefined();
    expect(citations[0].effective_from).toBeDefined();
    expect(citations[0].status).toBe('current');
  });

  it('returns NOT_FOUND for an unknown claim id', async () => {
    const toolResult = await handleExpenseCheckPolicy(unusedContext, {
      claimId: 'CLM-9999',
    });

    expect(toolResult.isError).toBe(true);
    expect(toolResult.content[0].text.startsWith('[ERROR] NOT_FOUND')).toBe(true);
  });

  it('rejects invalid tags', async () => {
    const toolResult = await handleExpenseCheckPolicy(unusedContext, {
      claimId: 'CLM-0001',
      tags: [''],
    });

    expect(toolResult.isError).toBe(true);
    expect(toolResult.content[0].text).toContain('INVALID_ARGUMENT');
  });

  it('registers as a read-only allowed tool', () => {
    const toolDefinition = SESSION_TOOL_DEFS.find(
      def => def.name === 'expense_check_policy',
    );

    expect(toolDefinition?.safeMode).toBe('allow');
    expect(toolDefinition?.readOnly).toBe(true);
  });
});
