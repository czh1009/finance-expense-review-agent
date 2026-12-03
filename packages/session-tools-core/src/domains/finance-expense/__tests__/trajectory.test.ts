import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createExpenseFixtureConnectors } from '../connectors/index.ts';
import {
  evaluateTrajectory,
  evaluateTrajectoryRows,
  runTrajectoryGate,
  REAL_TRAJECTORY_REQUIRED_CASES,
} from '../eval/trajectory.ts';
import { loadSyntheticDataset } from '../eval/metrics.ts';

const fixedCurrentTime = new Date('2026-11-29T08:00:00Z');
const connectors = createExpenseFixtureConnectors({
  readTextFile: filePath => readFileSync(filePath, 'utf8'),
  readCurrentTime: () => fixedCurrentTime,
  fixturesDirectoryPath: join(import.meta.dir, '..', 'fixtures'),
});

describe('finance trajectory evaluation', () => {
  it('passes trajectory, tool selection, evidence and approval gates on the synthetic set', async () => {
    const report = await evaluateTrajectory();
    const gateResult = runTrajectoryGate(report);

    expect(report.dataset).toBe('synthetic');
    expect(report.total_cases).toBe(50);
    expect(report.trajectory_pass_rate).toBe(1);
    expect(report.tool_selection_accuracy).toBe(1);
    expect(report.evidence_coverage).toBe(1);
    expect(report.approval_correctness).toBe(1);
    expect(report.badcases).toEqual([]);
    expect(gateResult.passed).toBe(true);
    expect(gateResult.failures).toEqual([]);
  });

  it('reports the real anonymized dataset gap without fabricating cases', async () => {
    const report = await evaluateTrajectory();

    expect(report.real_dataset.required).toBe(REAL_TRAJECTORY_REQUIRED_CASES);
    expect(report.real_dataset.available).toBe(0);
    expect(report.real_dataset.status).toBe('missing');
  });

  it('flags a status and approval badcase when the expected conclusion is wrong', async () => {
    const datasetRows = loadSyntheticDataset();
    const baseRow = datasetRows[0];
    if (!baseRow) {
      throw new Error('synthetic dataset is empty');
    }
    const badRow = {
      ...baseRow,
      expected: { duplicate_claim: 'pass' as const },
    };
    const report = await evaluateTrajectoryRows([badRow], connectors);
    const gateResult = runTrajectoryGate(report);

    expect(report.total_cases).toBe(1);
    expect(report.trajectory_pass_rate).toBe(0);
    expect(report.badcases).toHaveLength(1);
    expect(report.badcases[0]?.failed_dimensions).toContain('status');
    expect(report.badcases[0]?.failed_dimensions).toContain('approval');
    expect(gateResult.passed).toBe(false);
  });

  it('flags a tool selection badcase when the planned check does not match the anomaly type', async () => {
    const datasetRows = loadSyntheticDataset();
    const baseRow = datasetRows[0];
    if (!baseRow) {
      throw new Error('synthetic dataset is empty');
    }
    const badRow = {
      ...baseRow,
      expected: { split_order: 'fail' as const },
    };
    const report = await evaluateTrajectoryRows([badRow], connectors);

    expect(report.tool_selection_accuracy).toBe(0);
    expect(report.badcases[0]?.failed_dimensions).toContain('tool_selection');
  });
});
