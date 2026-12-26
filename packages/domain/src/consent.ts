import {
  DISCLOSABLE_FIELD_IDS,
  type AffiliationRecord,
  type DisclosableFieldId,
  type ProfileRecord,
  type ReEntryRule,
  type VisitState,
} from '@kwik/contracts';
import { buildAcademicSummary } from './directory.js';

/**
 * Computes the strict intersection of requested policy fields and student-approved fields.
 * - Never includes fields the club did not request (A07).
 * - Never includes fields the student did not approve (A04).
 * - Never fills blank contact email from account login email!
 */
export function resolveApprovedProjection(params: {
  policyRequired: readonly DisclosableFieldId[];
  policyOptional: readonly DisclosableFieldId[];
  selectedFieldIds: readonly DisclosableFieldId[];
  profile: ProfileRecord;
  affiliation: AffiliationRecord | null;
}): {
  ok: boolean;
  approvedFields: DisclosableFieldId[];
  values: Partial<Record<DisclosableFieldId, string>>;
  missingRequired: DisclosableFieldId[];
  rejectedUnrequested: string[];
} {
  const allowedByPolicy = new Set<DisclosableFieldId>([
    ...params.policyRequired,
    ...params.policyOptional,
  ]);
  const rejectedUnrequested: string[] = [];
  const approvedSet = new Set<DisclosableFieldId>();

  for (const field of params.selectedFieldIds) {
    if (!(DISCLOSABLE_FIELD_IDS as readonly string[]).includes(field) || !allowedByPolicy.has(field)) {
      rejectedUnrequested.push(field);
    } else {
      approvedSet.add(field);
    }
  }

  const readField = (field: DisclosableFieldId): string => {
    switch (field) {
      case 'name':
        return params.profile.displayName.trim();
      case 'certificate_name':
        return (
          params.profile.identity?.certificateName?.trim() ||
          params.profile.identity?.fullName?.trim() ||
          params.profile.displayName.trim()
        );
      case 'email':
        return params.profile.contactEmail.trim(); // NEVER falls back to Auth login email or recovery email!
      case 'phone':
        return params.profile.phone.trim();
      case 'bio':
        return (params.profile.about?.bio ?? params.profile.bio).trim();
      case 'roll_number':
        return params.affiliation?.rollNumber ?? '';
      case 'branch':
        return params.affiliation?.branch ?? params.affiliation?.department ?? '';
      case 'year':
      case 'academic.year':
        return params.affiliation?.year ?? '';
      case 'college':
        return params.affiliation?.isVisitor
          ? 'External visitor'
          : params.affiliation?.institutionName ?? '';
      case 'academic.department':
        return params.affiliation?.department ?? params.affiliation?.branch ?? '';
      case 'academic.programme':
        return params.affiliation?.programme ?? '';
      case 'academic.classLabel':
        return params.affiliation ? buildAcademicSummary(params.affiliation).classLabel : '';
      case 'academic.section':
        return params.affiliation?.section ?? '';
      case 'academic.semester':
        return params.affiliation?.semester ?? '';
      case 'academic.batch':
        return params.affiliation?.batch ?? '';
      case 'academic.labGroup':
        return params.affiliation?.labGroup ?? '';
      case 'professional.github':
        return params.profile.professional?.github ?? '';
      case 'professional.linkedin':
        return params.profile.professional?.linkedin ?? '';
      case 'professional.portfolio':
        return params.profile.professional?.portfolio ?? '';
    }
  };

  const missingRequired: DisclosableFieldId[] = [];
  for (const req of params.policyRequired) {
    if (!approvedSet.has(req) || !readField(req)) {
      missingRequired.push(req);
    }
  }

  if (rejectedUnrequested.length > 0 || missingRequired.length > 0) {
    return {
      ok: false,
      approvedFields: [],
      values: {},
      missingRequired,
      rejectedUnrequested,
    };
  }

  const approvedFields = Array.from(approvedSet);
  const values: Partial<Record<DisclosableFieldId, string>> = {};
  for (const field of approvedFields) {
    const val = readField(field);
    if (val) {
      values[field] = val;
    }
  }

  return {
    ok: true,
    approvedFields,
    values,
    missingRequired: [],
    rejectedUnrequested: [],
  };
}

export interface VisitTransitionResult {
  allowed: boolean;
  outcome: 'enter' | 'reenter' | 'duplicate_entry' | 'exit' | 'duplicate_exit' | 'exit_without_entry' | 'reentry_blocked';
  nextState: VisitState;
  consumesSeat: boolean;
  releasesSeat: boolean;
}

/**
 * Pure visit state machine (`never_entered`, `inside`, `outside`, `closed`) (B12).
 */
export function evaluateVisitTransition(params: {
  currentState: VisitState;
  action: 'entry' | 'exit';
  reEntryRule: ReEntryRule;
  completedReEntries: number;
  maxReEntries: number | null;
  seatsFreedOnExit: boolean;
}): VisitTransitionResult {
  const { currentState, action, reEntryRule, completedReEntries, maxReEntries, seatsFreedOnExit } = params;

  if (action === 'entry') {
    if (currentState === 'never_entered') {
      return { allowed: true, outcome: 'enter', nextState: 'inside', consumesSeat: true, releasesSeat: false };
    }
    if (currentState === 'inside') {
      return { allowed: false, outcome: 'duplicate_entry', nextState: 'inside', consumesSeat: false, releasesSeat: false };
    }
    if (currentState === 'outside') {
      if (reEntryRule === 'single_entry') {
        return { allowed: false, outcome: 'reentry_blocked', nextState: 'outside', consumesSeat: false, releasesSeat: false };
      }
      if (reEntryRule === 'limited_reentry' && maxReEntries != null && completedReEntries >= maxReEntries) {
        return { allowed: false, outcome: 'reentry_blocked', nextState: 'outside', consumesSeat: false, releasesSeat: false };
      }
      return {
        allowed: true,
        outcome: 'reenter',
        nextState: 'inside',
        consumesSeat: seatsFreedOnExit,
        releasesSeat: false,
      };
    }
    return { allowed: false, outcome: 'duplicate_entry', nextState: currentState, consumesSeat: false, releasesSeat: false };
  }

  // Exit action
  if (currentState === 'never_entered') {
    return { allowed: false, outcome: 'exit_without_entry', nextState: 'never_entered', consumesSeat: false, releasesSeat: false };
  }
  if (currentState === 'outside' || currentState === 'closed') {
    return { allowed: false, outcome: 'duplicate_exit', nextState: currentState, consumesSeat: false, releasesSeat: false };
  }
  return {
    allowed: true,
    outcome: 'exit',
    nextState: 'outside',
    consumesSeat: false,
    releasesSeat: seatsFreedOnExit,
  };
}

/**
 * Merges non-overlapping `[entryAtMs, exitAtMs]` intervals for duration-based certificates (Section 08).
 * Flags missing exits explicitly instead of fabricating hours!
 */
export function computeAttendedDuration(visits: readonly { entryAtMs: number; exitAtMs: number | null }[]): {
  totalSeconds: number;
  incompleteExitCount: number;
} {
  let incompleteExitCount = 0;
  const intervals: [number, number][] = [];
  for (const v of visits) {
    if (v.exitAtMs == null) {
      incompleteExitCount += 1;
      continue;
    }
    if (v.exitAtMs > v.entryAtMs) {
      intervals.push([v.entryAtMs, v.exitAtMs]);
    }
  }
  intervals.sort((a, b) => a[0] - b[0]);
  let totalMs = 0;
  let curStart: number | null = null;
  let curEnd: number | null = null;
  for (const [s, e] of intervals) {
    if (curStart == null || curEnd == null) {
      curStart = s;
      curEnd = e;
    } else if (s <= curEnd) {
      curEnd = Math.max(curEnd, e);
    } else {
      totalMs += curEnd - curStart;
      curStart = s;
      curEnd = e;
    }
  }
  if (curStart != null && curEnd != null) {
    totalMs += curEnd - curStart;
  }
  return {
    totalSeconds: Math.floor(totalMs / 1000),
    incompleteExitCount,
  };
}

/**
 * Computes safe matching phrase (never reveals PII across a line) so both
 * student and volunteer can confirm they are looking at the same live request.
 */
const PHRASE_WORDS = [
  'Cedar', 'Lantern', 'Pebble', 'Banyan', 'Lotus', 'Harbor', 'Compass', 'Kite',
  'Mango', 'River', 'Paper', 'Quartz', 'Willow', 'Bridge', 'Maple', 'Saffron',
] as const;

export function deriveMatchingPhrase(seedHex: string): string {
  const b0 = parseInt(seedHex.slice(0, 2), 16) || 0;
  const b1 = parseInt(seedHex.slice(2, 4), 16) || 0;
  const w1 = PHRASE_WORDS[b0 % PHRASE_WORDS.length] ?? 'Paper';
  const num = String((b1 % 90) + 10);
  return `${w1} ${num}`;
}
