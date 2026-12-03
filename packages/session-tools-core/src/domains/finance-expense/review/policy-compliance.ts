import type { CheckStatus } from '../schema/common.ts';
import type { ExpenseClaim } from '../schema/claim.ts';
import { lookupPoliciesByTags } from '../knowledge/policy-library.ts';
import type { PolicyHit } from '../knowledge/policy-library.ts';

export const DEFAULT_POLICY_BUDGET_THRESHOLD_MINOR = 50000;

export interface PolicyComplianceResult {
  check: 'policy_compliance';
  status: CheckStatus;
  reason: string;
  required_tags: string[];
  citations: PolicyHit[];
  missing_tags: string[];
  expired_tags: string[];
}

export function deriveRequiredPolicyTags(
  claim: ExpenseClaim,
  budgetThresholdMinor = DEFAULT_POLICY_BUDGET_THRESHOLD_MINOR,
): string[] {
  const requiredTags = new Set<string>(['invoice', 'tax']);
  if (claim.travel_id !== undefined) {
    requiredTags.add('travel');
    requiredTags.add('accommodation');
  }
  if (claim.contract_id !== undefined) {
    requiredTags.add('contract');
    requiredTags.add('project');
  }
  if (claim.amount.amount_minor >= budgetThresholdMinor) {
    requiredTags.add('budget');
  }
  return [...requiredTags];
}

export function checkPolicyCompliance(
  claim: ExpenseClaim,
  policiesDirectoryPath?: string,
  readCurrentTime: () => Date = () => new Date(),
  requiredTags?: string[],
): PolicyComplianceResult {
  const resolvedRequiredTags = requiredTags ?? deriveRequiredPolicyTags(claim);
  const policyHits = lookupPoliciesByTags(
    resolvedRequiredTags,
    policiesDirectoryPath,
    readCurrentTime,
    true,
  );
  const currentHits = policyHits.filter(policyHit => policyHit.status === 'current');
  const expiredHits = policyHits.filter(policyHit => policyHit.status === 'expired');
  const currentTags = new Set(currentHits.flatMap(policyHit => policyHit.tags));
  const expiredTagsCovered = new Set(expiredHits.flatMap(policyHit => policyHit.tags));
  const missingTags = resolvedRequiredTags.filter(
    requiredTag =>
      !currentTags.has(requiredTag) && !expiredTagsCovered.has(requiredTag),
  );
  const expiredTags = resolvedRequiredTags.filter(
    requiredTag => !currentTags.has(requiredTag) && expiredTagsCovered.has(requiredTag),
  );

  if (expiredTags.length > 0) {
    return {
      check: 'policy_compliance',
      status: 'fail',
      reason: `policy coverage expired for tags: ${expiredTags.join(', ')}`,
      required_tags: resolvedRequiredTags,
      citations: [...currentHits, ...expiredHits],
      missing_tags: missingTags,
      expired_tags: expiredTags,
    };
  }

  if (missingTags.length > 0) {
    return {
      check: 'policy_compliance',
      status: 'insufficient_evidence',
      reason: `no policy clause covers tags: ${missingTags.join(', ')}`,
      required_tags: resolvedRequiredTags,
      citations: [...currentHits, ...expiredHits],
      missing_tags: missingTags,
      expired_tags: expiredTags,
    };
  }

  return {
    check: 'policy_compliance',
    status: 'pass',
    reason: `current policy coverage found for tags: ${resolvedRequiredTags.join(', ')}`,
    required_tags: resolvedRequiredTags,
    citations: currentHits,
    missing_tags: [],
    expired_tags: [],
  };
}
