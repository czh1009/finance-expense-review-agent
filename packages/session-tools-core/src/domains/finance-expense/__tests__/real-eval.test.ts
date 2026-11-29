import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  existsSync,
  mkdirSync,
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
import { handleExpenseCheckClaim } from '../../../handlers/finance/check-claim.ts';
import {
  evaluateRealDataset,
  parseRealDatasetCsv,
} from '../eval/real-dataset.ts';
import { runRealBenchmarkGate } from '../eval/real-gate.ts';
import { runEvalRealCli } from '../cli/eval-real.ts';

const fixedCurrentTime = new Date('2026-11-29T08:00:00Z');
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

async function createReviewedClaim(claimId: string): Promise<string> {
  const toolResult = await handleExpenseCheckClaim(buildContext(), { claimId });
  return (toolResult.structuredContent as Record<string, unknown>).review_id as string;
}

function rewriteTraceConclusion(
  reviewId: string,
  overall: 'pass' | 'fail' | 'insufficient_evidence',
  anomalyCandidates: string[],
): void {
  const tracePath = join(workspacePath, 'data', 'finance', 'reviews', `${reviewId}.json`);
  const trace = JSON.parse(readFileSync(tracePath, 'utf8')) as {
    conclusion: Record<string, unknown>;
    checks: unknown[];
  };
  trace.conclusion = {
    ...trace.conclusion,
    overall,
    anomaly_candidates: anomalyCandidates,
  };
  trace.checks = [];
  writeFileSync(tracePath, JSON.stringify(trace, null, 2), 'utf8');
}

function writeCasesCsv(content: string): string {
  const evalDirectoryPath = join(workspacePath, 'data', 'finance', 'eval');
  mkdirSync(evalDirectoryPath, { recursive: true });
  const casesFilePath = join(evalDirectoryPath, 'cases.csv');
  writeFileSync(casesFilePath, content, 'utf8');
  return casesFilePath;
}

beforeEach(() => {
  workspacePath = mkdtempSync(join(tmpdir(), 'finance-real-eval-'));
});

afterEach(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

describe('real labeled dataset', () => {
  it('parses cases.csv and normalizes annotation dates', () => {
    const cases = parseRealDatasetCsv(
      [
        'claim_id,anomaly_type,expected_conclusion,annotator,annotated_at',
        'CLM-0001,duplicate,fail,alice,2026-11-29',
        'CLM-0002,duplicate,pass,bob,2026-11-29T10:00:00+08:00',
      ].join('\n'),
    );

    expect(cases).toHaveLength(2);
    expect(cases[0]?.annotated_at).toBe('2026-11-29T00:00:00+08:00');
    expect(cases[1]?.expected_conclusion).toBe('pass');
  });

  it('rejects missing columns, duplicate claim ids and invalid conclusions', () => {
    expect(() =>
      parseRealDatasetCsv('claim_id,anomaly_type\nCLM-1,duplicate'),
    ).toThrow('missing column');

    expect(() =>
      parseRealDatasetCsv(
        [
          'claim_id,anomaly_type,expected_conclusion,annotator,annotated_at',
          'CLM-1,duplicate,fail,alice,2026-11-29',
          'CLM-1,duplicate,pass,bob,2026-11-29',
        ].join('\n'),
      ),
    ).toThrow('duplicate claim_id');

    expect(() =>
      parseRealDatasetCsv(
        [
          'claim_id,anomaly_type,expected_conclusion,annotator,annotated_at',
          'CLM-1,duplicate,maybe,alice,2026-11-29',
        ].join('\n'),
      ),
    ).toThrow('invalid real dataset row');
  });

  it('evaluates stored traces and gates the result', async () => {
    const failedReviewId = await createReviewedClaim('CLM-0001');
    const passedReviewId = await createReviewedClaim('CLM-0002');
    rewriteTraceConclusion(failedReviewId, 'fail', ['duplicate_claim']);
    rewriteTraceConclusion(passedReviewId, 'pass', []);

    const cases = parseRealDatasetCsv(
      [
        'claim_id,anomaly_type,expected_conclusion,annotator,annotated_at',
        'CLM-0001,duplicate,fail,alice,2026-11-29',
        'CLM-0002,duplicate,pass,bob,2026-11-29',
      ].join('\n'),
    );
    const evaluation = evaluateRealDataset(buildContext(), cases);

    expect(evaluation.metrics.dataset).toBe('real-anonymized');
    expect(evaluation.metrics.evaluated_cases).toBe(2);
    expect(evaluation.metrics.missing_trace_count).toBe(0);
    expect(evaluation.metrics.detection_rate.duplicate).toBe(1);
    expect(evaluation.metrics.false_positive_rate).toBe(0);
    expect(evaluation.metrics.evidence_coverage).toBe(1);
    expect(evaluation.caseFailures).toEqual([]);

    const gateResult = runRealBenchmarkGate(evaluation);
    expect(gateResult.passed).toBe(true);
    expect(gateResult.failures).toEqual([]);
  });

  it('reports missing traces and writes the eval-real report', async () => {
    const failedReviewId = await createReviewedClaim('CLM-0001');
    rewriteTraceConclusion(failedReviewId, 'fail', ['duplicate_claim']);
    const casesFilePath = writeCasesCsv(
      [
        'claim_id,anomaly_type,expected_conclusion,annotator,annotated_at',
        'CLM-0001,duplicate,fail,alice,2026-11-29',
        'CLM-9999,duplicate,fail,bob,2026-11-29',
      ].join('\n'),
    );

    const cliResult = runEvalRealCli({
      workspacePath,
      casesFilePath,
      readCurrentTime: () => fixedCurrentTime,
    });

    expect(cliResult.report.dataset).toBe('real-anonymized');
    expect(cliResult.report.metrics.missing_trace_count).toBe(1);
    expect(cliResult.report.passed).toBe(false);
    expect(cliResult.report.failures.some(failure => failure.metric === 'review_trace')).toBe(true);
    expect(existsSync(cliResult.report_path)).toBe(true);
    expect(JSON.parse(readFileSync(cliResult.report_path, 'utf8')).dataset).toBe(
      'real-anonymized',
    );
  });
});
