import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionToolContext } from '../../../context.ts';
import { isPathWithinDirectoryForCreation } from '../../../runtime/path-security.ts';
import { ensurePrivateDirectory } from '../security/permissions.ts';
import { redactInputSnapshot } from '../security/redaction.ts';
import type { ReviewTraceInputSnapshot } from '../review/trace.ts';

const ARTIFACT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export interface ContextArtifactWriteResult {
  status: 'written' | 'unavailable';
  relative_path?: string;
}

export function resolveContextDirectoryPath(ctx: SessionToolContext): string {
  return join(ctx.workspacePath, 'data', 'finance', 'context');
}

export function writeContextArtifact(
  ctx: SessionToolContext,
  artifactId: string,
  inputSnapshot: ReviewTraceInputSnapshot,
): ContextArtifactWriteResult {
  if (!ARTIFACT_ID_PATTERN.test(artifactId)) {
    return { status: 'unavailable' };
  }

  const contextDirectoryPath = resolveContextDirectoryPath(ctx);
  const artifactFilePath = join(contextDirectoryPath, `${artifactId}.json`);
  if (!isPathWithinDirectoryForCreation(artifactFilePath, ctx.workspacePath)) {
    return { status: 'unavailable' };
  }

  try {
    mkdirSync(contextDirectoryPath, { recursive: true });
    ensurePrivateDirectory(contextDirectoryPath);
    ctx.fs.writeFile(
      artifactFilePath,
      JSON.stringify(redactInputSnapshot(inputSnapshot), null, 2),
    );
    return {
      status: 'written',
      relative_path: join('data', 'finance', 'context', `${artifactId}.json`),
    };
  } catch {
    return { status: 'unavailable' };
  }
}
