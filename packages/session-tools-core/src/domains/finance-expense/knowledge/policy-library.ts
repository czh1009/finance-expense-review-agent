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

export interface PolicyCitation {
  clause_id: string;
  version: string;
  effective_from: string;
  effective_to?: string;
}

export type PolicyStatus = 'current' | 'expired';

export interface PolicyHit {
  clause_id: string;
  version: string;
  title: string;
  tags: string[];
  effective_from: string;
  effective_to?: string;
  text: string;
  score: number;
  status: PolicyStatus;
  chunk_id: string;
  citation: PolicyCitation;
}

export interface LookupPolicyOptions {
  includeExpired?: boolean;
  limit?: number;
}

interface PolicyChunk {
  chunk_id: string;
  clause_id: string;
  version: string;
  title: string;
  tags: string[];
  effective_from: string;
  effective_to?: string;
  text: string;
}

interface IndexedChunk {
  chunk: PolicyChunk;
  tokenCounts: Map<string, number>;
  length: number;
  status: PolicyStatus;
}

const BM25_K1 = 1.2;
const BM25_B = 0.75;
const EXPIRED_SCORE_WEIGHT = 0.4;
const EXACT_TEXT_BOOST = 2;
const EXACT_TITLE_BOOST = 1.5;
const TAG_MATCH_BOOST = 1;

const CJK_RUN_PATTERN = /[\u3400-\u9fff]+/g;
const LATIN_WORD_PATTERN = /[a-z0-9]+/g;
const WHITESPACE_PATTERN = /\s+/g;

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
  options: LookupPolicyOptions = {},
): PolicyHit[] {
  const queryTokens = tokenizeForSearch(query);
  if (queryTokens.length === 0) {
    return [];
  }

  const currentTime = readCurrentTime();
  const indexedChunks = loadPolicyDocuments(policiesDirectoryPath).flatMap(policyDocument =>
    buildPolicyChunks(policyDocument).map(chunk => indexChunk(chunk, currentTime)),
  );
  const visibleChunks = options.includeExpired
    ? indexedChunks
    : indexedChunks.filter(indexedChunk => indexedChunk.status === 'current');

  if (visibleChunks.length === 0) {
    return [];
  }

  const documentFrequency = new Map<string, number>();
  let totalLength = 0;
  for (const indexedChunk of visibleChunks) {
    totalLength += indexedChunk.length;
    for (const token of indexedChunk.tokenCounts.keys()) {
      documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    }
  }
  const averageLength = totalLength / visibleChunks.length;
  const normalizedQuery = normalizeQueryText(query);

  const scoredChunks = visibleChunks.map(indexedChunk => ({
    indexedChunk,
    score:
      scoreChunk(
        indexedChunk,
        queryTokens,
        documentFrequency,
        visibleChunks.length,
        averageLength,
      ) + scoreRerankBoosts(indexedChunk.chunk, queryTokens, normalizedQuery),
  }));

  const bestChunkByClause = new Map<string, { indexedChunk: IndexedChunk; score: number }>();
  for (const scoredChunk of scoredChunks) {
    if (scoredChunk.score <= 0) {
      continue;
    }
    const clauseKey = `${scoredChunk.indexedChunk.chunk.clause_id}@${scoredChunk.indexedChunk.chunk.version}`;
    const existing = bestChunkByClause.get(clauseKey);
    if (!existing || scoredChunk.score > existing.score) {
      bestChunkByClause.set(clauseKey, scoredChunk);
    }
  }

  const policyHits = [...bestChunkByClause.values()].map(({ indexedChunk, score }) => {
    const chunk = indexedChunk.chunk;
    return {
      clause_id: chunk.clause_id,
      version: chunk.version,
      title: chunk.title,
      tags: [...chunk.tags],
      effective_from: chunk.effective_from,
      ...(chunk.effective_to === undefined ? {} : { effective_to: chunk.effective_to }),
      text: chunk.text,
      score: indexedChunk.status === 'expired' ? score * EXPIRED_SCORE_WEIGHT : score,
      status: indexedChunk.status,
      chunk_id: chunk.chunk_id,
      citation: {
        clause_id: chunk.clause_id,
        version: chunk.version,
        effective_from: chunk.effective_from,
        ...(chunk.effective_to === undefined ? {} : { effective_to: chunk.effective_to }),
      },
    } satisfies PolicyHit;
  });

  policyHits.sort(comparePolicyHits);
  return options.limit === undefined ? policyHits : policyHits.slice(0, options.limit);
}

export function lookupPoliciesByTags(
  tags: string[],
  policiesDirectoryPath?: string,
  readCurrentTime: () => Date = () => new Date(),
  includeExpired = true,
): PolicyHit[] {
  const normalizedTags = tags
    .map(tag => tag.trim().toLowerCase())
    .filter(tag => tag.length > 0);
  if (normalizedTags.length === 0) {
    return [];
  }

  const currentTime = readCurrentTime();
  const policyHits: PolicyHit[] = [];

  for (const policyDocument of loadPolicyDocuments(policiesDirectoryPath)) {
    const overlapCount = policyDocument.tags.filter(policyTag =>
      normalizedTags.includes(policyTag.toLowerCase()),
    ).length;
    if (overlapCount === 0) {
      continue;
    }
    const status = resolvePolicyStatus(policyDocument, currentTime);
    if (status === 'expired' && !includeExpired) {
      continue;
    }
    policyHits.push({
      clause_id: policyDocument.clause_id,
      version: policyDocument.version,
      title: policyDocument.title,
      tags: [...policyDocument.tags],
      effective_from: policyDocument.effective_from,
      ...(policyDocument.effective_to === undefined
        ? {}
        : { effective_to: policyDocument.effective_to }),
      text: policyDocument.text,
      score:
        status === 'expired' ? overlapCount * EXPIRED_SCORE_WEIGHT : overlapCount,
      status,
      chunk_id: `${policyDocument.clause_id}@${policyDocument.version}#tag`,
      citation: {
        clause_id: policyDocument.clause_id,
        version: policyDocument.version,
        effective_from: policyDocument.effective_from,
        ...(policyDocument.effective_to === undefined
          ? {}
          : { effective_to: policyDocument.effective_to }),
      },
    });
  }

  policyHits.sort(comparePolicyHits);
  return policyHits;
}

export function resolvePolicyStatus(
  policyDocument: Pick<PolicyDocument, 'effective_to'>,
  currentTime: Date,
): PolicyStatus {
  return policyDocument.effective_to !== undefined &&
    Date.parse(policyDocument.effective_to) < currentTime.getTime()
    ? 'expired'
    : 'current';
}

function buildPolicyChunks(policyDocument: PolicyDocument): PolicyChunk[] {
  const paragraphs = policyDocument.text
    .split(/\n{2,}/)
    .map(paragraph => paragraph.trim())
    .filter(paragraph => paragraph.length > 0);
  const chunkTexts = paragraphs.length > 0 ? paragraphs : [policyDocument.text];

  return chunkTexts.map((chunkText, chunkIndex) => ({
    chunk_id: `${policyDocument.clause_id}@${policyDocument.version}#${chunkIndex}`,
    clause_id: policyDocument.clause_id,
    version: policyDocument.version,
    title: policyDocument.title,
    tags: [...policyDocument.tags],
    effective_from: policyDocument.effective_from,
    ...(policyDocument.effective_to === undefined
      ? {}
      : { effective_to: policyDocument.effective_to }),
    text: chunkText,
  }));
}

function indexChunk(chunk: PolicyChunk, currentTime: Date): IndexedChunk {
  const tokens = tokenizeForSearch(`${chunk.title} ${chunk.tags.join(' ')} ${chunk.text}`);
  const tokenCounts = new Map<string, number>();
  for (const token of tokens) {
    tokenCounts.set(token, (tokenCounts.get(token) ?? 0) + 1);
  }

  return {
    chunk,
    tokenCounts,
    length: tokens.length,
    status: resolvePolicyStatus(chunk, currentTime),
  };
}

function scoreChunk(
  indexedChunk: IndexedChunk,
  queryTokens: string[],
  documentFrequency: Map<string, number>,
  chunkCount: number,
  averageLength: number,
): number {
  let score = 0;
  for (const queryToken of queryTokens) {
    const termFrequency = indexedChunk.tokenCounts.get(queryToken);
    if (termFrequency === undefined) {
      continue;
    }
    const frequency = documentFrequency.get(queryToken) ?? 0;
    const inverseDocumentFrequency = Math.log(
      1 + (chunkCount - frequency + 0.5) / (frequency + 0.5),
    );
    const lengthNormalization =
      1 - BM25_B + BM25_B * (indexedChunk.length / Math.max(averageLength, 1));
    score +=
      inverseDocumentFrequency *
      ((termFrequency * (BM25_K1 + 1)) /
        (termFrequency + BM25_K1 * lengthNormalization));
  }
  return score;
}

function scoreRerankBoosts(
  chunk: PolicyChunk,
  queryTokens: string[],
  normalizedQuery: string,
): number {
  let boost = 0;
  if (normalizedQuery.length > 0) {
    if (normalizeQueryText(chunk.text).includes(normalizedQuery)) {
      boost += EXACT_TEXT_BOOST;
    }
    if (normalizeQueryText(chunk.title).includes(normalizedQuery)) {
      boost += EXACT_TITLE_BOOST;
    }
  }

  const normalizedTags = chunk.tags.map(tag => tag.toLowerCase());
  for (const queryToken of queryTokens) {
    if (normalizedTags.some(tag => tag.includes(queryToken) || queryToken.includes(tag))) {
      boost += TAG_MATCH_BOOST;
    }
  }
  return boost;
}

function tokenizeForSearch(text: string): string[] {
  const normalizedText = text.toLowerCase();
  const tokens: string[] = [...(normalizedText.match(LATIN_WORD_PATTERN) ?? [])];

  for (const cjkRun of normalizedText.match(CJK_RUN_PATTERN) ?? []) {
    if (cjkRun.length === 1) {
      tokens.push(cjkRun);
      continue;
    }
    for (let runIndex = 0; runIndex < cjkRun.length - 1; runIndex += 1) {
      tokens.push(cjkRun.slice(runIndex, runIndex + 2));
    }
  }

  return tokens;
}

function normalizeQueryText(text: string): string {
  return text.toLowerCase().replace(WHITESPACE_PATTERN, '');
}

function comparePolicyHits(leftHit: PolicyHit, rightHit: PolicyHit): number {
  if (rightHit.score !== leftHit.score) {
    return rightHit.score - leftHit.score;
  }
  if (leftHit.status !== rightHit.status) {
    return leftHit.status === 'current' ? -1 : 1;
  }
  const effectiveOrder =
    Date.parse(rightHit.effective_from) - Date.parse(leftHit.effective_from);
  if (effectiveOrder !== 0) {
    return effectiveOrder;
  }
  return leftHit.clause_id.localeCompare(rightHit.clause_id);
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
