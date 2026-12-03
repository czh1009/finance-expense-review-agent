import type { SessionToolContext } from '../../context.ts';
import type { ToolResult } from '../../types.ts';
import { errorResponse } from '../../response.ts';
import {
  lookupPolicy,
  resolveWorkspacePoliciesDirectoryPath,
} from '../../domains/finance-expense/knowledge/policy-library.ts';
import {
  FINANCE_CONTENT_TRUST,
  withFinanceUntrustedNotice,
} from '../../domains/finance-expense/security/untrusted-content.ts';

export interface ExpenseLookupPolicyArgs {
  query: string;
  limit?: number;
}

const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 20;

function isExpenseLookupPolicyArgs(args: unknown): args is ExpenseLookupPolicyArgs {
  if (typeof args !== 'object' || args === null) {
    return false;
  }
  const candidate = args as Record<string, unknown>;
  if (typeof candidate.query !== 'string' || candidate.query.trim().length === 0) {
    return false;
  }
  return (
    candidate.limit === undefined ||
    (typeof candidate.limit === 'number' &&
      Number.isInteger(candidate.limit) &&
      candidate.limit >= 1 &&
      candidate.limit <= MAX_LIMIT)
  );
}

export async function handleExpenseLookupPolicy(
  ctx: SessionToolContext,
  args: ExpenseLookupPolicyArgs,
): Promise<ToolResult> {
  if (!isExpenseLookupPolicyArgs(args)) {
    return errorResponse(
      `INVALID_ARGUMENT: query must be a non-empty string; limit must be an integer between 1 and ${MAX_LIMIT}`,
    );
  }

  const policiesDirectoryPath = resolveWorkspacePoliciesDirectoryPath(ctx.workspacePath);
  const policyHits = lookupPolicy(args.query, policiesDirectoryPath, () => new Date(), {
    limit: args.limit ?? DEFAULT_LIMIT,
  });

  return {
    content: [
      {
        type: 'text',
        text: withFinanceUntrustedNotice(
          `Found ${policyHits.length} current policy clause(s) for "${args.query}". Each hit includes clause_id, version and effective period.`,
        ),
      },
    ],
    structuredContent: {
      query: args.query,
      items: policyHits,
      total: policyHits.length,
      dataset: 'synthetic',
      content_trust: FINANCE_CONTENT_TRUST,
    },
    isError: false,
  };
}
