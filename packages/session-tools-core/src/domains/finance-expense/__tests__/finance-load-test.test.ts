import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runFinanceLoadTest } from '../cli/finance-load-test.ts';

let workspacePath = '';

beforeEach(() => {
  workspacePath = mkdtempSync(join(tmpdir(), 'finance-load-test-'));
});

afterEach(() => {
  rmSync(workspacePath, { recursive: true, force: true });
});

describe('finance load test', () => {
  it('runs import and review benchmarks and writes a report', () => {
    const report = runFinanceLoadTest({
      workspacePath,
      sizes: [50, 100],
      readCurrentTime: () => new Date('2026-11-29T08:00:00Z'),
    });

    expect(report.passed).toBe(true);
    expect(report.sizes).toEqual([50, 100]);
    expect(report.results).toHaveLength(2);
    expect(report.results.every(result => result.passed)).toBe(true);
    expect(report.results[1]?.size).toBe(100);
    expect(
      existsSync(join(workspacePath, 'data', 'finance', 'load-test-report.json')),
    ).toBe(true);
    expect(
      JSON.parse(
        readFileSync(
          join(workspacePath, 'data', 'finance', 'load-test-report.json'),
          'utf8',
        ),
      ).passed,
    ).toBe(true);
  });
});
