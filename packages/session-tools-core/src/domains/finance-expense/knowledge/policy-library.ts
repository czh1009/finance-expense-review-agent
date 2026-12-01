import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { IsoTimestampSchema } from '../schema/common.ts';
import { FINANCE_DEFAULTS_DIRECTORY_ENV } from '../cli/install-defaults.ts';

export const PolicyDocumentSchema = z.object({
  clause_id: z.string().min(1),
  version: z.string().min(1),
  title: z.string().min(1),
  tags: z.array(z.string().min(1)),
  effective_from: IsoTimestampSchema,
  effective_to: IsoTimestampSchema.optional(),
  text: z.string().min(1),
});
export type PolicyDocument = z.infer<typeof PolicyDocumentSchema>;

export interface PolicyHit {
  clause_id: string;
  version: string;
  effective_from: string;
  effective_to?: string;
  text: string;
  score: number;
}

const EXPIRED_POLICY_WEIGHT = 0.5;

export function resolveWorkspacePoliciesDirectoryPath(
  workspacePath?: string,
): string | undefined {
  if (!workspacePath || workspacePath.trim().length === 0) {
    return undefined;
  }
  const directoryPath = join(workspacePath, 'data', 'finance', 'policies');
  return existsSync(directoryPath) ? directoryPath : undefined;
}

export function resolvePolicyDirectoryPath(policiesDirectoryPath?: string): string {
  if (policiesDirectoryPath && policiesDirectoryPath.trim().length > 0) {
    return policiesDirectoryPath;
  }
  const defaultsDirectoryPath = process.env[FINANCE_DEFAULTS_DIRECTORY_ENV];
  if (defaultsDirectoryPath && defaultsDirectoryPath.trim().length > 0) {
    return join(defaultsDirectoryPath, 'policies');
  }
  const moduleDirectoryPath = typeof __dirname === 'string' ? __dirname : import.meta.dir;
  return join(moduleDirectoryPath, 'fixtures', 'policies');
}

export function loadPolicyDocuments(policiesDirectoryPath?: string): PolicyDocument[] {
  const resolvedDirectoryPath = resolvePolicyDirectoryPath(policiesDirectoryPath);
  const policyFileNames = readdirSync(resolvedDirectoryPath).filter(fileName =>
    fileName.endsWith('.md'),
  );

  return policyFileNames.map(fileName =>
    parsePolicyMarkdown(readFileSync(join(resolvedDirectoryPath, fileName), 'utf8')),
  );
}

export function lookupPolicy(
  query: string,
  policiesDirectoryPath?: string,
  readCurrentTime: () => Date = () => new Date(),
): PolicyHit[] {
  const queryTokens = query
    .trim()
    .split(/\s+/)
    .filter(queryToken => queryToken.length > 0);

  if (queryTokens.length === 0) {
    return [];
  }

  const currentTime = readCurrentTime();
  const policyHits: PolicyHit[] = [];

  for (const policyDocument of loadPolicyDocuments(policiesDirectoryPath)) {
    const baseScore = scorePolicyDocument(policyDocument, queryTokens);
    if (baseScore === 0) {
      continue;
    }
    const isExpired =
      policyDocument.effective_to !== undefined &&
      Date.parse(policyDocument.effective_to) < currentTime.getTime();

    policyHits.push({
      clause_id: policyDocument.clause_id,
      version: policyDocument.version,
      effective_from: policyDocument.effective_from,
      effective_to: policyDocument.effective_to,
      text: policyDocument.text,
      score: isExpired ? baseScore * EXPIRED_POLICY_WEIGHT : baseScore,
    });
  }

  policyHits.sort((leftHit, rightHit) => {
    if (rightHit.score !== leftHit.score) {
      return rightHit.score - leftHit.score;
    }
    const effectiveOrder =
      Date.parse(rightHit.effective_from) - Date.parse(leftHit.effective_from);
    if (effectiveOrder !== 0) {
      return effectiveOrder;
    }
    return leftHit.clause_id.localeCompare(rightHit.clause_id);
  });

  return policyHits;
}

function parsePolicyMarkdown(markdown: string): PolicyDocument {
  const normalizedMarkdown = markdown.replace(/\r\n/g, '\n');
  const frontmatterEnd = normalizedMarkdown.indexOf('\n---\n', 4);

  if (!normalizedMarkdown.startsWith('---\n') || frontmatterEnd === -1) {
    throw new Error('policy markdown frontmatter is missing');
  }

  const frontmatterText = normalizedMarkdown.slice(4, frontmatterEnd);
  const bodyText = normalizedMarkdown.slice(frontmatterEnd + 5).trim();
  const metadata: Record<string, string> = {};

  for (const line of frontmatterText.split('\n')) {
    const separatorIndex = line.indexOf(':');
    if (separatorIndex === -1) {
      continue;
    }
    metadata[line.slice(0, separatorIndex).trim()] = line.slice(separatorIndex + 1).trim();
  }

  const tagText = metadata.tags ?? '';
  const tags = tagText
    .replace(/^\[/, '')
    .replace(/\]$/, '')
    .split(',')
    .map(tag => tag.trim())
    .filter(tag => tag.length > 0);

  return PolicyDocumentSchema.parse({
    clause_id: metadata.clause_id,
    version: metadata.version,
    title: metadata.title,
    tags,
    effective_from: metadata.effective_from,
    effective_to: metadata.effective_to || undefined,
    text: bodyText,
  });
}

function scorePolicyDocument(
  policyDocument: PolicyDocument,
  queryTokens: string[],
): number {
  let score = 0;

  for (const queryToken of queryTokens) {
    const normalizedToken = queryToken.toLowerCase();
    if (
      policyDocument.title.includes(queryToken) ||
      policyDocument.text.includes(queryToken)
    ) {
      score += 1;
    }
    const tagHit = policyDocument.tags.some(tag => {
      const normalizedTag = tag.toLowerCase();
      return normalizedTag.includes(normalizedToken) || normalizedToken.includes(normalizedTag);
    });
    if (tagHit) {
      score += 1;
    }
  }

  return score;
}
