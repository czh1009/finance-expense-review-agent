import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { SessionToolContext } from '../../../context.ts';
import { CheckStatusSchema } from '../schema/common.ts';
import {
  isPathWithinDirectoryForCreation,
} from '../../../runtime/path-security.ts';
import { ensurePrivateDirectory } from '../security/permissions.ts';

export const FinanceAuditEventSchema = z.object({
  event_id: z.string().min(1),
  type: z.enum([
    'review_started',
    'review_finished',
    'review_failed',
    'approval_requested',
    'decision_recorded',
  ]),
  at: z.string().min(1),
  claim_id: z.string().min(1).optional(),
  review_id: z.string().min(1).optional(),
  request_id: z.string().min(1).optional(),
  actor_id: z.string().min(1).optional(),
  decision: z.enum(['approved', 'denied']).optional(),
  overall: CheckStatusSchema.optional(),
  error_code: z.string().min(1).optional(),
});

export type FinanceAuditEvent = z.infer<typeof FinanceAuditEventSchema>;

export type FinanceAuditEventInput = Omit<FinanceAuditEvent, 'event_id' | 'at'> & {
  at?: string;
};

export type FinanceAuditAppendStatus = 'appended' | 'rejected' | 'failed';

export interface FinanceAuditAppendResult {
  status: FinanceAuditAppendStatus;
  event?: FinanceAuditEvent;
}

export const DEFAULT_AUDIT_ROTATION_BYTES = 5 * 1024 * 1024;

export function resolveFinanceAuditDirectoryPath(ctx: SessionToolContext): string {
  return join(ctx.workspacePath, 'data', 'finance', 'audit');
}

export function resolveFinanceAuditFilePath(ctx: SessionToolContext): string {
  return join(resolveFinanceAuditDirectoryPath(ctx), 'events.jsonl');
}

export function appendFinanceAuditEvent(
  ctx: SessionToolContext,
  eventInput: FinanceAuditEventInput,
  maxBytes = DEFAULT_AUDIT_ROTATION_BYTES,
): FinanceAuditAppendResult {
  const event = FinanceAuditEventSchema.safeParse({
    ...eventInput,
    event_id: randomUUID(),
    at: eventInput.at ?? new Date().toISOString(),
  });
  if (!event.success) {
    return { status: 'rejected' };
  }

  const auditDirectoryPath = resolveFinanceAuditDirectoryPath(ctx);
  const auditFilePath = resolveFinanceAuditFilePath(ctx);
  if (
    !isPathWithinDirectoryForCreation(auditDirectoryPath, ctx.workspacePath) ||
    !isPathWithinDirectoryForCreation(auditFilePath, ctx.workspacePath)
  ) {
    return { status: 'rejected' };
  }

  try {
    mkdirSync(auditDirectoryPath, { recursive: true });
    ensurePrivateDirectory(auditDirectoryPath);
    rotateAuditFileIfNeeded(auditFilePath, maxBytes, event.data.at);
    appendFileSync(auditFilePath, `${JSON.stringify(event.data)}\n`, 'utf8');
    return { status: 'appended', event: event.data };
  } catch {
    return { status: 'failed' };
  }
}

function rotateAuditFileIfNeeded(
  auditFilePath: string,
  maxBytes: number,
  eventAt: string,
): void {
  if (!existsSync(auditFilePath)) {
    return;
  }
  if (statSync(auditFilePath).size < maxBytes) {
    return;
  }
  const compactTimestamp = eventAt.replace(/[^0-9A-Za-z]/g, '');
  renameSync(auditFilePath, join(
    auditFilePath.slice(0, auditFilePath.lastIndexOf('events.jsonl')),
    `events-${compactTimestamp}-${randomUUID().slice(0, 8)}.jsonl`,
  ));
}

export function readFinanceAuditEvents(
  ctx: SessionToolContext,
  limit = 100,
): FinanceAuditEvent[] {
  const auditFilePath = resolveFinanceAuditFilePath(ctx);
  if (!existsSync(auditFilePath)) {
    return [];
  }
  if (!isPathWithinDirectoryForCreation(auditFilePath, ctx.workspacePath)) {
    return [];
  }

  const events: FinanceAuditEvent[] = [];
  for (const line of readFileSync(auditFilePath, 'utf8').split('\n')) {
    const trimmedLine = line.trim();
    if (trimmedLine.length === 0) {
      continue;
    }
    try {
      const parsedEvent = FinanceAuditEventSchema.safeParse(JSON.parse(trimmedLine));
      if (parsedEvent.success) {
        events.push(parsedEvent.data);
      }
    } catch {
      continue;
    }
  }

  return events.slice(-limit);
}

export function findLatestFinanceAuditEvent(
  ctx: SessionToolContext,
): FinanceAuditEvent | null {
  const events = readFinanceAuditEvents(ctx, 1);
  return events[0] ?? null;
}
