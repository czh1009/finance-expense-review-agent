import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluatePolicyRetrieval } from '../eval/policy-retrieval.ts';

const report = evaluatePolicyRetrieval();
const reportPath = join(import.meta.dir, '..', '..', '..', '..', 'eval-policy-report.json');
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

console.log(`Finance policy retrieval report: ${reportPath}`);
console.log(
  `dataset=${report.dataset} coverage=${report.covered}/${report.total} citation_validity=${report.citation_validity} expired_as_current=${report.expired_returned_as_current} invented=${report.invented_clauses}`,
);

if (report.covered !== report.total || report.expired_returned_as_current > 0 || report.invented_clauses > 0) {
  process.exitCode = 1;
}
