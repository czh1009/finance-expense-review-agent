import type { CheckResult, CheckStatus } from '../schema/common.ts';
import type { RuleInput, SupportedCheckName } from '../rules/index.ts';
import { aggregateCheckStatus, RULE_FUNCTIONS, SUPPORTED_CHECK_NAMES } from '../rules/index.ts';

export const DEFAULT_MAX_RETRIES = 2;
export const DEFAULT_MAX_COST_UNITS = 50;

export interface ReviewPlan {
  claim_id: string;
  checks: SupportedCheckName[];
  max_retries: number;
  max_cost_units: number;
  created_at: string;
}

export interface ReviewTodoItem {
  check: SupportedCheckName;
  status: 'pending' | 'done' | 'retry';
}

export interface EvidenceSufficiency {
  sufficient: boolean;
  insufficient_checks: SupportedCheckName[];
  missing_evidence_checks: SupportedCheckName[];
}

export interface ReviewAttempt {
  attempt: number;
  kind: 'act' | 'retry';
  ran_checks: SupportedCheckName[];
  overall: CheckStatus;
  insufficient_checks: SupportedCheckName[];
  missing_evidence_checks: SupportedCheckName[];
  cost_units: number;
}

export interface ReviewRunResult {
  plan: ReviewPlan;
  todo: ReviewTodoItem[];
  attempts: ReviewAttempt[];
  results: CheckResult[];
  overall: CheckStatus;
  sufficient: boolean;
  resolved: boolean;
  resolved_on_retry: boolean;
  cost_units: number;
  cost_capped: boolean;
}

export interface ReviewOrchestratorOptions {
  claimId: string;
  loadInput: (attempt: number) => Promise<RuleInput | null>;
  checks?: SupportedCheckName[];
  maxRetries?: number;
  maxCostUnits?: number;
  readCurrentTime?: () => Date;
}

export function buildReviewPlan(
  claimId: string,
  checks?: SupportedCheckName[],
  options: { maxRetries?: number; maxCostUnits?: number; readCurrentTime?: () => Date } = {},
): ReviewPlan {
  return {
    claim_id: claimId,
    checks:
      checks && checks.length > 0
        ? [...checks]
        : [...SUPPORTED_CHECK_NAMES],
    max_retries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
    max_cost_units: options.maxCostUnits ?? DEFAULT_MAX_COST_UNITS,
    created_at: (options.readCurrentTime ?? (() => new Date()))().toISOString(),
  };
}

export function verifyEvidenceSufficiency(
  checkResults: CheckResult[],
): EvidenceSufficiency {
  const insufficientChecks: SupportedCheckName[] = [];
  const missingEvidenceChecks: SupportedCheckName[] = [];

  for (const checkResult of checkResults) {
    const checkName = checkResult.check as SupportedCheckName;
    if (checkResult.status === 'insufficient_evidence') {
      insufficientChecks.push(checkName);
    }
    if (checkResult.status === 'fail' && checkResult.evidence.length === 0) {
      missingEvidenceChecks.push(checkName);
    }
  }

  return {
    sufficient: insufficientChecks.length === 0 && missingEvidenceChecks.length === 0,
    insufficient_checks: insufficientChecks,
    missing_evidence_checks: missingEvidenceChecks,
  };
}

export async function runReviewWithRetry(
  options: ReviewOrchestratorOptions,
): Promise<ReviewRunResult> {
  const readCurrentTime = options.readCurrentTime ?? (() => new Date());
  const plan = buildReviewPlan(options.claimId, options.checks, {
    maxRetries: options.maxRetries,
    maxCostUnits: options.maxCostUnits,
    readCurrentTime,
  });
  const resultsByCheck = new Map<SupportedCheckName, CheckResult>();
  const attempts: ReviewAttempt[] = [];
  const todo: ReviewTodoItem[] = plan.checks.map(check => ({
    check,
    status: 'pending',
  }));
  let pendingChecks: SupportedCheckName[] = [...plan.checks];
  let costUnits = 0;
  let costCapped = false;
  let attemptNumber = 0;

  while (pendingChecks.length > 0) {
    const isRetry = attemptNumber > 0;
    if (isRetry && attemptNumber > plan.max_retries) {
      break;
    }
    if (costUnits + 1 + pendingChecks.length > plan.max_cost_units) {
      costCapped = true;
      break;
    }

    attemptNumber += 1;
    let ruleInput: RuleInput | null = null;
    try {
      ruleInput = await options.loadInput(attemptNumber);
    } catch {
      ruleInput = null;
    }
    costUnits += 1;
    if (!ruleInput) {
      break;
    }

    const ranChecks: SupportedCheckName[] = [];
    const attemptCostStart = costUnits;
    for (const checkName of pendingChecks) {
      resultsByCheck.set(checkName, RULE_FUNCTIONS[checkName](ruleInput));
      ranChecks.push(checkName);
      costUnits += 1;
    }

    const attemptResults = ranChecks.map(checkName => {
      const checkResult = resultsByCheck.get(checkName);
      if (!checkResult) {
        throw new Error(`missing check result for ${checkName}`);
      }
      return checkResult;
    });
    const sufficiency = verifyEvidenceSufficiency(attemptResults);

    attempts.push({
      attempt: attemptNumber,
      kind: isRetry ? 'retry' : 'act',
      ran_checks: ranChecks,
      overall: aggregateCheckStatus(attemptResults),
      insufficient_checks: sufficiency.insufficient_checks,
      missing_evidence_checks: sufficiency.missing_evidence_checks,
      cost_units: costUnits - attemptCostStart,
    });

    pendingChecks = [
      ...sufficiency.insufficient_checks,
      ...sufficiency.missing_evidence_checks,
    ];

    for (const todoItem of todo) {
      if (ranChecks.includes(todoItem.check)) {
        todoItem.status = pendingChecks.includes(todoItem.check) ? 'retry' : 'done';
      }
    }
  }

  const orderedResults = plan.checks
    .map(checkName => resultsByCheck.get(checkName))
    .filter((checkResult): checkResult is CheckResult => checkResult !== undefined);
  const overall = orderedResults.length > 0
    ? aggregateCheckStatus(orderedResults)
    : 'insufficient_evidence';
  const sufficiency = verifyEvidenceSufficiency(orderedResults);

  return {
    plan,
    todo,
    attempts,
    results: orderedResults,
    overall,
    sufficient: sufficiency.sufficient,
    resolved: sufficiency.sufficient,
    resolved_on_retry: sufficiency.sufficient && attempts.length > 1,
    cost_units: costUnits,
    cost_capped: costCapped,
  };
}
