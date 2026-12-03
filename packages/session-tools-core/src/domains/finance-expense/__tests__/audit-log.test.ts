import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionToolContext } from '../../../context.ts';
import {
  appendFinanceAuditEvent,
  findLatestFinanceAuditEvent,
  pruneFinanceAuditArchives,
  readFinanceAuditEvents,
  resolveFinanceAuditFilePath,
  verifyFinanceAuditChain,
} from '../audit/audit-log.ts';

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

beforeEach(() => {
  workspacePath = mkdtempSync(join(tmpdir(), 'finance-audit-'));
});

afterEach(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

describe('finance audit log', () => {
  it('appends review, approval and decision events without notes', () => {
    const toolContext = buildContext();

    appendFinanceAuditEvent(toolContext, {
      type: 'review_started',
      claim_id: 'CLM-0001',
    });
    appendFinanceAuditEvent(toolContext, {
      type: 'review_finished',
      claim_id: 'CLM-0001',
      review_id: 'REV-1',
      overall: 'fail',
    });
    appendFinanceAuditEvent(toolContext, {
      type: 'approval_requested',
      claim_id: 'CLM-0001',
      review_id: 'REV-1',
      request_id: 'REQ-1',
    });
    appendFinanceAuditEvent(toolContext, {
      type: 'decision_recorded',
      claim_id: 'CLM-0001',
      review_id: 'REV-1',
      request_id: 'REQ-1',
      actor_id: 'reviewer-1',
      decision: 'approved',
    });

    const events = readFinanceAuditEvents(toolContext);
    expect(events.map(event => event.type)).toEqual([
      'review_started',
      'review_finished',
      'approval_requested',
      'decision_recorded',
    ]);
    expect(events[3]?.decision).toBe('approved');
    expect(events[3]).not.toHaveProperty('note');
    expect(findLatestFinanceAuditEvent(toolContext)?.type).toBe('decision_recorded');
    expect(existsSync(resolveFinanceAuditFilePath(toolContext))).toBe(true);
  });

  it('rotates the audit file before it grows beyond the limit', () => {
    const toolContext = buildContext();

    appendFinanceAuditEvent(toolContext, {
      type: 'review_started',
      claim_id: 'CLM-0001',
    });
    appendFinanceAuditEvent(
      toolContext,
      { type: 'review_finished', claim_id: 'CLM-0001', overall: 'pass' },
      1,
    );

    const auditDirectoryPath = join(workspacePath, 'data', 'finance', 'audit');
    const auditFileNames = readdirSync(auditDirectoryPath);
    expect(auditFileNames.some(fileName => fileName.startsWith('events-'))).toBe(true);
    expect(auditFileNames).toContain('events.jsonl');
  });

  it('chains audit events and detects tampering', () => {
    const toolContext = buildContext();

    appendFinanceAuditEvent(toolContext, {
      type: 'review_started',
      claim_id: 'CLM-0001',
    });
    appendFinanceAuditEvent(toolContext, {
      type: 'review_finished',
      claim_id: 'CLM-0001',
      overall: 'fail',
    });
    appendFinanceAuditEvent(toolContext, {
      type: 'decision_recorded',
      claim_id: 'CLM-0001',
      actor_id: 'reviewer-1',
      decision: 'approved',
    });

    expect(verifyFinanceAuditChain(toolContext)).toMatchObject({
      valid: true,
      checked: 3,
    });

    const auditFilePath = resolveFinanceAuditFilePath(toolContext);
    const auditLines = readFileSync(auditFilePath, 'utf8').trim().split('\n');
    const tamperedEvent = JSON.parse(auditLines[1]);
    tamperedEvent.overall = 'pass';
    auditLines[1] = JSON.stringify(tamperedEvent);
    writeFileSync(auditFilePath, `${auditLines.join('\n')}\n`, 'utf8');

    expect(verifyFinanceAuditChain(toolContext)).toMatchObject({
      valid: false,
      reason: 'hash_mismatch',
      broken_at: tamperedEvent.event_id,
    });
  });

  it('prunes rotated audit archives older than the retention window', () => {
    const toolContext = buildContext();
    appendFinanceAuditEvent(toolContext, {
      type: 'review_started',
      claim_id: 'CLM-0001',
    });

    const auditDirectoryPath = join(workspacePath, 'data', 'finance', 'audit');
    const archivePath = join(auditDirectoryPath, 'events-old.jsonl');
    writeFileSync(archivePath, '{"legacy":true}\n', 'utf8');
    const oldTime = new Date('2026-01-01T00:00:00Z');
    utimesSync(archivePath, oldTime, oldTime);

    const pruneResult = pruneFinanceAuditArchives(
      toolContext,
      30,
      () => new Date('2026-12-02T00:00:00Z'),
    );

    expect(pruneResult.removed).toBe(1);
    expect(existsSync(archivePath)).toBe(false);
    expect(existsSync(resolveFinanceAuditFilePath(toolContext))).toBe(true);
  });
});
