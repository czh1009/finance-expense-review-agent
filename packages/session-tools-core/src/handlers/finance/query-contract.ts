import type { SessionToolContext } from '../../context.ts';
import type { ToolResult } from '../../types.ts';
import { errorResponse } from '../../response.ts';
import {
  createExpenseFixtureConnectors,
  resolveWorkspaceExpenseDataDirectory,
} from '../../domains/finance-expense/connectors/index.ts';
import type { QuerySpec } from '../../domains/finance-expense/connectors/types.ts';
import {
  FINANCE_CONTENT_TRUST,
  withFinanceUntrustedNotice,
} from '../../domains/finance-expense/security/untrusted-content.ts';

export interface ExpenseQueryContractArgs {
  contractId?: string;
  employeeId?: string;
  projectId?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  cursor?: string;
}

function isExpenseQueryContractArgs(args: unknown): args is ExpenseQueryContractArgs {
  if (typeof args !== 'object' || args === null) {
    return false;
  }
  const candidate = args as Record<string, unknown>;
  const optionalStringFieldNames = [
    'contractId',
    'employeeId',
    'projectId',
    'dateFrom',
    'dateTo',
    'cursor',
  ];
  const stringFieldsAreValid = optionalStringFieldNames.every(
    fieldName => candidate[fieldName] === undefined || typeof candidate[fieldName] === 'string',
  );
  if (!stringFieldsAreValid) {
    return false;
  }
  return (
    candidate.limit === undefined ||
    (typeof candidate.limit === 'number' && Number.isInteger(candidate.limit))
  );
}

export async function handleExpenseQueryContract(
  ctx: SessionToolContext,
  args: ExpenseQueryContractArgs,
): Promise<ToolResult> {
  if (!isExpenseQueryContractArgs(args)) {
    return errorResponse(
      'INVALID_ARGUMENT: contractId, employeeId, projectId, dateFrom, dateTo and cursor must be strings; limit must be an integer',
    );
  }

  const workspaceExpenseData = resolveWorkspaceExpenseDataDirectory(ctx.workspacePath);
  const contractConnector = createExpenseFixtureConnectors({
    readTextFile: filePath => ctx.fs.readFile(filePath),
    readCurrentTime: () => new Date(),
    fixturesDirectoryPath: workspaceExpenseData?.directoryPath,
    purchaseOrderFileName: workspaceExpenseData?.purchaseOrderFileName,
  }).contract;

  const querySpec: QuerySpec = {
    ids: args.contractId ? [args.contractId] : undefined,
    employeeId: args.employeeId,
    projectId: args.projectId,
    dateFrom: args.dateFrom,
    dateTo: args.dateTo,
    limit: args.limit,
    cursor: args.cursor,
  };
  const pageResult = await contractConnector.query(querySpec);

  if (pageResult.retrieval_status === 'not_found') {
    return errorResponse(`NOT_FOUND: contract ${args.contractId ?? ''} is not present in fixtures`);
  }

  return {
    content: [
      {
        type: 'text',
        text: withFinanceUntrustedNotice(
          `Read ${pageResult.items.length} contract record(s). retrieval_status=${pageResult.retrieval_status}`,
        ),
      },
    ],
    structuredContent: {
      items: pageResult.items,
      nextCursor: pageResult.nextCursor,
      retrieval_status: pageResult.retrieval_status,
      source_system: 'contract',
      content_trust: FINANCE_CONTENT_TRUST,
    },
    isError: false,
  };
}
