import { createHash } from 'node:crypto';
import {
  closeSync,
  mkdirSync,
  openSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import type { SessionToolContext } from '../../../context.ts';
import { isPathWithinDirectoryForCreation } from '../../../runtime/path-security.ts';
import { resolveReviewLockDirectoryPath } from './paths.ts';

const LOCK_RETRY_DELAY_MS = 10;
const LOCK_TIMEOUT_MS = 5_000;
const LOCK_STALE_MS = 30_000;

const sleepBuffer = new Int32Array(new SharedArrayBuffer(4));

export class ReviewLockTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReviewLockTimeoutError';
  }
}

/**
 * Serialize read-modify-write operations for one claim across processes.
 *
 * The lock file is created with O_EXCL. A stale lock left by a crashed process
 * is removed after LOCK_STALE_MS. The lock is always released in finally.
 */
export function withClaimReviewLock<T>(
  ctx: SessionToolContext,
  claimId: string,
  operation: () => T,
): T {
  const lockDirectoryPath = resolveReviewLockDirectoryPath(ctx);
  const lockFilePath = join(lockDirectoryPath, `${hashClaimId(claimId)}.lock`);

  if (!isPathWithinDirectoryForCreation(lockFilePath, ctx.workspacePath)) {
    throw new ReviewLockTimeoutError(`Review lock path escapes workspace for claim ${claimId}`);
  }

  mkdirSync(lockDirectoryPath, { recursive: true });

  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  let lockFileDescriptor: number | null = null;

  while (lockFileDescriptor === null) {
    try {
      lockFileDescriptor = openSync(lockFilePath, 'wx');
    } catch (error) {
      if (!isAlreadyExistsError(error)) {
        throw error;
      }
      if (isStaleLock(lockFilePath)) {
        try {
          unlinkSync(lockFilePath);
        } catch {
          // Another process may have removed the stale lock first.
        }
        continue;
      }
      if (Date.now() >= deadline) {
        throw new ReviewLockTimeoutError(
          `Timed out waiting for review lock on claim ${claimId}`,
        );
      }
      sleepSync(LOCK_RETRY_DELAY_MS);
    }
  }

  try {
    writeSync(
      lockFileDescriptor,
      JSON.stringify({ pid: process.pid, acquired_at: new Date().toISOString() }),
    );
    return operation();
  } finally {
    try {
      closeSync(lockFileDescriptor);
    } catch {
      // Ignore close failures; the lock file is removed below.
    }
    try {
      unlinkSync(lockFilePath);
    } catch {
      // Ignore missing lock files; a stale cleanup may have removed it.
    }
  }
}

function hashClaimId(claimId: string): string {
  return createHash('sha256').update(claimId).digest('hex').slice(0, 24);
}

function isAlreadyExistsError(error: unknown): boolean {
  return (error as { code?: string }).code === 'EEXIST';
}

function isStaleLock(lockFilePath: string): boolean {
  try {
    return Date.now() - statSync(lockFilePath).mtimeMs > LOCK_STALE_MS;
  } catch {
    return false;
  }
}

function sleepSync(milliseconds: number): void {
  try {
    Atomics.wait(sleepBuffer, 0, 0, milliseconds);
  } catch {
    const endTime = Date.now() + milliseconds;
    while (Date.now() < endTime) {
      // Busy-wait fallback for runtimes without Atomics.wait on the main thread.
    }
  }
}
