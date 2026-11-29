/**
 * Skill Validate Handler
 *
 * Validates a skill's SKILL.md file for correct format and required fields.
 * Resolves skills from all three tiers: project > workspace > global.
 *
 * The handler resolves the session's workingDirectory on demand from the
 * persisted session.jsonl header — no construction-time propagation needed.
 * If resolution fails, project-tier skills are silently skipped with a warning.
 */

import { homedir } from 'node:os';
import { join } from 'node:path';
import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse } from '../response.ts';
import { resolveSessionWorkingDirectory } from '../source-helpers.ts';
import {
  validateSlug,
  validateSkillContent,
  formatValidationResult,
} from '../validation.ts';

export interface SkillValidateArgs {
  skillSlug: string;
  agl?: boolean;
  strict?: boolean;
}

type AglLanguage = 'zh' | 'en' | 'mixed';

interface AglHeading {
  level: number;
  text: string;
}

interface AglValidationOutcome {
  valid: boolean;
  language: AglLanguage;
  errors: string[];
  warnings: string[];
}

const AGL_REQUIRED_SECTIONS = {
  zh: ['问题概述', '所需工具与资源', '分步骤指令'],
  en: ['Problem Overview', 'Required Tools and Resources', 'Step-by-Step Instructions'],
} as const;

function stripFrontmatter(content: string): string {
  const normalizedContent = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const frontmatterMatch = normalizedContent.match(/^---\n[\s\S]*?\n---\n/);
  return frontmatterMatch
    ? normalizedContent.slice(frontmatterMatch[0].length)
    : normalizedContent;
}

function extractMarkdownHeadings(content: string): AglHeading[] {
  const headings: AglHeading[] = [];
  let insideCodeBlock = false;
  for (const line of content.split('\n')) {
    const trimmedLine = line.trim();
    if (trimmedLine.startsWith('```')) {
      insideCodeBlock = !insideCodeBlock;
      continue;
    }
    if (insideCodeBlock) {
      continue;
    }
    const headingMatch = trimmedLine.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      headings.push({
        level: headingMatch[1]?.length ?? 0,
        text: headingMatch[2]?.trim() ?? '',
      });
    }
  }
  return headings;
}

function stripLeadingNumber(text: string): string {
  return text.replace(/^\d+([.\d]*)\s+/, '');
}

function validateAglStructure(content: string, strict: boolean): AglValidationOutcome {
  const body = stripFrontmatter(content);
  const headings = extractMarkdownHeadings(body);
  const levelOneTexts = headings
    .filter(heading => heading.level === 1)
    .map(heading => stripLeadingNumber(heading.text).toLowerCase());
  const hasChineseSections = levelOneTexts.some(text =>
    AGL_REQUIRED_SECTIONS.zh.some(section => text.includes(section.toLowerCase())),
  );
  const hasEnglishSections = levelOneTexts.some(text =>
    AGL_REQUIRED_SECTIONS.en.some(section => text.includes(section.toLowerCase())),
  );
  const language: AglLanguage =
    hasChineseSections && hasEnglishSections
      ? 'mixed'
      : hasEnglishSections
        ? 'en'
        : 'zh';
  const requiredSections =
    language === 'en'
      ? AGL_REQUIRED_SECTIONS.en
      : language === 'zh'
        ? AGL_REQUIRED_SECTIONS.zh
        : [...AGL_REQUIRED_SECTIONS.zh, ...AGL_REQUIRED_SECTIONS.en];
  const errors = requiredSections
    .filter(section => !levelOneTexts.some(text => text.includes(section.toLowerCase())))
    .map(section => `Missing required AGL section: "${section}"`);
  const warnings: string[] = [];
  if (strict) {
    const bodyText = body.toLowerCase();
    if (!bodyText.includes('acceptance') && !bodyText.includes('验收')) {
      warnings.push('No acceptance criteria found (recommended in strict mode)');
    }
  }
  return { valid: errors.length === 0, language, errors, warnings };
}

function formatAglValidation(outcome: AglValidationOutcome): string {
  const languageLabel =
    outcome.language === 'zh' ? 'Chinese' : outcome.language === 'en' ? 'English' : 'Mixed';
  const lines = [
    outcome.valid ? `AGL structure valid (${languageLabel})` : 'AGL structure invalid',
  ];
  for (const error of outcome.errors) {
    lines.push(`- ${error}`);
  }
  if (outcome.warnings.length > 0) {
    lines.push('AGL Warnings');
    for (const warning of outcome.warnings) {
      lines.push(`- ${warning}`);
    }
  }
  return lines.join('\n');
}

/**
 * Resolve the SKILL.md path by checking all three tiers (project > workspace > global).
 * Returns the first match, or null if not found anywhere.
 */
function resolveSkillMdPath(
  ctx: SessionToolContext,
  slug: string,
  workingDirectory: string | undefined
): { path: string; tier: string } | null {
  // 1. Project-level (highest priority): {projectRoot}/.agents/skills/{slug}/SKILL.md
  if (workingDirectory) {
    const projectPath = join(workingDirectory, '.agents', 'skills', slug, 'SKILL.md');
    if (ctx.fs.exists(projectPath)) {
      return { path: projectPath, tier: 'project' };
    }
  }

  // 2. Workspace-level (medium priority): {workspace}/skills/{slug}/SKILL.md
  const workspacePath = join(ctx.workspacePath, 'skills', slug, 'SKILL.md');
  if (ctx.fs.exists(workspacePath)) {
    return { path: workspacePath, tier: 'workspace' };
  }

  // 3. Global-level (lowest priority): ~/.agents/skills/{slug}/SKILL.md
  const globalPath = join(homedir(), '.agents', 'skills', slug, 'SKILL.md');
  if (ctx.fs.exists(globalPath)) {
    return { path: globalPath, tier: 'global' };
  }

  return null;
}

/**
 * Handle the skill_validate tool call.
 *
 * 1. Validate slug format
 * 2. Resolve workingDirectory from ctx or session header (graceful fallback)
 * 3. Resolve SKILL.md from all three tiers (project > workspace > global)
 * 4. Read and validate content (frontmatter + body)
 * 5. Return validation result with warnings if project tier was skipped
 */
export async function handleSkillValidate(
  ctx: SessionToolContext,
  args: SkillValidateArgs
): Promise<ToolResult> {
  const { skillSlug, agl = false, strict = false } = args;

  // Validate slug format first
  const slugResult = validateSlug(skillSlug);
  if (!slugResult.valid) {
    return {
      content: [{ type: 'text', text: formatValidationResult(slugResult) }],
      isError: true,
    };
  }

  // Resolve workingDirectory: ctx first (if factories ever populate it), then session header
  const workingDirectory = ctx.workingDirectory
    ?? resolveSessionWorkingDirectory(ctx.workspacePath, ctx.sessionId);

  // Resolve SKILL.md from all three tiers
  const resolved = resolveSkillMdPath(ctx, skillSlug, workingDirectory);
  if (!resolved) {
    const searchedPaths = [
      workingDirectory ? `  - ${join(workingDirectory, '.agents', 'skills', skillSlug, 'SKILL.md')} (project)` : null,
      `  - ${join(ctx.workspacePath, 'skills', skillSlug, 'SKILL.md')} (workspace)`,
      `  - ${join(homedir(), '.agents', 'skills', skillSlug, 'SKILL.md')} (global)`,
    ].filter(Boolean).join('\n');

    const warning = !workingDirectory
      ? '\n\nNote: Project-level skills (.agents/skills/) were not checked — working directory could not be resolved.'
      : '';

    return errorResponse(
      `SKILL.md not found for skill "${skillSlug}". Searched:\n${searchedPaths}${warning}\n\nCreate it with YAML frontmatter.`
    );
  }

  // Read and validate content
  let content: string;
  try {
    content = ctx.fs.readFile(resolved.path);
  } catch (e) {
    return errorResponse(
      `Cannot read file: ${e instanceof Error ? e.message : 'Unknown error'}`
    );
  }

  const result = validateSkillContent(content, skillSlug);
  const tierInfo = `Validated from ${resolved.tier} tier: ${resolved.path}`;
  const formatted = formatValidationResult(result);

  // If workingDirectory couldn't be resolved, warn that project tier was skipped
  const warnings: string[] = [];
  if (!workingDirectory) {
    warnings.push('Note: Project-level skills (.agents/skills/) were not checked — working directory could not be resolved.');
  }
  const warningText = warnings.length > 0 ? '\n\n' + warnings.join('\n') : '';
  const aglOutcome = agl && result.valid ? validateAglStructure(content, strict) : null;
  const aglText = aglOutcome ? `\n\n${formatAglValidation(aglOutcome)}` : '';

  return {
    content: [{ type: 'text', text: `${tierInfo}\n\n${formatted}${warningText}${aglText}` }],
    isError: !result.valid || (aglOutcome !== null && !aglOutcome.valid),
  };
}
