import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import type { SessionToolContext } from '../../../../context.ts';
import { appendApprovalDecision } from '../../review/store.ts';

const [workspacePath, requestId, decision, decidedBy, startAtRaw] = process.argv.slice(2);

if (
  !workspacePath ||
  !requestId ||
  (decision !== 'approved' && decision !== 'denied') ||
  !decidedBy
) {
  console.error(
    'usage: decision-worker <workspace> <requestId> <approved|denied> <decidedBy> <startAtMs>',
  );
  process.exit(2);
}

const startAt = Number(startAtRaw);
const sleepBuffer = new Int32Array(new SharedArrayBuffer(4));

while (Number.isFinite(startAt) && Date.now() < startAt) {
  try {
    Atomics.wait(sleepBuffer, 0, 0, 5);
  } catch {
    // Busy-wait fallback if Atomics.wait is unavailable.
  }
}

const ctx = {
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

const result = appendApprovalDecision(ctx, 'CLM-0001', {
  requestId,
  decision,
  decidedBy,
  decidedAt: new Date().toISOString(),
});

console.log(JSON.stringify({ status: result.status }));
