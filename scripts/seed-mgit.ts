/**
 * Synthetic MGIT workspace seeder (Section A1, B1–B3, E).
 * Preserves the Meridian/Lakeside/West Hall screenshot fixtures untouched while
 * adding a second, explicitly fictional MGIT demo workspace with all 66 sourced
 * directory entries (no live student data, no endorsement implied).
 */
import { createServerContext, getClaimSecret, seedMgitDirectoryIdempotent } from '@kwik/api';
import { buildManagedHeaders, NOTICE_VERSION } from '@kwik/contracts';
import { keyedClaimDigest } from '@kwik/worker';

const DEMO_PASSWORD = 'kwik-demo-pass-2026';

async function ensureUser(
  ctx: ReturnType<typeof createServerContext>,
  spec: { uid: string; email: string; displayName: string; emailVerified?: boolean }
) {
  try {
    await ctx.auth.getUser(spec.uid);
    await ctx.auth.updateUser(spec.uid, {
      email: spec.email,
      displayName: spec.displayName,
      emailVerified: spec.emailVerified ?? true,
    });
  } catch {
    await ctx.auth.createUser({
      uid: spec.uid,
      email: spec.email,
      password: DEMO_PASSWORD,
      displayName: spec.displayName,
      emailVerified: spec.emailVerified ?? true,
    });
  }
}

export async function seedMgitWorkspace(ctx: ReturnType<typeof createServerContext>) {
  const db = ctx.db;
  const nowMs = Date.now();
  const startAtMs = nowMs - 20 * 60_000;
  const endAtMs = nowMs + 4 * 3600_000;
  const secret = getClaimSecret(ctx);

  // 1. Idempotent 66-entry MGIT directory + institution + programmes
  const dirStats = await seedMgitDirectoryIdempotent(ctx);

  // 2. Claim emails for all v1 demo accounts too so global uniqueness is accurate
  const v1Emails = [
    ['stu_asha', 'asha.login@example.invalid'],
    ['stu_ravi', 'ravi.login@example.invalid'],
    ['stu_nila', 'nila.login@example.invalid'],
    ['org_priya', 'priya.lead@example.invalid'],
    ['vol_karan', 'karan.vol@example.invalid'],
    ['vol_meera', 'meera.vol@example.invalid'],
    ['rev_arjun', 'arjun.reviewer@example.invalid'],
    ['org_dev', 'dev.otherclub@example.invalid'],
  ] as const;
  for (const [uid, email] of v1Emails) {
    const digest = keyedClaimDigest('email', email.toLowerCase(), secret, 'v1');
    await db.collection('emailClaims').doc(digest).set({
      digest,
      ownerUid: uid,
      claimType: 'primary_login',
      status: 'active',
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
  }

  // 3. Synthetic MGIT accounts (clearly fictional, zero real student info!)
  const mgitUsers = [
    { uid: 'stu_mgit_asha', email: 'asha.mgit@example.invalid', displayName: 'Asha Rao' },
    { uid: 'stu_mgit_guest', email: 'guest.mgit@example.invalid', displayName: 'Kiran Reddy' },
    { uid: 'ver_mgit', email: 'verifier.mgit@example.invalid', displayName: 'Dr. Kavitha Rao (Test Verifier)' },
    { uid: 'org_mgit_code', email: 'mgit.lead@example.invalid', displayName: 'Siddharth Nair (Demo Lead)' },
    { uid: 'vol_mgit', email: 'mgit.vol@example.invalid', displayName: 'Ananya Verma (Demo Volunteer)' },
  ];
  for (const u of mgitUsers) {
    await ensureUser(ctx, u);
    const digest = keyedClaimDigest('email', u.email.toLowerCase(), secret, 'v1');
    await db.collection('emailClaims').doc(digest).set({
      digest,
      ownerUid: u.uid,
      claimType: 'primary_login',
      status: 'active',
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
    await db.collection('accounts').doc(u.uid).set({
      uid: u.uid,
      loginEmail: u.email,
      loginEmailMasked: `${u.email.slice(0, 2)}•••@${u.email.split('@')[1]}`,
      emailVerified: true,
      lifecycle: 'active',
      securityVersion: 1,
      emailClaimDigest: digest,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
  }

  // Separate scoped campus verifier authority (never gives club admin!)
  await db.collection('campusVerifiers').doc('ver_mgit').set({
    uid: 'ver_mgit',
    label: 'MGIT Test Academic Verifier',
    institutionKeys: ['mgit'],
    status: 'active',
    createdAtMs: nowMs,
  });

  // 4. Synthetic MGIT clubs (explicitly marked fictional demo workspaces)
  await db.collection('clubs').doc('club_mgit_coding_demo').set({
    clubId: 'club_mgit_coding_demo',
    name: 'Coding Club (MGIT Demo)',
    shortName: 'MGIT Coding Demo',
    institutionKey: 'mgit',
    institutionName: 'Mahatma Gandhi Institute of Technology',
    verificationStatus: 'verified',
    contactLabel: 'coding-demo@mgit.example.invalid',
  });
  await db.collection('clubs_private').doc('club_mgit_coding_demo').set({
    clubId: 'club_mgit_coding_demo',
    accountableOwnerUid: 'org_mgit_code',
    backupAdminUid: null,
    pendingHandoverToUid: null,
    createdAtMs: nowMs,
  });
  await db.collection('memberships').doc('club_mgit_coding_demo_org_mgit_code').set({
    id: 'club_mgit_coding_demo_org_mgit_code',
    clubId: 'club_mgit_coding_demo',
    clubName: 'Coding Club (MGIT Demo)',
    uid: 'org_mgit_code',
    role: 'owner',
    status: 'active',
    effectiveFromMs: nowMs,
    effectiveUntilMs: null,
  });
  // Link directory mgit-021 only in test workspace so K17/K19 flows can exercise it
  await db.collection('clubsDirectory').doc('mgit-021').set(
    {
      trustedOwnerClubId: 'club_mgit_coding_demo',
      adminVerified: true,
      activityConfirmed: true,
      activityReviewLabel: 'Demo workspace (fictional)',
      evidence: 'admin-verified',
    },
    { merge: true }
  );

  // 5. Asha Rao's rich MGIT profile (Section A1–A3)
  await db.collection('profiles').doc('stu_mgit_asha').set({
    uid: 'stu_mgit_asha',
    displayName: 'Asha Rao',
    contactEmail: 'asha.cert@example.invalid',
    contactEmailVerified: true,
    phone: '+919876501111',
    phoneCountry: '+91',
    phoneVerified: false,
    bio: 'Second-year CSE student exploring web apps and campus communities.',
    defaults: { preset: 'name_and_email', selectedFields: ['name', 'email'], askBeforeSharing: true },
    defaultAffiliationId: 'aff_mgit_asha',
    profileRevision: 1,
    updatedAtMs: nowMs,
    identity: {
      fullName: 'Asha Rao',
      preferredName: 'Asha',
      certificateName: 'Asha Rao',
      pronunciation: 'AH-shah Row',
      avatarUrl: null,
    },
    contact: {
      personalEmail: 'asha.cert@example.invalid',
      personalEmailVerified: true,
      institutionalEmail: 'asha.mgit@example.invalid',
      institutionalEmailVerified: true,
      phone: '+919876501111',
      phoneCountry: '+91',
      phoneVerified: false,
    },
    about: {
      bio: 'Second-year CSE student exploring web apps and campus communities.',
      interests: ['Open source', 'Systems', 'Literature'],
      skills: ['TypeScript', 'Git', 'SQL'],
      currentProject: 'Campus attendance pass demo',
    },
    professional: {
      github: 'https://github.com/asha-rao-demo',
      linkedin: 'https://www.linkedin.com/in/asha-rao-demo',
      portfolio: 'https://asha-demo.example.invalid',
      selfReported: true,
    },
    preferences: {
      language: 'en-IN',
      timezone: 'Asia/Kolkata',
      notificationsEnabled: true,
      reducedMotion: false,
      highContrast: false,
      rememberOnDevice: true,
      privateDeviceMode: false,
    },
    accountStatus: 'active',
  });
  await db.collection('profiles').doc('stu_mgit_asha').collection('affiliations').doc('aff_mgit_asha').set({
    id: 'aff_mgit_asha',
    institutionKey: 'mgit',
    institutionName: 'Mahatma Gandhi Institute of Technology',
    campus: 'Gandipet, Hyderabad',
    rollSchemeKey: 'mgit-inst-wide-v1',
    rollNumber: 'TEST-26-CS-0042',
    branch: 'CSE',
    degree: 'B.Tech',
    department: 'CSE',
    programme: 'Computer Science and Engineering',
    joiningYear: 2025,
    expectedGraduationYear: 2029,
    batch: '2025-2029',
    year: 'Second year',
    semester: 'Sem 3',
    division: 'Core',
    section: 'B',
    sectionPendingReview: false,
    labGroup: 'Lab Batch 2',
    classLabel: 'CSE 2B',
    exceptionType: 'none',
    termLabel: 'Autumn 2026',
    termHistory: [],
    isVisitor: false,
    verified: false,
    verificationState: 'pending_review',
    evidenceRef: null,
    updatedAtMs: nowMs,
  });

  // Visiting affiliation on Lakeside to demonstrate switch college without mixing fields (08.7, K16)
  await db.collection('profiles').doc('stu_mgit_asha').collection('affiliations').doc('aff_mgit_asha_visit').set({
    id: 'aff_mgit_asha_visit',
    institutionKey: 'lakeside',
    institutionName: 'Lakeside Institute',
    campus: 'South campus',
    rollSchemeKey: 'lakeside-inst-wide-v1',
    rollNumber: 'VIS-0091',
    branch: 'Computer Science',
    department: 'CSE',
    year: 'Second year',
    isVisitor: false,
    verified: false,
    verificationState: 'unverified',
    evidenceRef: null,
    updatedAtMs: nowMs,
  });

  // Asha follows NOVA privately & has a pending Coding Club application
  await db.collection('clubFollows').doc('stu_mgit_asha').collection('items').doc('mgit-001').set({
    directoryKey: 'mgit-001',
    institutionKey: 'mgit',
    clubName: 'NOVA',
    followedAtMs: nowMs,
  });
  await db.collection('clubApplications').doc('cap_asha_coding_demo').set({
    applicationId: 'cap_asha_coding_demo',
    directoryKey: 'mgit-021',
    clubId: 'club_mgit_coding_demo',
    clubName: 'Coding Club (MGIT Demo)',
    institutionKey: 'mgit',
    applicantUid: 'stu_mgit_asha',
    applicantName: 'Asha Rao',
    reason: 'Looking forward to peer coding practice sessions.',
    sharedFields: ['name'],
    sharedValues: { name: 'Asha Rao' },
    optionalProjectUrl: null,
    status: 'pending',
    reviewerUid: null,
    decisionNote: null,
    termMonths: 12,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  });

  // Visitor student profile (no MGIT roll number!)
  await db.collection('profiles').doc('stu_mgit_guest').set({
    uid: 'stu_mgit_guest',
    displayName: 'Kiran Reddy',
    contactEmail: 'kiran.guest@example.invalid',
    contactEmailVerified: false,
    phone: '',
    phoneCountry: '+91',
    phoneVerified: false,
    bio: 'Visiting student for open seminar.',
    defaults: { preset: 'name_only', selectedFields: ['name'], askBeforeSharing: true },
    defaultAffiliationId: 'aff_mgit_guest',
    profileRevision: 1,
    updatedAtMs: nowMs,
  });
  await db.collection('profiles').doc('stu_mgit_guest').collection('affiliations').doc('aff_mgit_guest').set({
    id: 'aff_mgit_guest',
    institutionKey: 'visitor',
    institutionName: 'External visitor',
    campus: '',
    rollNumber: '',
    branch: '',
    year: 'Visitor',
    isVisitor: true,
    verified: false,
    verificationState: 'unverified',
    evidenceRef: null,
    updatedAtMs: nowMs,
  });

  // 6. Fictional MGIT events (workshop w/ roll+section, showcase w/ GitHub only, visitor seminar, full waitlist event)
  const wsExtraFields = ['academic.department', 'academic.programme', 'academic.section', 'academic.year'] as const;
  const wsHeaders = buildManagedHeaders(wsExtraFields);
  const wsSink = await ctx.sheetAdapter.createSpreadsheet({
    credentialRef: 'mgit-coding-demo@example.invalid',
    title: 'kwik — [Fictional] MGIT Git Workshop — 2026-12-26',
    tabTitle: 'Attendance',
    headers: wsHeaders,
  });

  const evWs = {
    eventId: 'ev_mgit_workshop',
    eventCode: 'MGITWORK',
    clubId: 'club_mgit_coding_demo',
    clubName: 'Coding Club (MGIT Demo)',
    institutionKey: 'mgit',
    institutionName: 'Mahatma Gandhi Institute of Technology',
    campus: 'Gandipet, Hyderabad',
    verificationStatus: 'verified',
    title: '[Fictional] Git Practice Workshop',
    venue: 'Seminar Hall C, MGIT (Demo)',
    timezone: 'Asia/Kolkata',
    visibility: 'public',
    lifecycle: 'live',
    startAtMs,
    endAtMs,
    activePolicyVersion: 1,
    destinationRevision: 1,
    revision: 1,
    rehearsal: false,
    isFictionalDemo: true,
    departmentScope: 'CSE',
    cancellationNote: null,
    clubContact: 'coding-demo@mgit.example.invalid',
    policy: {
      template: 'registered_workshop',
      requiredFields: ['name', 'roll_number'],
      optionalFields: ['academic.department', 'academic.programme', 'academic.section', 'academic.year'],
      fieldPurposes: {
        name: 'Record workshop attendance.',
        roll_number: 'Confirm attendance for department activity credit.',
        'academic.department': 'Group attendance by department.',
        'academic.programme': 'Confirm B.Tech/M.Tech programme.',
        'academic.section': 'List your section for faculty summary.',
        'academic.year': 'Track cohort year.',
      },
      recipientClubName: 'Coding Club (MGIT Demo)',
      destinationType: 'google_sheets',
      retentionDays: 30,
      settlementGraceHours: 6,
      manualDecisionWindowSeconds: 120,
      entryGraceMinutes: 15,
      offlineAllowed: true,
      offlineMode: 'provisional',
      offlineManualReviewWindowHours: 12,
      allowCsvDownload: true,
      certificateMinSessions: 1,
      assistanceInstructions: 'Fictional demo event — visit the West Desk for help.',
      allowFollowUpOptIn: false,
      followUpDescription: '',
      requireVerifiedAffiliation: true,
      allowVisitors: false,
      requiredInstitutionKey: 'mgit',
      extraSchemaFields: [...wsExtraFields],
    },
    updatedAtMs: nowMs,
  };
  await db.collection('events').doc(evWs.eventId).set(evWs);
  await db.collection('sessions').doc('ses_mgit_ws_main').set({
    sessionId: 'ses_mgit_ws_main',
    eventId: evWs.eventId,
    clubId: evWs.clubId,
    name: 'Hands-on session',
    startAtMs,
    endAtMs,
    entryOpenAtMs: startAtMs - 15 * 60_000,
    entryCloseAtMs: endAtMs,
    exitTracking: false,
    reEntryRule: 'single_entry',
    maxReEntries: null,
    capacityMode: 'open',
    capacityLimit: null,
    remainingSeats: null,
    occupancyCount: 0,
    seatsFreedOnExit: false,
    exclusiveGroup: null,
    offlineAllowed: true,
    offlineMode: 'provisional',
    gates: [{ gateId: 'desk_a', label: 'Seminar Hall door' }],
    requireRegistration: false,
    allowWalkIns: true,
    requireDurationForCertificate: false,
    minDurationMinutes: null,
    highStakesType: 'none',
    settlementDeadlineMs: endAtMs + 6 * 3600_000,
    manualReviewDeadlineMs: endAtMs + 18 * 3600_000,
    status: 'open',
    policyVersion: 1,
    confirmedCount: 0,
    revision: 1,
  });
  await db.collection('publicEvents').doc(evWs.eventCode).set({
    eventId: evWs.eventId,
    eventCode: evWs.eventCode,
    clubId: evWs.clubId,
    clubName: evWs.clubName,
    institutionName: evWs.institutionName,
    campus: evWs.campus,
    verificationStatus: evWs.verificationStatus,
    title: evWs.title,
    venue: evWs.venue,
    startAtMs,
    endAtMs,
    timezone: evWs.timezone,
    lifecycle: evWs.lifecycle,
    visibility: evWs.visibility,
    requiredFields: evWs.policy.requiredFields,
    optionalFields: evWs.policy.optionalFields,
    fieldPurposes: evWs.policy.fieldPurposes,
    recipientClubName: evWs.policy.recipientClubName,
    destinationType: evWs.policy.destinationType,
    retentionDays: evWs.policy.retentionDays,
    offlineAllowed: true,
    offlineMode: 'provisional',
    assistanceInstructions: evWs.policy.assistanceInstructions,
    cancellationNote: null,
    clubContact: evWs.clubContact,
    isFictionalDemo: true,
    departmentScope: 'CSE',
    requireVerifiedAffiliation: true,
    allowVisitors: false,
    extraSchemaFields: [...wsExtraFields],
    sessionsPreview: [
      {
        sessionId: 'ses_mgit_ws_main',
        name: 'Hands-on session',
        startAtMs,
        endAtMs,
        status: 'open',
        gates: [{ gateId: 'desk_a', label: 'Seminar Hall door' }],
        offlineAllowed: true,
        offlineMode: 'provisional',
        capacityMode: 'open',
        exitTracking: false,
        reEntryRule: 'single_entry',
      },
    ],
  });
  await db.collection('integrations').doc(`${evWs.clubId}_${evWs.eventId}`).set({
    destinationKey: `${evWs.clubId}_${evWs.eventId}`,
    clubId: evWs.clubId,
    eventId: evWs.eventId,
    provider: 'local_test_sink',
    isMock: true,
    accountEmail: wsSink.accountEmail,
    credentialRef: 'mgit-coding-demo@example.invalid',
    spreadsheetId: wsSink.spreadsheetId,
    spreadsheetTitle: wsSink.spreadsheetTitle,
    sheetTabId: wsSink.sheetTabId,
    sheetTabTitle: wsSink.sheetTabTitle,
    sharingStatus: 'restricted',
    status: 'connected',
    destinationRevision: 1,
    nextRowPointer: 2,
    columns: wsHeaders,
    extraSchemaFields: [...wsExtraFields],
    allowCsvDownload: true,
    lastVerifiedAtMs: nowMs,
    lastWriteAtMs: null,
    lastErrorCode: null,
  });

  // Showcase event (GitHub opt-in only; LinkedIn & portfolio stay excluded!)
  const scExtraFields = ['professional.github', 'professional.linkedin', 'professional.portfolio'] as const;
  const scHeaders = buildManagedHeaders(scExtraFields);
  const scSink = await ctx.sheetAdapter.createSpreadsheet({
    credentialRef: 'mgit-coding-demo@example.invalid',
    title: 'kwik — [Fictional] MGIT Project Showcase — 2026-12-26',
    tabTitle: 'Attendance',
    headers: scHeaders,
  });
  const evSc = {
    eventId: 'ev_mgit_showcase',
    eventCode: 'MGITSHOW',
    clubId: 'club_mgit_coding_demo',
    clubName: 'Coding Club (MGIT Demo)',
    institutionKey: 'mgit',
    institutionName: 'Mahatma Gandhi Institute of Technology',
    campus: 'Gandipet, Hyderabad',
    verificationStatus: 'verified',
    title: '[Fictional] Student Project Showcase',
    venue: 'Auditorium Lawn, MGIT (Demo)',
    timezone: 'Asia/Kolkata',
    visibility: 'public',
    lifecycle: 'live',
    startAtMs,
    endAtMs,
    activePolicyVersion: 1,
    destinationRevision: 1,
    revision: 1,
    rehearsal: false,
    isFictionalDemo: true,
    cancellationNote: null,
    clubContact: 'coding-demo@mgit.example.invalid',
    policy: {
      template: 'open_talk',
      requiredFields: ['name'],
      optionalFields: ['professional.github', 'professional.linkedin', 'professional.portfolio'],
      fieldPurposes: {
        name: 'Record showcase check-in.',
        'professional.github': 'Share GitHub with the judging panel for project review.',
        'professional.linkedin': 'Optional mentoring contact for judges.',
        'professional.portfolio': 'Share live project website with judges.',
      },
      recipientClubName: 'Coding Club (MGIT Demo)',
      destinationType: 'google_sheets',
      retentionDays: 30,
      settlementGraceHours: 6,
      manualDecisionWindowSeconds: 120,
      entryGraceMinutes: 15,
      offlineAllowed: true,
      offlineMode: 'provisional',
      offlineManualReviewWindowHours: 12,
      allowCsvDownload: true,
      certificateMinSessions: 1,
      assistanceInstructions: 'External visitors welcome! Fictional demo showcase.',
      allowFollowUpOptIn: false,
      followUpDescription: '',
      requireVerifiedAffiliation: false,
      allowVisitors: true,
      extraSchemaFields: [...scExtraFields],
    },
    updatedAtMs: nowMs,
  };
  await db.collection('events').doc(evSc.eventId).set(evSc);
  await db.collection('sessions').doc('ses_mgit_sc_main').set({
    sessionId: 'ses_mgit_sc_main',
    eventId: evSc.eventId,
    clubId: evSc.clubId,
    name: 'Project demo floor',
    startAtMs,
    endAtMs,
    entryOpenAtMs: startAtMs - 15 * 60_000,
    entryCloseAtMs: endAtMs,
    exitTracking: false,
    reEntryRule: 'single_entry',
    maxReEntries: null,
    capacityMode: 'open',
    capacityLimit: null,
    remainingSeats: null,
    occupancyCount: 0,
    seatsFreedOnExit: false,
    exclusiveGroup: null,
    offlineAllowed: true,
    offlineMode: 'provisional',
    gates: [{ gateId: 'lawn_gate', label: 'Showcase desk' }],
    requireRegistration: false,
    allowWalkIns: true,
    requireDurationForCertificate: false,
    minDurationMinutes: null,
    highStakesType: 'none',
    settlementDeadlineMs: endAtMs + 6 * 3600_000,
    manualReviewDeadlineMs: endAtMs + 18 * 3600_000,
    status: 'open',
    policyVersion: 1,
    confirmedCount: 0,
    revision: 1,
  });
  await db.collection('publicEvents').doc(evSc.eventCode).set({
    eventId: evSc.eventId,
    eventCode: evSc.eventCode,
    clubId: evSc.clubId,
    clubName: evSc.clubName,
    institutionName: evSc.institutionName,
    campus: evSc.campus,
    verificationStatus: evSc.verificationStatus,
    title: evSc.title,
    venue: evSc.venue,
    startAtMs,
    endAtMs,
    timezone: evSc.timezone,
    lifecycle: evSc.lifecycle,
    visibility: evSc.visibility,
    requiredFields: evSc.policy.requiredFields,
    optionalFields: evSc.policy.optionalFields,
    fieldPurposes: evSc.policy.fieldPurposes,
    recipientClubName: evSc.policy.recipientClubName,
    destinationType: evSc.policy.destinationType,
    retentionDays: evSc.policy.retentionDays,
    offlineAllowed: true,
    offlineMode: 'provisional',
    assistanceInstructions: evSc.policy.assistanceInstructions,
    cancellationNote: null,
    clubContact: evSc.clubContact,
    isFictionalDemo: true,
    allowVisitors: true,
    extraSchemaFields: [...scExtraFields],
    sessionsPreview: [
      {
        sessionId: 'ses_mgit_sc_main',
        name: 'Project demo floor',
        startAtMs,
        endAtMs,
        status: 'open',
        gates: [{ gateId: 'lawn_gate', label: 'Showcase desk' }],
        offlineAllowed: true,
        offlineMode: 'provisional',
        capacityMode: 'open',
        exitTracking: false,
        reEntryRule: 'single_entry',
      },
    ],
  });
  await db.collection('integrations').doc(`${evSc.clubId}_${evSc.eventId}`).set({
    destinationKey: `${evSc.clubId}_${evSc.eventId}`,
    clubId: evSc.clubId,
    eventId: evSc.eventId,
    provider: 'local_test_sink',
    isMock: true,
    accountEmail: scSink.accountEmail,
    credentialRef: 'mgit-coding-demo@example.invalid',
    spreadsheetId: scSink.spreadsheetId,
    spreadsheetTitle: scSink.spreadsheetTitle,
    sheetTabId: scSink.sheetTabId,
    sheetTabTitle: scSink.sheetTabTitle,
    sharingStatus: 'restricted',
    status: 'connected',
    destinationRevision: 1,
    nextRowPointer: 2,
    columns: scHeaders,
    extraSchemaFields: [...scExtraFields],
    allowCsvDownload: true,
    lastVerifiedAtMs: nowMs,
    lastWriteAtMs: null,
    lastErrorCode: null,
  });

  // Asha's demo volunteer assignment at the showcase (separate from student pass!)
  await db.collection('assignments').doc('asg_mgit_asha_demo').set({
    assignmentId: 'asg_mgit_asha_demo',
    eventId: evSc.eventId,
    eventTitle: evSc.title,
    clubId: evSc.clubId,
    clubName: evSc.clubName,
    sessionIds: ['ses_mgit_sc_main'],
    gateId: 'lawn_gate',
    gateLabel: 'Showcase desk',
    operatorUid: 'stu_mgit_asha',
    operatorDisplayName: 'Asha Rao',
    deviceId: 'dev_asha_mgit',
    shiftLabel: 'Showcase volunteer shift (Demo)',
    status: 'active',
    startsAtMs: startAtMs,
    endsAtMs: endAtMs + 3600_000,
    settlementDeadlineMs: endAtMs + 6 * 3600_000,
    lastContactAtMs: nowMs,
    lastPendingCount: 0,
    closeoutAcknowledgedAtMs: null,
    rehearsal: true,
    offlineAllowed: true,
    offlineMode: 'provisional',
    policyVersion: 1,
  });
  await db.collection('assignments').doc('asg_mgit_vol_ws').set({
    assignmentId: 'asg_mgit_vol_ws',
    eventId: evWs.eventId,
    eventTitle: evWs.title,
    clubId: evWs.clubId,
    clubName: evWs.clubName,
    sessionIds: ['ses_mgit_ws_main'],
    gateId: 'desk_a',
    gateLabel: 'Seminar Hall door',
    operatorUid: 'vol_mgit',
    operatorDisplayName: 'Ananya Verma (Demo Volunteer)',
    deviceId: 'dev_mgit_vol',
    shiftLabel: 'Workshop Gate A',
    status: 'active',
    startsAtMs: startAtMs,
    endsAtMs: endAtMs + 3600_000,
    settlementDeadlineMs: endAtMs + 6 * 3600_000,
    lastContactAtMs: nowMs,
    lastPendingCount: 0,
    closeoutAcknowledgedAtMs: null,
    rehearsal: false,
    offlineAllowed: true,
    offlineMode: 'provisional',
    policyVersion: 1,
  });

  console.log('Seeded synthetic MGIT workspace:', {
    directory: dirStats,
    events: ['MGITWORK', 'MGITSHOW'],
    accounts: ['asha.mgit@example.invalid', 'guest.mgit@example.invalid', 'verifier.mgit@example.invalid', 'mgit.lead@example.invalid', 'mgit.vol@example.invalid'],
  });
}
