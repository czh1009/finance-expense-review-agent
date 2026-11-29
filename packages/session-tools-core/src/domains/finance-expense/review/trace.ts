import { z } from 'zod';
import {
  CheckResultSchema,
  CheckStatusSchema,
  IsoTimestampSchema,
} from '../schema/common.ts';
import { ExpenseClaimSchema } from '../schema/claim.ts';
import { InvoiceSchema } from '../schema/invoice.ts';
import { ContractSchema } from '../schema/contract.ts';
import { PurchaseOrderSchema } from '../schema/purchase-order.ts';
import { TravelRecordSchema } from '../schema/travel.ts';

export const ReviewTraceToolCallSchema = z.object({
  name: z.string().min(1),
  at: IsoTimestampSchema,
  args_digest: z.string().min(1),
  result_status: z.string().min(1),
});
export type ReviewTraceToolCall = z.infer<typeof ReviewTraceToolCallSchema>;

export const ReviewTraceApprovalRequestSchema = z.object({
  request_id: z.string().min(1),
  action: z.string().min(1),
  status: z.literal('pending'),
  payload: z.record(z.string(), z.unknown()),
  requested_at: IsoTimestampSchema,
});
export type ReviewTraceApprovalRequest = z.infer<typeof ReviewTraceApprovalRequestSchema>;

export const ReviewTraceDecisionSchema = z.object({
  request_id: z.string().min(1),
  action: z.string().min(1),
  decision: z.enum(['approved', 'denied']),
  actor: z.literal('human'),
  actor_id: z.string().min(1),
  note: z.string().optional(),
  at: IsoTimestampSchema,
});
export type ReviewTraceDecision = z.infer<typeof ReviewTraceDecisionSchema>;

export const ReviewTraceConclusionSchema = z.object({
  overall: CheckStatusSchema,
  anomaly_candidates: z.array(z.string()),
  supplement_suggestions: z.array(z.string()),
});
export type ReviewTraceConclusion = z.infer<typeof ReviewTraceConclusionSchema>;

export const ReviewTraceReviewerSchema = z.object({
  verdict: z.enum(['approve', 'reject', 'need_more_evidence']),
  reasons: z.array(z.string()),
});
export type ReviewTraceReviewer = z.infer<typeof ReviewTraceReviewerSchema>;

export const ReviewTraceInputSnapshotSchema = z.object({
  claim: ExpenseClaimSchema,
  invoices: z.array(InvoiceSchema),
  contract: ContractSchema.optional(),
  po: PurchaseOrderSchema.optional(),
  travel: TravelRecordSchema.optional(),
});
export type ReviewTraceInputSnapshot = z.infer<typeof ReviewTraceInputSnapshotSchema>;

export const ReviewTraceSchema = z.object({
  review_id: z.string().min(1),
  claim_id: z.string().min(1),
  started_at: IsoTimestampSchema,
  finished_at: IsoTimestampSchema.optional(),
  input_snapshot: ReviewTraceInputSnapshotSchema,
  tool_calls: z.array(ReviewTraceToolCallSchema),
  checks: z.array(CheckResultSchema),
  conclusion: ReviewTraceConclusionSchema,
  approval_requests: z.array(ReviewTraceApprovalRequestSchema),
  decisions: z.array(ReviewTraceDecisionSchema),
  reviewer: ReviewTraceReviewerSchema.optional(),
});
export type ReviewTrace = z.infer<typeof ReviewTraceSchema>;
