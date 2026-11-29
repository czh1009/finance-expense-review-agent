import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { RPC_CHANNELS } from '@craft-agent/shared/protocol'
import type {
  FinanceApprovalDetail,
  FinancePendingApproval,
  FinanceReviewDecisionInput,
} from '@craft-agent/shared/protocol'
import { getWorkspaceByNameOrId } from '@craft-agent/shared/config'
import {
  buildApprovalDetail,
  handleExpenseRecordReviewDecision,
  listPendingApprovalRequests,
} from '@craft-agent/session-tools-core'
import type { SessionToolContext, ToolResult } from '@craft-agent/session-tools-core'
import type { RpcServer } from '@craft-agent/server-core/transport'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.finance.LIST_PENDING_APPROVALS,
  RPC_CHANNELS.finance.GET_APPROVAL_DETAIL,
  RPC_CHANNELS.finance.RECORD_REVIEW_DECISION,
] as const

export function buildFinanceToolContext(workspacePath: string): SessionToolContext {
  return {
    workspacePath,
    fs: {
      exists: (filePath: string) => existsSync(filePath),
      readFile: (filePath: string) => readFileSync(filePath, 'utf8'),
      readFileBuffer: (filePath: string) => readFileSync(filePath),
      writeFile: (filePath: string, content: string) => writeFileSync(filePath, content, 'utf8'),
      isDirectory: (filePath: string) => existsSync(filePath) && statSync(filePath).isDirectory(),
      readdir: (filePath: string) => readdirSync(filePath),
      stat: (filePath: string) => statSync(filePath),
    },
  } as unknown as SessionToolContext
}

export async function recordFinanceDecision(
  workspacePath: string,
  input: FinanceReviewDecisionInput,
): Promise<Record<string, unknown> | null> {
  const toolContext = buildFinanceToolContext(workspacePath)
  const toolResult = await handleExpenseRecordReviewDecision(toolContext, input)
  if (toolResult.isError) {
    throw new Error(readToolResultText(toolResult))
  }

  return toolResult.structuredContent ?? null
}

export function listFinancePendingApprovals(
  workspacePath: string,
): FinancePendingApproval[] {
  return listPendingApprovalRequests(buildFinanceToolContext(workspacePath))
}

export function getFinanceApprovalDetail(
  workspacePath: string,
  reviewId: string,
): FinanceApprovalDetail {
  if (typeof reviewId !== 'string' || reviewId.trim().length === 0) {
    throw new Error('INVALID_ARGUMENT: reviewId is required')
  }
  const approvalDetail = buildApprovalDetail(
    buildFinanceToolContext(workspacePath),
    reviewId.trim(),
  )
  if (!approvalDetail) {
    throw new Error(`NOT_FOUND: review ${reviewId} was not found`)
  }
  return approvalDetail
}

function resolveWorkspaceRootPath(workspaceId: string): string {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) {
    throw new Error('Workspace not found')
  }
  return workspace.rootPath
}

export function registerFinanceHandlers(server: RpcServer, deps: HandlerDeps): void {
  server.handle(
    RPC_CHANNELS.finance.LIST_PENDING_APPROVALS,
    async (_ctx, workspaceId: string) => {
      return listFinancePendingApprovals(resolveWorkspaceRootPath(workspaceId))
    },
  )

  server.handle(
    RPC_CHANNELS.finance.GET_APPROVAL_DETAIL,
    async (_ctx, workspaceId: string, reviewId: string) => {
      return getFinanceApprovalDetail(resolveWorkspaceRootPath(workspaceId), reviewId)
    },
  )

  server.handle(
    RPC_CHANNELS.finance.RECORD_REVIEW_DECISION,
    async (_ctx, workspaceId: string, input: FinanceReviewDecisionInput) => {
      const workspacePath = resolveWorkspaceRootPath(workspaceId)
      deps.platform.logger?.info(
        `Recording finance review decision for workspace ${workspaceId}`,
      )
      return recordFinanceDecision(workspacePath, input)
    },
  )
}

function readToolResultText(toolResult: ToolResult): string {
  return toolResult.content.map(contentPart => contentPart.text).join(' ')
}
