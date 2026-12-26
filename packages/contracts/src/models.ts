import type { OutcomeCode } from './codes.js';
import type { DisclosableFieldId, SharingPreset } from './fields.js';
import type { SheetSharingStatus } from './sheets.js';

export type VerificationStatus = 'verified' | 'unverified_student' | 'suspended';
export type ClubRole = 'owner' | 'admin' | 'lead' | 'reviewer';
export type EventVisibility = 'public' | 'private';
export type EventLifecycle = 'draft' | 'rehearsal' | 'live' | 'closing' | 'closed' | 'cancelled';
export type DestinationType = 'google_sheets' | 'kwik_only' | 'csv_only';
export type OfflinePosture = 'none' | 'provisional' | 'review_only';
export type CapacityMode = 'open' | 'registered_cap' | 'hard_room_cap';
export type ReEntryRule = 'single_entry' | 'limited_reentry' | 'unlimited_with_exit';
export type EventTemplate =
  | 'open_talk'
  | 'registered_workshop'
  | 'lab'
  | 'series'
  | 'festival'
  | 'hackathon_team'
  | 'training'
  | 'online_attendance'
  | 'assisted_guest';

export type VisitState = 'never_entered' | 'inside' | 'outside' | 'closed';
export type EvidenceType =
  | 'online_advance'
  | 'online_manual'
  | 'offline_advance'
  | 'offline_manual'
  | 'assisted_desk';
export type EvidenceQuality = 'authoritative' | 'provisional' | 'desk_unverified';

export interface SharingDefaults {
  preset: SharingPreset;
  selectedFields: DisclosableFieldId[];
  askBeforeSharing: boolean;
}

export type AccountLifecycleState =
  | 'awaiting_verification'
  | 'incomplete_onboarding'
  | 'active'
  | 'limited_pending_review'
  | 'locked'
  | 'deletion_pending'
  | 'closed';

export type AffiliationVerificationState =
  | 'unverified'
  | 'pending_review'
  | 'verified'
  | 'contested'
  | 'retired';

export type AcademicExceptionType =
  | 'none'
  | 'lateral_entry'
  | 'transfer'
  | 'branch_change'
  | 'repeated_year'
  | 'postgraduate'
  | 'pending_roll'
  | 'alumnus'
  | 'exchange';

export interface TermHistoryEntry {
  termLabel: string;
  degree: string;
  department: string;
  programme: string;
  year: string;
  semester: string;
  section: string;
  division: string;
  batch: string;
  labGroup: string;
  exceptionType: AcademicExceptionType;
  effectiveFromMs: number;
  effectiveUntilMs: number | null;
}

export interface AffiliationRecord {
  id: string;
  institutionKey: string;
  institutionName: string;
  campus: string;
  rollSchemeKey?: string;
  rollNumber: string; // Always string! Preserves leading zeros & slashes
  branch: string;
  year: string;
  degree?: string; // e.g. 'B.Tech', 'M.Tech'
  department?: string; // e.g. 'CSE', 'ECE'
  programme?: string; // e.g. 'Computer Science and Engineering'
  joiningYear?: number | null;
  expectedGraduationYear?: number | null;
  batch?: string;
  semester?: string; // e.g. 'Sem 3'
  division?: string;
  section?: string; // e.g. 'B'
  sectionPendingReview?: boolean;
  labGroup?: string; // Never conflated with section!
  classLabel?: string; // Display summary e.g. 'CSE 2B'
  exceptionType?: AcademicExceptionType;
  termLabel?: string;
  termHistory?: TermHistoryEntry[];
  verificationState?: AffiliationVerificationState;
  isVisitor: boolean;
  verified: boolean;
  evidenceRef: string | null;
  updatedAtMs: number;
}

export interface ProfileIdentitySection {
  fullName: string;
  preferredName: string;
  certificateName: string;
  pronunciation: string;
  avatarUrl: string | null;
}

export interface ProfileContactSection {
  personalEmail: string;
  personalEmailVerified: boolean;
  institutionalEmail: string;
  institutionalEmailVerified: boolean;
  phone: string;
  phoneCountry: string;
  phoneVerified: boolean;
}

export interface ProfileAboutSection {
  bio: string;
  interests: string[];
  skills: string[];
  currentProject: string;
}

export interface ProfileProfessionalLinks {
  github: string;
  linkedin: string;
  portfolio: string;
  leetcode?: string;
  codechef?: string;
  hackerrank?: string;
  behance?: string;
  projectDemo?: string;
  selfReported: boolean;
}

export interface ProfilePreferences {
  language: string;
  timezone: string;
  notificationsEnabled: boolean;
  reducedMotion: boolean;
  highContrast: boolean;
  rememberOnDevice: boolean;
  privateDeviceMode: boolean;
}

export interface ProfileRecord {
  uid: string;
  displayName: string;
  contactEmail: string;
  contactEmailVerified: boolean;
  phone: string;
  phoneCountry: string;
  phoneVerified: boolean;
  bio: string;
  defaults: SharingDefaults;
  defaultAffiliationId: string | null;
  profileRevision: number;
  updatedAtMs: number;
  affiliations?: AffiliationRecord[];
  // Extended v2 MGIT profile sections (optional for full v1 backwards compatibility)
  identity?: ProfileIdentitySection;
  contact?: ProfileContactSection;
  about?: ProfileAboutSection;
  professional?: ProfileProfessionalLinks;
  preferences?: ProfilePreferences;
  accountStatus?: AccountLifecycleState;
}

export interface IdentityOperationRecord {
  operationId: string;
  uid: string;
  action: 'signup_bootstrap' | 'email_change' | 'email_verify' | 'password_change' | 'account_delete' | 'roll_claim' | 'roll_correct';
  stage: 'initiated' | 'provider_pending' | 'reconciling' | 'completed' | 'rolled_back' | 'failed';
  expectedVersion: number;
  targetMasked: string | null;
  pendingClaimDigest: string | null;
  previousClaimDigest: string | null;
  expiresAtMs: number;
  lastErrorCode: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SessionRegistryEntry {
  sessionId: string;
  uid: string;
  deviceId: string;
  deviceLabel: string;
  isEphemeral: boolean;
  status: 'active' | 'revoked';
  createdAtMs: number;
  lastSeenAtMs: number;
  revokedAtMs: number | null;
}

export interface AcademicClaimRecord {
  claimId: string;
  uid: string;
  affiliationId: string;
  institutionKey: string;
  rollSchemeKey: string;
  maskedRoll: string;
  department: string;
  programme: string;
  year: string;
  semester: string;
  section: string;
  status: 'pending_review' | 'approved' | 'declined' | 'contested' | 'retired';
  evidenceNote: string;
  reviewerUid: string | null;
  reviewReason: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ClubFollowRecord {
  directoryKey: string;
  institutionKey: string;
  clubName: string;
  followedAtMs: number;
}

export interface ClubApplicationRecord {
  applicationId: string;
  directoryKey: string;
  clubId: string | null;
  clubName: string;
  institutionKey: string;
  applicantUid: string;
  applicantName: string;
  reason: string;
  sharedFields: DisclosableFieldId[];
  sharedValues: Partial<Record<DisclosableFieldId, string>>;
  optionalProjectUrl: string | null;
  status: 'pending' | 'needs_clarification' | 'accepted' | 'declined';
  reviewerUid: string | null;
  decisionNote: string | null; // Private club log; never leaked into notifications!
  termMonths: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ClubSuggestionRecord {
  suggestionId: string;
  institutionKey: string;
  submittedByUid: string;
  name: string;
  scope: string;
  category: string;
  entryType: string;
  sourceUrl: string;
  relationHint: 'same_club' | 'different_chapter' | 'new_club' | 'event_series';
  similarKeys: string[];
  status: 'pending_review' | 'approved_new' | 'added_alias' | 'marked_duplicate' | 'needs_evidence' | 'declined';
  reviewerUid: string | null;
  reviewNote: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ClubClaimRecord {
  claimId: string;
  directoryKey: string;
  institutionKey: string;
  prospectiveOwnerUid: string;
  proofMethod: 'campus_channel' | 'faculty_letter' | 'department_office';
  proofReference: string;
  status: 'pending_review' | 'approved' | 'declined' | 'conflict';
  reviewerUid: string | null;
  reviewNote: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface WaitlistEntryRecord {
  waitlistId: string;
  eventId: string;
  sessionId: string;
  subjectUid: string;
  position: number | null; // Only exposed if policy guarantees FIFO rank
  status: 'waiting' | 'offered' | 'claimed' | 'withdrawn' | 'expired';
  seatAlertsOptIn: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SeatOfferRecord {
  offerId: string;
  waitlistId: string;
  eventId: string;
  eventTitle: string;
  sessionId: string;
  sessionName: string;
  subjectUid: string;
  status: 'active' | 'claimed' | 'declined' | 'expired';
  expiresAtMs: number;
  createdAtMs: number;
  decidedAtMs: number | null;
}

export interface NotificationItemRecord {
  notificationId: string;
  uid: string;
  kind:
    | 'verification'
    | 'security_alert'
    | 'upcoming_session'
    | 'volunteer_invite'
    | 'seat_offer'
    | 'correction_decision'
    | 'club_application'
    | 'policy_change'
    | 'system';
  title: string;
  body: string;
  targetRoute: string | null;
  read: boolean;
  createdAtMs: number;
}

export interface InstitutionRecord {
  institutionKey: string;
  name: string;
  campus: string;
  timezone: string;
  verified: boolean;
}

export interface ClubRecord {
  clubId: string;
  name: string;
  shortName: string;
  institutionKey: string;
  institutionName: string;
  verificationStatus: VerificationStatus;
  contactLabel: string;
}

export interface MembershipRecord {
  id: string;
  clubId: string;
  clubName: string;
  uid: string;
  role: ClubRole;
  status: 'active' | 'invited' | 'revoked';
  effectiveFromMs: number;
  effectiveUntilMs: number | null;
}

export interface SessionPolicyConfig {
  name: string;
  startAtMs: number;
  endAtMs: number;
  entryOpenAtMs: number;
  entryCloseAtMs: number;
  exitTracking: boolean;
  reEntryRule: ReEntryRule;
  maxReEntries: number | null;
  capacityMode: CapacityMode;
  capacityLimit: number | null;
  seatsFreedOnExit: boolean;
  exclusiveGroup: string | null;
  offlineAllowed: boolean;
  offlineMode: OfflinePosture;
  gates: { gateId: string; label: string }[];
  requireRegistration: boolean;
  allowWalkIns: boolean;
  requireDurationForCertificate: boolean;
  minDurationMinutes: number | null;
  highStakesType: 'none' | 'exam' | 'election' | 'regulated_site' | 'emergency_occupancy';
}

export interface EventPolicySpec {
  template: EventTemplate;
  requiredFields: DisclosableFieldId[];
  optionalFields: DisclosableFieldId[];
  fieldPurposes: Partial<Record<DisclosableFieldId, string>>;
  recipientClubName: string;
  destinationType: DestinationType;
  retentionDays: number;
  settlementGraceHours: number;
  manualDecisionWindowSeconds: number;
  entryGraceMinutes: number;
  offlineAllowed: boolean;
  offlineMode: OfflinePosture;
  offlineManualReviewWindowHours: number;
  allowCsvDownload: boolean;
  certificateMinSessions: number;
  assistanceInstructions: string;
  allowFollowUpOptIn: boolean;
  followUpDescription: string;
  requireVerifiedAffiliation?: boolean;
  allowVisitors?: boolean;
  requiredInstitutionKey?: string | null;
  waitlistEnabled?: boolean;
  fifoWaitlistRank?: boolean;
  extraSchemaFields?: DisclosableFieldId[];
}

export interface EventRecord {
  eventId: string;
  eventCode: string;
  clubId: string;
  clubName: string;
  institutionKey: string;
  institutionName: string;
  campus: string;
  verificationStatus: VerificationStatus;
  title: string;
  venue: string;
  timezone: string;
  visibility: EventVisibility;
  lifecycle: EventLifecycle;
  startAtMs: number;
  endAtMs: number;
  activePolicyVersion: number;
  destinationRevision: number;
  revision: number;
  rehearsal: boolean;
  cancellationNote: string | null;
  clubContact: string;
  policy: EventPolicySpec;
  isFictionalDemo?: boolean;
  directoryKey?: string | null;
  departmentScope?: string | null;
  updatedAtMs: number;
}

export interface SessionRecord extends SessionPolicyConfig {
  sessionId: string;
  eventId: string;
  clubId: string;
  remainingSeats: number | null;
  occupancyCount: number;
  settlementDeadlineMs: number;
  manualReviewDeadlineMs: number;
  status: 'scheduled' | 'open' | 'cancelled' | 'closed';
  policyVersion: number;
  confirmedCount: number;
  revision: number;
}

export interface PublicEventPreview {
  eventId: string;
  eventCode: string;
  clubId: string;
  clubName: string;
  institutionName: string;
  campus: string;
  verificationStatus: VerificationStatus;
  title: string;
  venue: string;
  startAtMs: number;
  endAtMs: number;
  timezone: string;
  lifecycle: EventLifecycle;
  visibility: EventVisibility;
  requiredFields: DisclosableFieldId[];
  optionalFields: DisclosableFieldId[];
  fieldPurposes: Partial<Record<DisclosableFieldId, string>>;
  recipientClubName: string;
  destinationType: DestinationType;
  retentionDays: number;
  offlineAllowed: boolean;
  offlineMode: OfflinePosture;
  assistanceInstructions: string;
  cancellationNote: string | null;
  clubContact: string;
  isFictionalDemo?: boolean;
  departmentScope?: string | null;
  requireVerifiedAffiliation?: boolean;
  allowVisitors?: boolean;
  waitlistEnabled?: boolean;
  fifoWaitlistRank?: boolean;
  extraSchemaFields?: DisclosableFieldId[];
  sessionsPreview: {
    sessionId: string;
    name: string;
    startAtMs: number;
    endAtMs: number;
    status: string;
    gates: { gateId: string; label: string }[];
    offlineAllowed: boolean;
    offlineMode: OfflinePosture;
    capacityMode: CapacityMode;
    exitTracking: boolean;
    reEntryRule: ReEntryRule;
  }[];
}

export interface GrantRecord {
  grantId: string;
  subjectUid: string;
  clubId: string;
  eventId: string;
  sessionId: string;
  grantType: 'advance' | 'manual';
  approvedFields: DisclosableFieldId[];
  profileRevision: number;
  affiliationId: string | null;
  policyVersion: number;
  destinationRevision: number;
  noticeVersion: string;
  status: 'active' | 'consumed' | 'revoked' | 'stale' | 'expired';
  expiresAtMs: number;
  revokedAtMs: number | null;
  snapshotRef: string | null;
}

export interface InboxItemProjection {
  requestId: string;
  eventId: string;
  sessionId: string;
  clubId: string;
  clubName: string;
  eventTitle: string;
  sessionName: string;
  gateLabel: string;
  campus: string;
  verificationStatus: VerificationStatus;
  previewRevision: number;
  requiredFields: DisclosableFieldId[];
  optionalFields: DisclosableFieldId[];
  fieldPurposes: Partial<Record<DisclosableFieldId, string>>;
  destinationType: DestinationType;
  retentionUntilMs: number;
  status: 'pending' | 'approved' | 'declined' | 'expired' | 'cancelled' | 'capacity_full' | 'revoked';
  deadlineAtMs: number;
  matchingPhrase: string;
  receiptSuffix: string | null;
  profileChangedSinceCreate?: boolean;
  policyChangedSinceCreate?: boolean;
  createdAtMs: number;
  decidedAtMs: number | null;
}

export interface ScannerOutcomeProjection {
  operationId: string;
  eventId: string;
  sessionId: string;
  gateId: string;
  matchingPhrase: string;
  sessionName: string;
  code: OutcomeCode;
  status: 'pending' | 'resolved';
  receiptSuffix: string | null;
  earlierAcceptedAtMs: number | null;
  earlierGateLabel: string | null;
  updatedAtMs: number;
}

export interface AttendanceRecord {
  attendanceId: string;
  eventId: string;
  eventTitle: string;
  sessionId: string;
  sessionName: string;
  clubId: string;
  clubName: string;
  subjectUid: string;
  subjectKind: 'account' | 'assisted';
  receiptSuffix: string;
  acceptedAtMs: number;
  claimedCapturedAtMs: number | null;
  timezone: string;
  evidenceType: EvidenceType;
  evidenceQuality: EvidenceQuality;
  visitState: VisitState;
  currentRevision: number;
  lifecycle: 'confirmed' | 'corrected' | 'redacted';
  snapshotId: string;
  destinationRevision: number;
  policyVersion: number;
  localRowRef: string;
  exportStatus: 'local_only' | 'pending' | 'delivered' | 'paused' | 'failed' | 'cleared';
  isRehearsal: boolean;
  approvedFields: DisclosableFieldId[];
  approvedValues?: Partial<Record<DisclosableFieldId, string>>;
  affiliationSummary?: string | null;
  retentionUntilMs: number;
}

export interface AssignmentRecord {
  assignmentId: string;
  eventId: string;
  eventTitle: string;
  clubId: string;
  clubName: string;
  sessionIds: string[];
  gateId: string;
  gateLabel: string;
  operatorUid: string;
  operatorDisplayName: string;
  deviceId: string;
  shiftLabel: string;
  status: 'pending' | 'active' | 'revoked' | 'closed';
  startsAtMs: number;
  endsAtMs: number;
  settlementDeadlineMs: number;
  lastContactAtMs: number | null;
  lastPendingCount: number;
  closeoutAcknowledgedAtMs: number | null;
  rehearsal: boolean;
  offlineAllowed: boolean;
  offlineMode: OfflinePosture;
  policyVersion: number;
}

export interface CaseRecord {
  caseId: string;
  clubId: string;
  eventId: string;
  sessionId: string | null;
  attendanceId: string | null;
  subjectUid: string;
  type:
    | 'correction'
    | 'missing_attendance'
    | 'field_removal'
    | 'deletion'
    | 'unwanted_scan'
    | 'offline_review'
    | 'dispute';
  status: 'open' | 'in_review' | 'approved' | 'declined' | 'app_removed_club_pending' | 'closed';
  oldSummary: string;
  proposedPatch: Partial<Record<DisclosableFieldId, string>>;
  removeFields: DisclosableFieldId[];
  reason: string;
  resolutionNote: string | null;
  localRef: string | null;
  clubActionPending: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface IntegrationSummary {
  destinationKey: string;
  clubId: string;
  eventId: string;
  provider: 'google_sheets' | 'local_test_sink' | 'none';
  isMock: boolean;
  accountEmail: string | null;
  spreadsheetId: string | null;
  spreadsheetTitle: string | null;
  sheetTabId: number | null;
  sheetTabTitle: string | null;
  sharingStatus: SheetSharingStatus;
  status: 'connected' | 'paused' | 'reconnect_needed' | 'disconnected' | 'local_only';
  destinationRevision: number;
  lastVerifiedAtMs: number | null;
  lastWriteAtMs: number | null;
  oldestPendingAtMs: number | null;
  pendingJobsCount: number;
  failedJobsCount: number;
  allowCsvDownload: boolean;
  lastErrorCode: string | null;
}

export interface DeviceReportSummary {
  assignmentId: string;
  operatorDisplayName: string;
  shiftLabel: string;
  gateLabel: string;
  status: 'pending' | 'active' | 'revoked' | 'closed';
  lastContactAtMs: number | null;
  lastPendingCount: number;
  closeoutAcknowledgedAtMs: number | null;
  missingCloseout: boolean;
  lostFlagged: boolean;
}

export interface EventReport {
  eventId: string;
  eventTitle: string;
  sessionId: string | null;
  generatedAtMs: number;
  isProvisional: boolean;
  provisionalReasons: string[];
  roleScope: 'lead' | 'reviewer_aggregate';
  counts: {
    confirmedDistinctPeople: number;
    sessionEntries: number;
    pendingApprovals: number;
    lastReportedOfflinePending: number;
    duplicates: number;
    declined: number;
    expired: number;
    rejected: number;
    unresolvedReviews: number;
    assistedRecords: number;
    correctionsApproved: number;
    exportDelivered: number;
    exportPending: number;
    exportFailed: number;
    oldestExportAgeSeconds: number | null;
    devicesReportedSinceClose: number;
    devicesTotalAssigned: number;
  };
  suppressedSmallGroup?: boolean;
  devices?: DeviceReportSummary[];
  records?: AttendanceRecord[];
  certificateEligibleCount?: number;
}

export interface CommandEnvelope<TPayload = Record<string, unknown>> {
  operationId: string;
  schemaVersion: 1;
  deviceId: string;
  eventId?: string;
  sessionId?: string;
  gateId?: string;
  expectedRevision?: number;
  payload: TPayload;
}

export interface CommandResponse<TData = Record<string, unknown>> {
  ok: boolean;
  code: OutcomeCode;
  operationId: string;
  serverTimeMs: number;
  message: string;
  retryable: boolean;
  retryAfterMs?: number;
  nextAction?: string;
  data?: TData;
}
