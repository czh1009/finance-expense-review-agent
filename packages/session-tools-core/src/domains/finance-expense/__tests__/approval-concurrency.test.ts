import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionToolContext } from '../../../context.ts';
import type { ToolResult } from '../../../types.ts';
import { ReviewTraceSchema } from '../review/trace.ts';
import { handleExpenseCheckClaim } from '../../../handlers/finance/check-claim.ts';
import { handleExpenseRequestReviewAction } from '../../../handlers/finance/review-action.ts';

let workspacePath = '';

function buildContext(): SessionToolContext {
  return {
    workspacePath,
    fs: {
      exists: (filePath: string) => existsSync(filePath),
      readFile: (filePath: string) => readFileSync(filePath, 'utf8'),
      readFileBuffer: (filePath: string) => readFileSync(filePath),
      writeFile: (filePath: string, content: string) => writeFileSync(filePath, content),
      isDirectory: (filePath: string) => statSync(filePath).isDirectory(),
      readdir: (filePath: string) => readdirSync(filePath),
      stat: (filePath: string) => statSync(filePath),
    },
  } as unknown as SessionToolContext;
}

function readStructuredResult(toolResult: ToolResult): Record<string, unknown> {
  return toolResult.structuredContent as Record<string, unknown>;
}

function readTraceFile(reviewId: string) {
  const traceFilePath = join(workspacePath, 'data', 'finance', 'reviews', `${reviewId}.json`);
  return JSON.parse(readFileSync(traceFilePath, 'utf8'));
}

async function createPendingApprovalRequest() {
  const checkResult = await handleExpenseCheckClaim(buildContext(), { claimId: 'CLM-0001' });
  const reviewId = readStructuredResult(checkResult).review_id as string;
  const actionResult = await handleExpenseRequestReviewAction(buildContext(), {
    claimId: 'CLM-0001',
    action: 'request_supplement',
    anomalyType: 'duplicate',
    evidenceRefs: ['claim:CLM-0001'],
    suggestedAction: 'ask the employee for the missing invoice copy',
    impactAmount: { amount_minor: 128000, currency: 'CNY' },
    impactProject: 'PRJ-ALPHA',
  });
  const requestId = readStructuredResult(actionResult).request_id as string;

  return { reviewId, requestId };
}

function runDecisionWorker(args: string[]): Promise<{ status: string; stderr: string }> {
  const workerPath = join(import.meta.dir, 'helpers', 'decision-worker.ts');

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['run', workerPath, ...args], {
      cwd: process.cwd(),
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error('decision worker timed out'));
    }, 15_000);

    child.stdout.on('data', chunk => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', chunk => {
      stderr += chunk.toString();
    });
    child.on('error', error => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on('close', exitCode => {
      clearTimeout(timeout);
      if (exitCode !== 0) {
        reject(new Error(`decision worker exited ${exitCode}: ${stderr}`));
        return;
      }
      const outputLine = stdout.trim().split(/\r?\n/).filter(Boolean).pop();
      if (!outputLine) {
        reject(new Error(`decision worker produced no output: ${stderr}`));
        return;
      }
      try {
        resolve({ status: JSON.parse(outputLine).status as string, stderr });
      } catch {
        reject(new Error(`decision worker produced invalid output: ${stdout}`));
      }
    });
  });
}

beforeEach(() => {
  workspacePath = mkdtempSync(join(tmpdir(), 'finance-approval-concurrency-'));
});

afterEach(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

describe('approval decision concurrency', () => {
  it('serializes two processes deciding the same request', async () => {
    const { reviewId, requestId } = await createPendingApprovalRequest();
    const startAt = String(Date.now() + 800);

    const [firstWorker, secondWorker] = await Promise.all([
      runDecisionWorker([workspacePath, requestId, 'approved', 'EMP-9001', startAt]),
      runDecisionWorker([workspacePath, requestId, 'denied', 'EMP-9002', startAt]),
    ]);

    const workerStatuses = [firstWorker.status, secondWorker.status].sort();
    const parsedTrace = ReviewTraceSchema.parse(readTraceFile(reviewId));

    expect(workerStatuses).toEqual(['duplicate_decision', 'written']);
    expect(parsedTrace.decisions).toHaveLength(1);
    expect(parsedTrace.approval_requests[0].status).toBe('pending');
  });
});
