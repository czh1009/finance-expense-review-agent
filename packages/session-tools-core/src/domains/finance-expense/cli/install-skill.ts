import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateSkillContent } from '../../../validation.ts';

export const FINANCE_SKILL_SLUG = 'finance-expense-review';

export interface InstallFinanceSkillOptions {
  workspacePath: string;
  skillSourcePath?: string;
}

export type InstallFinanceSkillStatus =
  | 'installed'
  | 'already-installed'
  | 'user-modified'
  | 'source-unavailable'
  | 'source-invalid'
  | 'target-unreadable'
  | 'write-failed';

export interface InstallFinanceSkillResult {
  installed: boolean;
  status: InstallFinanceSkillStatus;
  targetPath: string;
  errors: string[];
}

export function installFinanceSkill(
  options: InstallFinanceSkillOptions,
): InstallFinanceSkillResult {
  const skillSourcePath =
    options.skillSourcePath ??
    process.env.CRAFT_FINANCE_SKILL_PATH ??
    join(import.meta.dir, '..', 'skill', 'SKILL.md');
  const targetPath = join(options.workspacePath, 'skills', FINANCE_SKILL_SLUG, 'SKILL.md');

  let skillContent: string;
  try {
    skillContent = readFileSync(skillSourcePath, 'utf8');
  } catch (readError) {
    return {
      installed: false,
      status: 'source-unavailable',
      targetPath,
      errors: [readError instanceof Error ? readError.message : 'skill source is unreadable'],
    };
  }

  const validationResult = validateSkillContent(skillContent, FINANCE_SKILL_SLUG);

  if (!validationResult.valid) {
    return {
      installed: false,
      status: 'source-invalid',
      targetPath,
      errors: validationResult.errors.map(validationIssue => validationIssue.message),
    };
  }

  if (existsSync(targetPath)) {
    let existingContent: string;
    try {
      existingContent = readFileSync(targetPath, 'utf8');
    } catch (readError) {
      return {
        installed: false,
        status: 'target-unreadable',
        targetPath,
        errors: [readError instanceof Error ? readError.message : 'installed skill is unreadable'],
      };
    }

    if (existingContent === skillContent) {
      return { installed: false, status: 'already-installed', targetPath, errors: [] };
    }

    return {
      installed: false,
      status: 'user-modified',
      targetPath,
      errors: ['existing skill differs from the bundled version and was not overwritten'],
    };
  }

  try {
    mkdirSync(join(options.workspacePath, 'skills', FINANCE_SKILL_SLUG), { recursive: true });
    writeFileSync(targetPath, skillContent, 'utf8');
  } catch (writeError) {
    return {
      installed: false,
      status: 'write-failed',
      targetPath,
      errors: [writeError instanceof Error ? writeError.message : 'skill could not be written'],
    };
  }

  return { installed: true, status: 'installed', targetPath, errors: [] };
}

if (import.meta.main) {
  const workspaceFlagIndex = process.argv.indexOf('--workspace');
  const workspacePath =
    workspaceFlagIndex === -1 ? undefined : process.argv[workspaceFlagIndex + 1];

  if (!workspacePath) {
    console.error('Usage: bun run install-skill.ts --workspace <workspacePath>');
    process.exitCode = 2;
  } else {
    const installResult = installFinanceSkill({ workspacePath });
    console.log(JSON.stringify(installResult, null, 2));
    if (!installResult.installed) {
      process.exitCode = 1;
    }
  }
}
