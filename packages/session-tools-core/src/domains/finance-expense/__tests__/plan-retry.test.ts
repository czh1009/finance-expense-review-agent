import { afterAll, describe, expect, it } from 'bun:test';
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
import { createExpenseFixtureConnectors } from '../connectors/index.ts';
import { loadClaimReviewInput } from '../review/verdict.ts';
import type { RuleInput } from '../rules/index.ts';
import type { SupportedCheckName } from '../rules/index.ts';
import {
  buildReviewPlan,
  runReviewWithRetry,
  verifyEvidenceSufficiency,
} from '../review/orchestrator.ts';

const fixedCurrentTime = new Date('2026-11-29T08:00:00Z');
const workspacePath = mkdtempSync(join(tmpdir(), 'finance-plan-retry-'));

const fakeContext = {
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

const connectors = createExpenseFixtureConnectors({
  readTextFile: filePath => readFileSync(filePath, 'utf8'),
  readCurrentTime: () => fixedCurrentTime,
  fixturesDirectoryPath: join(import.meta.dir, '..', 'fixtures'),
});

afterAll(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

async function loadRuleInput(claimId: string): Promise<RuleInput> {
  const ruleInput = await loadClaimReviewInput(claimId, connectors);
  if (!ruleInput) {
    throw new Error(`missing fixture claim ${claimId}`);
  }
  return ruleInput;
}

function addProjectMembership(ruleInput: RuleInput): RuleInput {
  return {
    ...ruleInput,
    projectMembership: {
      projectId: ruleInput.claim.project_id,
      employeeIds: [ruleInput.claim.employee_id],
      costCenterId: ruleInput.claim.cost_center,
    },
  };
}

describe('plan act verify retry', () => {
  it('resolves ten insufficient-evidence cases on the first retry', async () => {
    const targetChecks: SupportedCheckName[] = ['person_org_attribution'];
    const claimIds = Array.from(
      { length: 10 },
      (_unused, index) => `CLM-${String(index + 1).padStart(4, '0')}`,
    );
    let firstRetryResolutionCount = 0;

    for (const claimId of claimIds) {
      const baseInput = await loadRuleInput(claimId);
      const runResult = await runReviewWithRetry({
        claimId,
        checks: targetChecks,
        maxRetries: 2,
        loadInput: async attempt =>
          attempt === 1 ? baseInput : addProjectMembership(baseInput),
        readCurrentTime: () => fixedCurrentTime,
      });

      expect(runResult.attempts).toHaveLength(2);
      expect(runResult.attempts[0]?.kind).toBe('act');
      expect(runResult.attempts[0]?.insufficient_checks).toEqual(['person_org_attribution']);
      expect(runResult.attempts[1]?.kind).toBe('retry');
      expect(runResult.attempts[1]?.ran_checks).toEqual(['person_org_attribution']);
      expect(runResult.resolved).toBe(true);
      expect(runResult.resolved_on_retry).toBe(true);
      expect(runResult.cost_units).toBe(4);
      if (runResult.resolved_on_retry) {
        firstRetryResolutionCount += 1;
      }
    }

    expect(firstRetryResolutionCount).toBe(10);
  });

  it('stops after two retries when evidence stays insufficient', async () => {
    const baseInput = await loadRuleInput('CLM-0001');
    const runResult = await runReviewWithRetry({
      claimId: 'CLM-0001',
      checks: ['person_org_attribution'],
      maxRetries: 2,
      loadInput: async () => baseInput,
      readCurrentTime: () => fixedCurrentTime,
    });

    expect(runResult.attempts.map(attempt => attempt.kind)).toEqual([
      'act',
      'retry',
      'retry',
    ]);
    expect(runResult.resolved).toBe(false);
    expect(runResult.resolved_on_retry).toBe(false);
    expect(runResult.sufficient).toBe(false);
  });

  it('stops at the cost cap instead of looping', async () => {
    const baseInput = await loadRuleInput('CLM-0001');
    const runResult = await runReviewWithRetry({
      claimId: 'CLM-0001',
      checks: ['person_org_attribution'],
      maxRetries: 2,
      maxCostUnits: 3,
      loadInput: async () => baseInput,
      readCurrentTime: () => fixedCurrentTime,
    });

    expect(runResult.attempts).toHaveLength(1);
    expect(runResult.cost_capped).toBe(true);
    expect(runResult.cost_units).toBe(2);
    expect(runResult.cost_units).toBeLessThanOrEqual(3);
  });

  it('builds an explicit plan and todo list', () => {
    const plan = buildReviewPlan('CLM-0001', ['amount_consistency', 'person_org_attribution'], {
      maxRetries: 2,
      maxCostUnits: 20,
      readCurrentTime: () => fixedCurrentTime,
    });

    expect(plan.claim_id).toBe('CLM-0001');
    expect(plan.checks).toEqual(['amount_consistency', 'person_org_attribution']);
    expect(plan.max_retries).toBe(2);
    expect(plan.max_cost_units).toBe(20);
    expect(plan.created_at).toBe('2026-11-29T08:00:00.000Z');
  });

  it('detects insufficient evidence and fail results without evidence', () => {
    const sufficiency = verifyEvidenceSufficiency([
      { check: 'amount_consistency', status: 'pass', reason: 'ok', evidence: [] },
      {
        check: 'budget_overrun',
        status: 'insufficient_evidence',
        reason: 'budget plan is missing',
        evidence: [],
      },
      {
        check: 'cross_project',
        status: 'fail',
        reason: 'contract project differs',
        evidence: [],
      },
    ]);

    expect(sufficiency.sufficient).toBe(false);
    expect(sufficiency.insufficient_checks).toEqual(['budget_overrun']);
    expect(sufficiency.missing_evidence_checks).toEqual(['cross_project']);
  });
});

describe('expense_check_claim plan and verification output', () => {
  it('returns review_plan and verification metadata', async () => {
    const toolResult = await handleExpenseCheckClaim(fakeContext, { claimId: 'CLM-0001' });
    const structuredResult = toolResult.structuredContent as Record<string, unknown>;
    const reviewPlan = structuredResult.review_plan as Record<string, unknown>;
    const verification = structuredResult.verification as Record<string, unknown>;

    expect(toolResult.isError).toBe(false);
    expect(reviewPlan.claim_id).toBe('CLM-0001');
    expect((reviewPlan.checks as string[]).length).toBe(10);
    expect(reviewPlan.max_retries).toBe(2);
    expect(verification.sufficient).toBe(false);
    expect((verification.insufficient_checks as string[]).length).toBeGreaterThan(0);
  });
});
