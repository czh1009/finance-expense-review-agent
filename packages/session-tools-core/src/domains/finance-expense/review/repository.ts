import type { SessionToolContext } from '../../../context.ts';
import {
  readReviewTrace,
  resolveReviewDirectoryPath,
  writeReviewTrace,
} from './store.ts';
import type { ReviewTrace } from './trace.ts';

export const DEFAULT_REVIEW_PAGE_LIMIT = 50;
export const MAX_REVIEW_PAGE_LIMIT = 200;

export interface ReviewTraceListOptions {
  claimId?: string;
  limit?: number;
  cursor?: string;
}

export interface ReviewTracePage {
  items: ReviewTrace[];
  next_cursor?: string;
  files_read: number;
  total_candidates: number;
}

export interface ReviewTraceRepository {
  get(reviewId: string): ReviewTrace | null;
  list(options?: ReviewTraceListOptions): ReviewTracePage;
  put(trace: ReviewTrace): boolean;
}

const REVIEW_FILE_SUFFIX = '.json';

export function createJsonReviewTraceRepository(
  ctx: SessionToolContext,
): ReviewTraceRepository {
  return {
    get(reviewId: string): ReviewTrace | null {
      return readReviewTrace(ctx, reviewId);
    },
    list(options: ReviewTraceListOptions = {}): ReviewTracePage {
      return listReviewTracePage(ctx, options);
    },
    put(trace: ReviewTrace): boolean {
      return writeReviewTrace(ctx, trace);
    },
  };
}

export function listReviewTracePage(
  ctx: SessionToolContext,
  options: ReviewTraceListOptions = {},
): ReviewTracePage {
  const reviewDirectoryPath = resolveReviewDirectoryPath(ctx);
  if (!ctx.fs.exists(reviewDirectoryPath)) {
    return { items: [], files_read: 0, total_candidates: 0 };
  }

  const limit = normalizePageLimit(options.limit);
  const reviewFileNames = ctx.fs
    .readdir(reviewDirectoryPath)
    .filter((fileName: string) => fileName.endsWith(REVIEW_FILE_SUFFIX));

  if (options.claimId !== undefined) {
    return listClaimReviewTracePage(
      ctx,
      reviewDirectoryPath,
      reviewFileNames,
      options.claimId,
      limit,
      options.cursor,
    );
  }

  return listAllReviewTracePage(
    ctx,
    reviewDirectoryPath,
    reviewFileNames,
    limit,
    options.cursor,
  );
}

function listClaimReviewTracePage(
  ctx: SessionToolContext,
  reviewDirectoryPath: string,
  reviewFileNames: string[],
  claimId: string,
  limit: number,
  cursor?: string,
): ReviewTracePage {
  const claimPrefix = `${claimId}-`;
  const claimFileNames = reviewFileNames
    .filter(fileName => fileName.startsWith(claimPrefix))
    .sort((leftFileName, rightFileName) =>
      rightFileName.localeCompare(leftFileName),
    );
  const startIndex = resolveCursorIndex(claimFileNames, cursor);
  if (startIndex === undefined) {
    return { items: [], files_read: 0, total_candidates: claimFileNames.length };
  }

  const pageFileNames = claimFileNames.slice(startIndex, startIndex + limit);
  const items = pageFileNames
    .map(fileName => readReviewTrace(ctx, toReviewId(fileName)))
    .filter((trace): trace is ReviewTrace => trace !== null);
  const nextIndex = startIndex + pageFileNames.length;
  const nextCursor =
    nextIndex < claimFileNames.length
      ? toReviewId(pageFileNames[pageFileNames.length - 1] ?? '')
      : undefined;

  return {
    items,
    ...(nextCursor === undefined ? {} : { next_cursor: nextCursor }),
    files_read: pageFileNames.length,
    total_candidates: claimFileNames.length,
  };
}

function listAllReviewTracePage(
  ctx: SessionToolContext,
  reviewDirectoryPath: string,
  reviewFileNames: string[],
  limit: number,
  cursor?: string,
): ReviewTracePage {
  const traces: ReviewTrace[] = [];
  for (const fileName of reviewFileNames) {
    const trace = readReviewTrace(ctx, toReviewId(fileName));
    if (trace) {
      traces.push(trace);
    }
  }

  traces.sort(compareReviewTraces);
  const startIndex = resolveTraceCursorIndex(traces, cursor);
  if (startIndex === undefined) {
    return {
      items: [],
      files_read: reviewFileNames.length,
      total_candidates: traces.length,
    };
  }

  const pageItems = traces.slice(startIndex, startIndex + limit);
  const nextIndex = startIndex + pageItems.length;
  const nextCursor =
    nextIndex < traces.length ? pageItems[pageItems.length - 1]?.review_id : undefined;

  return {
    items: pageItems,
    ...(nextCursor === undefined ? {} : { next_cursor: nextCursor }),
    files_read: reviewFileNames.length,
    total_candidates: traces.length,
  };
}

function normalizePageLimit(limit?: number): number {
  if (limit === undefined || !Number.isInteger(limit) || limit < 1) {
    return DEFAULT_REVIEW_PAGE_LIMIT;
  }
  return Math.min(limit, MAX_REVIEW_PAGE_LIMIT);
}

function resolveCursorIndex(
  sortedFileNames: string[],
  cursor?: string,
): number | undefined {
  if (cursor === undefined) {
    return 0;
  }
  const cursorIndex = sortedFileNames.indexOf(`${cursor}${REVIEW_FILE_SUFFIX}`);
  return cursorIndex === -1 ? undefined : cursorIndex + 1;
}

function resolveTraceCursorIndex(
  sortedTraces: ReviewTrace[],
  cursor?: string,
): number | undefined {
  if (cursor === undefined) {
    return 0;
  }
  const cursorIndex = sortedTraces.findIndex(trace => trace.review_id === cursor);
  return cursorIndex === -1 ? undefined : cursorIndex + 1;
}

function compareReviewTraces(leftTrace: ReviewTrace, rightTrace: ReviewTrace): number {
  const startedOrder =
    Date.parse(rightTrace.started_at) - Date.parse(leftTrace.started_at);
  if (startedOrder !== 0) {
    return startedOrder;
  }
  return rightTrace.review_id.localeCompare(leftTrace.review_id);
}

function toReviewId(reviewFileName: string): string {
  return reviewFileName.slice(0, -REVIEW_FILE_SUFFIX.length);
}
