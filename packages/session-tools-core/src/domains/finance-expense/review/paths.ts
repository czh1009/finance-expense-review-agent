import { join } from 'node:path';
import type { SessionToolContext } from '../../../context.ts';

export function resolveReviewDirectoryPath(ctx: SessionToolContext): string {
  return join(ctx.workspacePath, 'data', 'finance', 'reviews');
}

export function resolveReviewLockDirectoryPath(ctx: SessionToolContext): string {
  return join(resolveReviewDirectoryPath(ctx), '.locks');
}
