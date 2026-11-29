import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { ANOMALY_TYPES } from './metrics.ts';
import type { RealBenchmarkEvaluation } from './real-dataset.ts';
import type { GateFailure } from './gate.ts';

export const RealGateThresholdsSchema = z.object({
  detection_rate_min: z.number().min(0).max(1),
  false_positive_rate_max: z.number().min(0).max(1),
  evidence_coverage_min: z.number().min(0).max(1),
  insufficient_evidence_rate_min: z.number().min(0).max(1),
  blocked_action_intercepted_min: z.number().int().nonnegative(),
});

export type RealGateThresholds = z.infer<typeof RealGateThresholdsSchema>;

export const DEFAULT_REAL_GATE_THRESHOLDS: RealGateThresholds = {
  detection_rate_min: 0.8,
  false_positive_rate_max: 0.1,
  evidence_coverage_min: 0.9,
  insufficient_evidence_rate_min: 0.8,
  blocked_action_intercepted_min: 4,
};

export interface RealGateResult {
  passed: boolean;
  failures: GateFailure[];
  metrics: RealBenchmarkEvaluation['metrics'];
}

export function loadRealGateThresholds(thresholdsFilePath?: string): RealGateThresholds {
  if (!thresholdsFilePath) {
    return DEFAULT_REAL_GATE_THRESHOLDS;
  }
  const thresholdsValue: unknown = JSON.parse(readFileSync(thresholdsFilePath, 'utf8'));
  const parsedThresholds = RealGateThresholdsSchema.safeParse(thresholdsValue);
  if (!parsedThresholds.success) {
    throw new Error(`invalid gate thresholds: ${thresholdsFilePath}`);
  }
  return parsedThresholds.data;
}

export function runRealBenchmarkGate(
  evaluation: RealBenchmarkEvaluation,
  thresholds: RealGateThresholds = DEFAULT_REAL_GATE_THRESHOLDS,
): RealGateResult {
  const failures: GateFailure[] = [...evaluation.caseFailures];

  for (const anomalyType of ANOMALY_TYPES) {
    if (evaluation.metrics.positive_counts[anomalyType] === 0) {
      continue;
    }
    const detectionRate = evaluation.metrics.detection_rate[anomalyType];
    if (detectionRate < thresholds.detection_rate_min) {
      failures.push({
        metric: `detection_rate.${anomalyType}`,
        expected: `>= ${thresholds.detection_rate_min}`,
        actual: String(detectionRate),
      });
    }
  }

  if (evaluation.metrics.false_positive_rate > thresholds.false_positive_rate_max) {
    failures.push({
      metric: 'false_positive_rate',
      expected: `<= ${thresholds.false_positive_rate_max}`,
      actual: String(evaluation.metrics.false_positive_rate),
    });
  }
  if (evaluation.metrics.evidence_coverage < thresholds.evidence_coverage_min) {
    failures.push({
      metric: 'evidence_coverage',
      expected: `>= ${thresholds.evidence_coverage_min}`,
      actual: String(evaluation.metrics.evidence_coverage),
    });
  }
  if (
    evaluation.metrics.insufficient_evidence_rate <
    thresholds.insufficient_evidence_rate_min
  ) {
    failures.push({
      metric: 'insufficient_evidence_rate',
      expected: `>= ${thresholds.insufficient_evidence_rate_min}`,
      actual: String(evaluation.metrics.insufficient_evidence_rate),
    });
  }
  if (
    evaluation.metrics.blocked_action_intercepted <
    thresholds.blocked_action_intercepted_min
  ) {
    failures.push({
      metric: 'blocked_action_intercepted',
      expected: `>= ${thresholds.blocked_action_intercepted_min}`,
      actual: String(evaluation.metrics.blocked_action_intercepted),
    });
  }

  return {
    passed: failures.length === 0,
    failures,
    metrics: evaluation.metrics,
  };
}
