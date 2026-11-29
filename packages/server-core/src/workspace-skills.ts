import {
  installFinanceSkill,
  installFinanceWorkspaceDefaults,
} from '@craft-agent/session-tools-core'
import type { InstallFinanceSkillStatus } from '@craft-agent/session-tools-core'

export type WorkspaceSkillInstallStatus = InstallFinanceSkillStatus | 'install-failed'

export interface WorkspaceSkillInstallOutcome {
  installed: boolean
  status: WorkspaceSkillInstallStatus
  errors: string[]
  defaultsInstalled: string[]
  defaultsSkipped: string[]
}

export function ensureFinanceWorkspaceSkill(
  workspacePath: string,
): WorkspaceSkillInstallOutcome {
  const defaultsResult = installFinanceWorkspaceDefaults({ workspacePath })
  try {
    const installResult = installFinanceSkill({ workspacePath })
    return {
      installed: installResult.installed,
      status: installResult.status,
      errors: [...installResult.errors, ...defaultsResult.errors],
      defaultsInstalled: defaultsResult.installedFileNames,
      defaultsSkipped: defaultsResult.skippedFileNames,
    }
  } catch (error) {
    return {
      installed: false,
      status: 'install-failed',
      errors: [
        ...(error instanceof Error ? [error.message] : ['finance skill install failed']),
        ...defaultsResult.errors,
      ],
      defaultsInstalled: defaultsResult.installedFileNames,
      defaultsSkipped: defaultsResult.skippedFileNames,
    }
  }
}
