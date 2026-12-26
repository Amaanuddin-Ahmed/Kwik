import {
  DISCLOSABLE_FIELD_IDS,
  FIELD_CATALOGUE,
  type DisclosableFieldId,
  type EventPolicySpec,
  type EventTemplate,
  type SessionPolicyConfig,
  type VerificationStatus,
} from '@kwik/contracts';
import { validatePurposeText } from './text.js';

export interface PolicyValidationIssue {
  severity: 'blocker' | 'warning';
  field: string;
  message: string;
}

export interface TemplatePreset {
  template: EventTemplate;
  label: string;
  summary: string;
  policy: Partial<EventPolicySpec>;
  sessionDefaults: Partial<SessionPolicyConfig>;
}

export const EVENT_TEMPLATE_PRESETS: Record<EventTemplate, TemplatePreset> = {
  open_talk: {
    template: 'open_talk',
    label: 'Open talk',
    summary: 'Walk-ins welcome. Requests name only. Provisional offline entry allowed.',
    policy: {
      requiredFields: ['name'],
      optionalFields: [],
      offlineAllowed: true,
      offlineMode: 'provisional',
      retentionDays: 30,
    },
    sessionDefaults: {
      capacityMode: 'open',
      allowWalkIns: true,
      requireRegistration: false,
      exitTracking: false,
      reEntryRule: 'single_entry',
      offlineAllowed: true,
      offlineMode: 'provisional',
    },
  },
  registered_workshop: {
    template: 'registered_workshop',
    label: 'Registered workshop',
    summary: 'Name required; optional email for certificate. Supports roster check and offline permits.',
    policy: {
      requiredFields: ['name'],
      optionalFields: ['email'],
      offlineAllowed: true,
      offlineMode: 'provisional',
      retentionDays: 30,
    },
    sessionDefaults: {
      capacityMode: 'registered_cap',
      allowWalkIns: true,
      requireRegistration: false,
      exitTracking: false,
      reEntryRule: 'single_entry',
      offlineAllowed: true,
      offlineMode: 'provisional',
    },
  },
  lab: {
    template: 'lab',
    label: 'Restricted lab',
    summary: 'Hard room seat check online only. Requests name and roll number for formal credit.',
    policy: {
      requiredFields: ['name', 'roll_number'],
      optionalFields: ['branch', 'year'],
      offlineAllowed: false,
      offlineMode: 'none',
      retentionDays: 30,
    },
    sessionDefaults: {
      capacityMode: 'hard_room_cap',
      capacityLimit: 30,
      allowWalkIns: false,
      requireRegistration: true,
      exitTracking: true,
      reEntryRule: 'limited_reentry',
      maxReEntries: 2,
      seatsFreedOnExit: false,
      offlineAllowed: false,
      offlineMode: 'none',
    },
  },
  series: {
    template: 'series',
    label: 'Multi-session series',
    summary: 'Multiple fixed attendance units with configurable certificate threshold.',
    policy: {
      requiredFields: ['name'],
      optionalFields: ['email'],
      offlineAllowed: true,
      offlineMode: 'provisional',
      certificateMinSessions: 2,
    },
    sessionDefaults: {
      capacityMode: 'open',
      allowWalkIns: true,
      requireRegistration: false,
      exitTracking: false,
      reEntryRule: 'single_entry',
      offlineAllowed: true,
      offlineMode: 'provisional',
    },
  },
  festival: {
    template: 'festival',
    label: 'Campus festival',
    summary: 'Separate outer pass from indoor room units; outer check-in never unlocks a lab.',
    policy: {
      requiredFields: ['name'],
      optionalFields: ['college'],
      offlineAllowed: true,
      offlineMode: 'provisional',
    },
    sessionDefaults: {
      capacityMode: 'open',
      allowWalkIns: true,
      requireRegistration: false,
      exitTracking: false,
      reEntryRule: 'single_entry',
      offlineAllowed: true,
      offlineMode: 'provisional',
    },
  },
  hackathon_team: {
    template: 'hackathon_team',
    label: 'Hackathon / team event',
    summary: 'Individual consent per member — a team captain cannot approve on behalf of teammates.',
    policy: {
      requiredFields: ['name'],
      optionalFields: ['email', 'college'],
      offlineAllowed: true,
      offlineMode: 'review_only',
    },
    sessionDefaults: {
      capacityMode: 'registered_cap',
      allowWalkIns: false,
      requireRegistration: true,
      exitTracking: true,
      reEntryRule: 'unlimited_with_exit',
      offlineAllowed: true,
      offlineMode: 'review_only',
    },
  },
  training: {
    template: 'training',
    label: 'Recurring training',
    summary: 'Tracks entry/exit duration pairs and flags missing exits instead of inventing hours.',
    policy: {
      requiredFields: ['name', 'roll_number'],
      optionalFields: ['branch'],
      offlineAllowed: false,
      offlineMode: 'none',
    },
    sessionDefaults: {
      capacityMode: 'open',
      allowWalkIns: true,
      requireRegistration: false,
      exitTracking: true,
      reEntryRule: 'limited_reentry',
      maxReEntries: 3,
      requireDurationForCertificate: true,
      minDurationMinutes: 60,
      offlineAllowed: false,
      offlineMode: 'none',
    },
  },
  online_attendance: {
    template: 'online_attendance',
    label: 'Online session',
    summary: 'Short check-in window; self-reported attendance is labelled accurately as weaker evidence.',
    policy: {
      requiredFields: ['name'],
      optionalFields: ['email'],
      offlineAllowed: false,
      offlineMode: 'none',
    },
    sessionDefaults: {
      capacityMode: 'open',
      allowWalkIns: true,
      requireRegistration: false,
      exitTracking: false,
      reEntryRule: 'single_entry',
      offlineAllowed: false,
      offlineMode: 'none',
    },
  },
  assisted_guest: {
    template: 'assisted_guest',
    label: 'Assisted guest entry',
    summary: 'Staffed desk flow for guests without smartphones; keeps entries in lead review.',
    policy: {
      requiredFields: ['name'],
      optionalFields: [],
      offlineAllowed: false,
      offlineMode: 'none',
    },
    sessionDefaults: {
      capacityMode: 'open',
      allowWalkIns: true,
      requireRegistration: false,
      exitTracking: false,
      reEntryRule: 'single_entry',
      offlineAllowed: false,
      offlineMode: 'none',
    },
  },
};

export function validateEventAndSessionsPolicy(params: {
  policy: EventPolicySpec;
  sessions: readonly SessionPolicyConfig[];
  verificationStatus: VerificationStatus;
  eventStartAtMs: number;
  eventEndAtMs: number;
}): PolicyValidationIssue[] {
  const issues: PolicyValidationIssue[] = [];
  const { policy, sessions, verificationStatus, eventStartAtMs, eventEndAtMs } = params;

  if (eventEndAtMs <= eventStartAtMs) {
    issues.push({
      severity: 'blocker',
      field: 'time',
      message: 'Event end time must be after the start time.',
    });
  }

  // Ensure all requested fields come from the permitted catalogue
  const allRequested = [...policy.requiredFields, ...policy.optionalFields];
  const seen = new Set<DisclosableFieldId>();
  for (const field of allRequested) {
    if (!(DISCLOSABLE_FIELD_IDS as readonly string[]).includes(field)) {
      issues.push({
        severity: 'blocker',
        field: 'fields',
        message: `Field "${field}" is outside the permitted kwik catalogue.`,
      });
      continue;
    }
    if (seen.has(field)) {
      issues.push({
        severity: 'blocker',
        field: 'fields',
        message: `Field "${FIELD_CATALOGUE[field].label}" cannot be both required and optional.`,
      });
    }
    seen.add(field);
    const purpose = policy.fieldPurposes[field] ?? FIELD_CATALOGUE[field].defaultPurpose;
    const purposeIssue = validatePurposeText(purpose);
    if (purposeIssue) {
      issues.push({
        severity: 'blocker',
        field: `purpose.${field}`,
        message: `${FIELD_CATALOGUE[field].shortLabel}: ${purposeIssue.message}`,
      });
    }
  }

  if (!policy.recipientClubName.trim()) {
    issues.push({
      severity: 'blocker',
      field: 'recipientClubName',
      message: 'Specify one accountable recipient club name before publishing.',
    });
  }

  if (policy.retentionDays < 1 || policy.retentionDays > 365) {
    issues.push({
      severity: 'blocker',
      field: 'retentionDays',
      message: 'Retention period must be between 1 and 365 days.',
    });
  } else if (policy.retentionDays > 30) {
    issues.push({
      severity: 'warning',
      field: 'retentionDays',
      message: 'Retention exceeds the 30-day pilot default. Document the extra purpose.',
    });
  }

  // Unverified student groups have limited data collection (O01, Section 13, B1)
  if (verificationStatus === 'unverified_student') {
    if (
      policy.requiredFields.includes('phone') ||
      policy.requiredFields.includes('roll_number') ||
      policy.requiredFields.includes('professional.linkedin')
    ) {
      issues.push({
        severity: 'blocker',
        field: 'verificationStatus',
        message: 'Unverified student groups cannot require phone, roll number, or LinkedIn. Complete club verification first.',
      });
    }
  }
  if (verificationStatus === 'suspended') {
    issues.push({
      severity: 'blocker',
      field: 'verificationStatus',
      message: 'This club is suspended and cannot publish new events.',
    });
  }

  if (sessions.length === 0) {
    issues.push({
      severity: 'blocker',
      field: 'sessions',
      message: 'Add at least one attendance session before publishing.',
    });
  }

  for (const s of sessions) {
    if (s.endAtMs <= s.startAtMs) {
      issues.push({
        severity: 'blocker',
        field: `session.${s.name}.time`,
        message: `Session "${s.name}": end time must be after start time.`,
      });
    }
    if (s.entryCloseAtMs < s.entryOpenAtMs) {
      issues.push({
        severity: 'blocker',
        field: `session.${s.name}.entryWindow`,
        message: `Session "${s.name}": entry close must be after entry open.`,
      });
    }

    // Hard incompatible policy combinations (Section 07 O02 & Section 08)
    if (s.capacityMode === 'hard_room_cap' && s.offlineAllowed && s.offlineMode === 'provisional') {
      issues.push({
        severity: 'blocker',
        field: `session.${s.name}.offlineMode`,
        message: `Session "${s.name}": strict room capacity cannot allow provisional offline entry. Turn offline capture off or set it to review only.`,
      });
    }
    if (s.capacityMode === 'hard_room_cap' && (s.capacityLimit == null || s.capacityLimit < 1)) {
      issues.push({
        severity: 'blocker',
        field: `session.${s.name}.capacityLimit`,
        message: `Session "${s.name}": enter a room capacity of at least 1 seat.`,
      });
    }
    if (s.reEntryRule === 'unlimited_with_exit' && !s.exitTracking) {
      issues.push({
        severity: 'blocker',
        field: `session.${s.name}.reEntryRule`,
        message: `Session "${s.name}": unlimited re-entry requires exit tracking so occupancy stays accurate.`,
      });
    }
    if (s.seatsFreedOnExit && !s.exitTracking) {
      issues.push({
        severity: 'blocker',
        field: `session.${s.name}.seatsFreedOnExit`,
        message: `Session "${s.name}": freeing a seat on exit requires exit tracking.`,
      });
    }
    if (s.requireDurationForCertificate && !s.exitTracking) {
      issues.push({
        severity: 'blocker',
        field: `session.${s.name}.requireDurationForCertificate`,
        message: `Session "${s.name}": duration-based certificates require exit tracking.`,
      });
    }
    if (s.highStakesType !== 'none') {
      issues.push({
        severity: 'blocker',
        field: `session.${s.name}.highStakesType`,
        message: `Session "${s.name}": kwik pilot cannot prove physical identity or emergency occupancy for ${s.highStakesType.replace('_', ' ')}. Use institutional controls outside this pilot.`,
      });
    }
    if (s.gates.length === 0) {
      issues.push({
        severity: 'blocker',
        field: `session.${s.name}.gates`,
        message: `Session "${s.name}": add at least one gate label.`,
      });
    }
  }

  return issues;
}
