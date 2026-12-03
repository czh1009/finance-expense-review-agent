import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluateTrajectory, runTrajectoryGate } from '../eval/trajectory.ts';

const report = await evaluateTrajectory();
const gateResult = runTrajectoryGate(report);
const reportPath = join(import.meta.dir, '..', '..', '..', '..', 'eval-trajectory-report.json');
writeFileSync(
  reportPath,
  `${JSON.stringify({ ...report, gate: { passed: gateResult.passed, failures: gateResult.failures } }, null, 2)}\n`,
  'utf8',
);

console.log(`Finance trajectory report: ${reportPath}`);
console.log(
  `dataset=${report.dataset} cases=${report.total_cases} pass_rate=${report.trajectory_pass_rate} tool_selection=${report.tool_selection_accuracy} evidence=${report.evidence_coverage} approval=${report.approval_correctness} badcases=${report.badcases.length}`,
);
console.log(
  `real_dataset required=${report.real_dataset.required} available=${report.real_dataset.available} status=${report.real_dataset.status}`,
);

if (!gateResult.passed) {
  for (const failure of gateResult.failures) {
    console.error(
      `${failure.case_id ?? failure.metric}: expected ${failure.expected}, actual ${failure.actual}`,
    );
  }
  process.exitCode = 1;
}
