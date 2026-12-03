import type { SessionToolContext } from '../../context.ts';
import type { ToolResult } from '../../types.ts';
import { errorResponse } from '../../response.ts';
import {
  createExpenseFixtureConnectors,
  resolveWorkspaceExpenseDataDirectory,
} from '../../domains/finance-expense/connectors/index.ts';
import {
  checkPolicyCompliance,
} from '../../domains/finance-expense/review/policy-compliance.ts';
import { resolveWorkspacePoliciesDirectoryPath } from '../../domains/finance-expense/knowledge/policy-library.ts';
import type { PolicyHit } from '../../domains/finance-expense/knowledge/policy-library.ts';
import {
  FINANCE_CONTENT_TRUST,
  withFinanceUntrustedNotice,
} from '../../domains/finance-expense/security/untrusted-content.ts';

export interface ExpenseCheckPolicyArgs {
  claimId: string;
  tags?: string[];
}

const MAX_TAG_COUNT = 20;

function isExpenseCheckPolicyArgs(args: unknown): args is ExpenseCheckPolicyArgs {
  if (typeof args !== 'object' || args === null) {
    return false;
  }
  const candidate = args as Record<string, unknown>;
  if (typeof candidate.claimId !== 'string' || candidate.claimId.length === 0) {
    return false;
  }
  if (candidate.tags === undefined) {
    return true;
  }
  if (!Array.isArray(candidate.tags) || candidate.tags.length === 0) {
    return false;
  }
  return (
    candidate.tags.length <= MAX_TAG_COUNT &&
    candidate.tags.every(
      tag => typeof tag === 'string' && tag.trim().length > 0,
    )
  );
}

function toCitation(policyHit: PolicyHit) {
  return {
    clause_id: policyHit.clause_id,
    version: policyHit.version,
    title: policyHit.title,
    status: policyHit.status,
    effective_from: policyHit.effective_from,
    ...(policyHit.effective_to === undefined
      ? {}
      : { effective_to: policyHit.effective_to }),
    text: policyHit.text,
  };
}

export async function handleExpenseCheckPolicy(
  ctx: SessionToolContext,
  args: ExpenseCheckPolicyArgs,
): Promise<ToolResult> {
  if (!isExpenseCheckPolicyArgs(args)) {
    return errorResponse(
      `INVALID_ARGUMENT: claimId must be a non-empty string; tags must be 1-${MAX_TAG_COUNT} non-empty strings`,
    );
  }

  const workspaceExpenseData = resolveWorkspaceExpenseDataDirectory(ctx.workspacePath);
  const connectors = createExpenseFixtureConnectors({
    readTextFile: filePath => ctx.fs.readFile(filePath),
    readCurrentTime: () => new Date(),
    fixturesDirectoryPath: workspaceExpenseData?.directoryPath,
    purchaseOrderFileName: workspaceExpenseData?.purchaseOrderFileName,
  });
  const claim = await connectors.claim.getById(args.claimId);
  if (!claim) {
    return errorResponse(`NOT_FOUND: claim ${args.claimId} is not present in fixtures`);
  }

  const policiesDirectoryPath = resolveWorkspacePoliciesDirectoryPath(ctx.workspacePath);
  const complianceResult = checkPolicyCompliance(
    claim,
    policiesDirectoryPath,
    () => new Date(),
    args.tags,
  );
  const effectiveRequiredTags = complianceResult.required_tags;

  return {
    content: [
      {
        type: 'text',
        text: withFinanceUntrustedNotice(
          `Policy compliance for claim ${claim.claim_id}: ${complianceResult.status}. ` +
            `Matched ${complianceResult.citations.length} clause(s) for tags ${effectiveRequiredTags.join(', ')}.`,
        ),
      },
    ],
    structuredContent: {
      claimId: claim.claim_id,
      check: complianceResult.check,
      status: complianceResult.status,
      reason: complianceResult.reason,
      required_tags: effectiveRequiredTags,
      citations: complianceResult.citations.map(toCitation),
      missing_tags: complianceResult.missing_tags,
      expired_tags: complianceResult.expired_tags,
      dataset: 'synthetic',
      content_trust: FINANCE_CONTENT_TRUST,
    },
    isError: false,
  };
}
