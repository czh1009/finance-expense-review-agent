import type { SessionToolContext } from '../../context.ts';
import type { ToolResult } from '../../types.ts';
import { errorResponse } from '../../response.ts';
import {
  CaseAnomalyTypeSchema,
  findSimilarCases,
} from '../../domains/finance-expense/knowledge/case-memory.ts';
import type { CaseAnomalyType } from '../../domains/finance-expense/knowledge/case-memory.ts';
import {
  FINANCE_CONTENT_TRUST,
  withFinanceUntrustedNotice,
} from '../../domains/finance-expense/security/untrusted-content.ts';

export interface ExpenseFindSimilarCasesArgs {
  anomalyType: CaseAnomalyType;
  documentKeys: Record<string, string>;
  limit?: number;
}

const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 20;

function isExpenseFindSimilarCasesArgs(
  args: unknown,
): args is ExpenseFindSimilarCasesArgs {
  if (typeof args !== 'object' || args === null) {
    return false;
  }
  const candidate = args as Record<string, unknown>;

  if (
    typeof candidate.anomalyType !== 'string' ||
    !CaseAnomalyTypeSchema.safeParse(candidate.anomalyType).success
  ) {
    return false;
  }

  if (typeof candidate.documentKeys !== 'object' || candidate.documentKeys === null) {
    return false;
  }
  const documentKeyEntries = Object.entries(candidate.documentKeys as Record<string, unknown>);
  if (documentKeyEntries.length === 0) {
    return false;
  }
  if (
    !documentKeyEntries.every(
      ([keyName, keyValue]) =>
        keyName.length > 0 && typeof keyValue === 'string' && keyValue.length > 0,
    )
  ) {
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

export async function handleExpenseFindSimilarCases(
  _ctx: SessionToolContext,
  args: ExpenseFindSimilarCasesArgs,
): Promise<ToolResult> {
  if (!isExpenseFindSimilarCasesArgs(args)) {
    return errorResponse(
      `INVALID_ARGUMENT: anomalyType must be a supported anomaly type; documentKeys must contain at least one non-empty string value; limit must be an integer between 1 and ${MAX_LIMIT}`,
    );
  }

  const caseRecords = findSimilarCases(args.anomalyType, args.documentKeys);
  const limitedCases = caseRecords.slice(0, args.limit ?? DEFAULT_LIMIT);

  return {
    content: [
      {
        type: 'text',
        text: withFinanceUntrustedNotice(
          `Found ${caseRecords.length} historical case(s) for anomaly type ${args.anomalyType}.`,
        ),
      },
    ],
    structuredContent: {
      anomaly_type: args.anomalyType,
      items: limitedCases,
      total: caseRecords.length,
      dataset: 'synthetic',
      content_trust: FINANCE_CONTENT_TRUST,
    },
    isError: false,
  };
}
