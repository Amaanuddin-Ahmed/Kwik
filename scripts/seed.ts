/**
 * Isolated local fixture seeder for Firebase Auth & Firestore Emulators (`demo-kwik-local`).
 * Refuses to run against any non-demo or production project!
 */
import { createServerContext } from '@kwik/api';
import { FULL_MANAGED_HEADERS, NOTICE_VERSION } from '@kwik/contracts';
import { seedMgitWorkspace } from './seed-mgit.ts';

const DEMO_PASSWORD = 'kwik-demo-pass-2026';

async function ensureUser(
  ctx: ReturnType<typeof createServerContext>,
  spec: { uid: string; email: string; displayName: string }
) {
  try {
    await ctx.auth.getUser(spec.uid);
    await ctx.auth.updateUser(spec.uid, { email: spec.email, displayName: spec.displayName, emailVerified: true });
  } catch {
    await ctx.auth.createUser({
      uid: spec.uid,
      email: spec.email,
      password: DEMO_PASSWORD,
      displayName: spec.displayName,
      emailVerified: true,
    });
  }
}

async function main() {
  const projectId = process.env['FIREBASE_PROJECT_ID'] ?? 'demo-kwik-local';
  if (!projectId.startsWith('demo-')) {
    console.error(`REFUSED: scripts/seed.ts only runs on isolated demo-* projects. Got "${projectId}".`);
    process.exit(1);
  }
  process.env['KWIK_ENV'] = 'development';
  process.env['FIREBASE_PROJECT_ID'] = projectId;
  process.env['FIRESTORE_EMULATOR_HOST'] = process.env['FIRESTORE_EMULATOR_HOST'] ?? '127.0.0.1:8080';
  process.env['FIREBASE_AUTH_EMULATOR_HOST'] = process.env['FIREBASE_AUTH_EMULATOR_HOST'] ?? '127.0.0.1:9099';
  process.env['KWIK_SHEET_ADAPTER'] = 'local_test_sink';

  const ctx = createServerContext();
  const db = ctx.db;
  const nowMs = Date.now();
  // Fixed baseline window around current time so demo events are always open right now!
  const startAtMs = nowMs - 30 * 60_000;
  const endAtMs = nowMs + 4 * 3600_000;

  // 1. Two colleges (Section 01 & Phase A)
  await db.collection('institutions').doc('meridian').set({
    institutionKey: 'meridian',
    name: 'Meridian College',
    campus: 'Main campus, Bengaluru',
    timezone: 'Asia/Kolkata',
    verified: true,
  });
  await db.collection('institutions').doc('lakeside').set({
    institutionKey: 'lakeside',
    name: 'Lakeside Institute',
    campus: 'South campus, Hyderabad',
    timezone: 'Asia/Kolkata',
    verified: true,
  });

  // 2. Two similarly named clubs (cross-club boundary test!)
  await db.collection('clubs').doc('club_meridian_code').set({
    clubId: 'club_meridian_code',
    name: 'Meridian Coding Club',
    shortName: 'Meridian Coding',
    institutionKey: 'meridian',
    institutionName: 'Meridian College',
    verificationStatus: 'verified',
    contactLabel: 'coding-desk@meridian.example.invalid',
  });
  await db.collection('clubs').doc('club_meridian_tech').set({
    clubId: 'club_meridian_tech',
    name: 'Meridian Tech Society',
    shortName: 'Meridian Tech',
    institutionKey: 'lakeside',
    institutionName: 'Lakeside Institute',
    verificationStatus: 'unverified_student',
    contactLabel: 'tech-society@lakeside.example.invalid',
  });

  // 3. Fictional users (zero real personal data!)
  const users = [
    { uid: 'stu_asha', email: 'asha.login@example.invalid', displayName: 'Asha Rao' },
    { uid: 'stu_ravi', email: 'ravi.login@example.invalid', displayName: 'రవి తేజ' },
    { uid: 'stu_nila', email: 'nila.login@example.invalid', displayName: 'N. Rao' },
    { uid: 'org_priya', email: 'priya.lead@example.invalid', displayName: 'Priya Nair' },
    { uid: 'vol_karan', email: 'karan.vol@example.invalid', displayName: 'Karan Verma' },
    { uid: 'vol_meera', email: 'meera.vol@example.invalid', displayName: 'Meera Iyer' },
    { uid: 'rev_arjun', email: 'arjun.reviewer@example.invalid', displayName: 'Dr. Arjun Menon' },
    { uid: 'org_dev', email: 'dev.otherclub@example.invalid', displayName: 'Dev Patel' },
  ];
  for (const u of users) await ensureUser(ctx, u);

  // Profiles + affiliations (distinct sentinels for privacy tests!)
  await db.collection('profiles').doc('stu_asha').set({
    uid: 'stu_asha',
    displayName: 'Asha Rao',
    contactEmail: 'asha@example.invalid',
    contactEmailVerified: false,
    phone: '+919876500001',
    phoneCountry: '+91',
    phoneVerified: false,
    bio: 'Open source student attending workshops.',
    defaults: { preset: 'name_and_email', selectedFields: ['name', 'email'], askBeforeSharing: true },
    defaultAffiliationId: 'aff_asha_lakeside',
    profileRevision: 1,
    updatedAtMs: nowMs,
  });
  await db.collection('profiles').doc('stu_asha').collection('affiliations').doc('aff_asha_lakeside').set({
    id: 'aff_asha_lakeside',
    institutionKey: 'lakeside',
    institutionName: 'Lakeside Institute',
    campus: 'South campus',
    rollNumber: '0017/CS',
    branch: 'Computer Science',
    year: 'Third year',
    isVisitor: false,
    verified: false,
    evidenceRef: null,
    updatedAtMs: nowMs,
  });
  await db.collection('profiles').doc('stu_asha').collection('affiliations').doc('aff_asha_meridian').set({
    id: 'aff_asha_meridian',
    institutionKey: 'meridian',
    institutionName: 'Meridian College',
    campus: 'Exchange semester',
    rollNumber: '0042',
    branch: 'Computer Science, AI',
    year: 'Third year',
    isVisitor: false,
    verified: false,
    evidenceRef: null,
    updatedAtMs: nowMs,
  });

  await db.collection('profiles').doc('stu_ravi').set({
    uid: 'stu_ravi',
    displayName: 'రవి తేజ',
    contactEmail: 'ravi.cert@example.invalid',
    contactEmailVerified: false,
    phone: '+919876500002',
    phoneCountry: '+91',
    phoneVerified: false,
    bio: 'తెలుగు bio sample — learning Git and Cloud.',
    defaults: { preset: 'name_only', selectedFields: ['name'], askBeforeSharing: true },
    defaultAffiliationId: 'aff_ravi_meridian',
    profileRevision: 1,
    updatedAtMs: nowMs,
  });
  await db.collection('profiles').doc('stu_ravi').collection('affiliations').doc('aff_ravi_meridian').set({
    id: 'aff_ravi_meridian',
    institutionKey: 'meridian',
    institutionName: 'Meridian College',
    campus: 'Main campus',
    rollNumber: '0042', // Same roll number as Asha's exchange affiliation (A01!)
    branch: 'Electronics, Robotics',
    year: 'Second year',
    isVisitor: false,
    verified: false,
    evidenceRef: null,
    updatedAtMs: nowMs,
  });

  await db.collection('profiles').doc('stu_nila').set({
    uid: 'stu_nila',
    displayName: 'N. Rao',
    contactEmail: 'nila.cert@example.invalid',
    contactEmailVerified: false,
    phone: '+919876500003',
    phoneCountry: '+91',
    phoneVerified: false,
    bio: 'Participant for name correction demo.',
    defaults: { preset: 'name_and_email', selectedFields: ['name', 'email'], askBeforeSharing: true },
    defaultAffiliationId: 'aff_nila_lakeside',
    profileRevision: 1,
    updatedAtMs: nowMs,
  });
  await db.collection('profiles').doc('stu_nila').collection('affiliations').doc('aff_nila_lakeside').set({
    id: 'aff_nila_lakeside',
    institutionKey: 'lakeside',
    institutionName: 'Lakeside Institute',
    campus: 'South campus',
    rollNumber: '0088',
    branch: 'Information Tech',
    year: 'First year',
    isVisitor: false,
    verified: false,
    evidenceRef: null,
    updatedAtMs: nowMs,
  });

  // 4. Club memberships & private club records
  await db.collection('clubs_private').doc('club_meridian_code').set({
    clubId: 'club_meridian_code',
    accountableOwnerUid: 'org_priya',
    backupAdminUid: null,
    pendingHandoverToUid: null,
    createdAtMs: nowMs,
  });
  await db.collection('clubs_private').doc('club_meridian_tech').set({
    clubId: 'club_meridian_tech',
    accountableOwnerUid: 'org_dev',
    backupAdminUid: null,
    pendingHandoverToUid: null,
    createdAtMs: nowMs,
  });

  await db.collection('memberships').doc('club_meridian_code_org_priya').set({
    id: 'club_meridian_code_org_priya',
    clubId: 'club_meridian_code',
    clubName: 'Meridian Coding Club',
    uid: 'org_priya',
    role: 'owner',
    status: 'active',
    effectiveFromMs: nowMs,
    effectiveUntilMs: null,
  });
  await db.collection('memberships').doc('club_meridian_code_rev_arjun').set({
    id: 'club_meridian_code_rev_arjun',
    clubId: 'club_meridian_code',
    clubName: 'Meridian Coding Club',
    uid: 'rev_arjun',
    role: 'reviewer',
    status: 'active',
    effectiveFromMs: nowMs,
    effectiveUntilMs: null,
  });
  await db.collection('memberships').doc('club_meridian_tech_org_dev').set({
    id: 'club_meridian_tech_org_dev',
    clubId: 'club_meridian_tech',
    clubName: 'Meridian Tech Society',
    uid: 'org_dev',
    role: 'owner',
    status: 'active',
    effectiveFromMs: nowMs,
    effectiveUntilMs: null,
  });

  // 5. Event 1: Git to Cloud workshop (connected to Local Test Sink!)
  const sinkMeta = await ctx.sheetAdapter.createSpreadsheet({
    credentialRef: 'coding-club-sheets@example.invalid',
    title: 'kwik — Git to Cloud — 2026-12-26',
    tabTitle: 'Attendance',
    headers: FULL_MANAGED_HEADERS,
  });

  const ev1 = {
    eventId: 'ev_git_to_cloud',
    eventCode: 'GITCLOUD',
    clubId: 'club_meridian_code',
    clubName: 'Meridian Coding Club',
    institutionKey: 'meridian',
    institutionName: 'Meridian College',
    campus: 'Main campus',
    verificationStatus: 'verified',
    title: 'Git to Cloud',
    venue: 'West Hall Auditorium',
    timezone: 'Asia/Kolkata',
    visibility: 'public',
    lifecycle: 'live',
    startAtMs,
    endAtMs,
    activePolicyVersion: 1,
    destinationRevision: 1,
    revision: 1,
    rehearsal: false,
    cancellationNote: null,
    clubContact: 'coding-desk@meridian.example.invalid',
    policy: {
      template: 'registered_workshop',
      requiredFields: ['name'],
      optionalFields: ['email'],
      fieldPurposes: {
        name: 'Record your attendance for Git to Cloud.',
        email: 'Optional. The club uses it to send your certificate.',
      },
      recipientClubName: 'Meridian Coding Club',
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
      assistanceInstructions: 'Visit the help desk beside West Hall for setup or registration help.',
      allowFollowUpOptIn: false,
      followUpDescription: '',
    },
    updatedAtMs: nowMs,
  };
  await db.collection('events').doc(ev1.eventId).set(ev1);
  await db.collection('policyVersions').doc(`${ev1.eventId}_v1`).set({
    eventId: ev1.eventId,
    version: 1,
    ...ev1.policy,
    noticeVersion: NOTICE_VERSION,
    publishedAtMs: nowMs,
  });

  const ses1 = {
    sessionId: 'ses_git_main',
    eventId: ev1.eventId,
    clubId: ev1.clubId,
    name: 'Morning workshop',
    startAtMs,
    endAtMs,
    entryOpenAtMs: startAtMs - 30 * 60_000,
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
    gates: [
      { gateId: 'west', label: 'West Hall door' },
      { gateId: 'east', label: 'East door' },
    ],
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
  };
  await db.collection('sessions').doc(ses1.sessionId).set(ses1);
  await db.collection('publicEvents').doc(ev1.eventCode).set({
    eventId: ev1.eventId,
    eventCode: ev1.eventCode,
    clubId: ev1.clubId,
    clubName: ev1.clubName,
    institutionName: ev1.institutionName,
    campus: ev1.campus,
    verificationStatus: ev1.verificationStatus,
    title: ev1.title,
    venue: ev1.venue,
    startAtMs,
    endAtMs,
    timezone: ev1.timezone,
    lifecycle: ev1.lifecycle,
    visibility: ev1.visibility,
    requiredFields: ev1.policy.requiredFields,
    optionalFields: ev1.policy.optionalFields,
    fieldPurposes: ev1.policy.fieldPurposes,
    recipientClubName: ev1.policy.recipientClubName,
    destinationType: ev1.policy.destinationType,
    retentionDays: ev1.policy.retentionDays,
    offlineAllowed: ev1.policy.offlineAllowed,
    offlineMode: ev1.policy.offlineMode,
    assistanceInstructions: ev1.policy.assistanceInstructions,
    cancellationNote: null,
    clubContact: ev1.clubContact,
    sessionsPreview: [
      {
        sessionId: ses1.sessionId,
        name: ses1.name,
        startAtMs,
        endAtMs,
        status: ses1.status,
        gates: ses1.gates,
        offlineAllowed: true,
        offlineMode: 'provisional',
        capacityMode: 'open',
        exitTracking: false,
        reEntryRule: 'single_entry',
      },
    ],
  });
  await db.collection('integrations').doc(`${ev1.clubId}_${ev1.eventId}`).set({
    destinationKey: `${ev1.clubId}_${ev1.eventId}`,
    clubId: ev1.clubId,
    eventId: ev1.eventId,
    provider: 'local_test_sink',
    isMock: true,
    accountEmail: sinkMeta.accountEmail,
    credentialRef: 'coding-club-sheets@example.invalid',
    spreadsheetId: sinkMeta.spreadsheetId,
    spreadsheetTitle: sinkMeta.spreadsheetTitle,
    sheetTabId: sinkMeta.sheetTabId,
    sheetTabTitle: sinkMeta.sheetTabTitle,
    sharingStatus: 'restricted',
    status: 'connected',
    destinationRevision: 1,
    nextRowPointer: 2,
    columns: [...FULL_MANAGED_HEADERS],
    allowCsvDownload: true,
    lastVerifiedAtMs: nowMs,
    lastWriteAtMs: null,
    lastErrorCode: null,
  });

  // 6. Event 2: Restricted 30-seat lab
  const ev2 = {
    eventId: 'ev_security_lab',
    eventCode: 'SECLAB30',
    clubId: 'club_meridian_code',
    clubName: 'Meridian Coding Club',
    institutionKey: 'meridian',
    institutionName: 'Meridian College',
    campus: 'Main campus',
    verificationStatus: 'verified',
    title: 'Cloud Security Lab',
    venue: 'Lab 304, Block B',
    timezone: 'Asia/Kolkata',
    visibility: 'public',
    lifecycle: 'live',
    startAtMs,
    endAtMs,
    activePolicyVersion: 1,
    destinationRevision: 1,
    revision: 1,
    rehearsal: false,
    cancellationNote: null,
    clubContact: 'coding-desk@meridian.example.invalid',
    policy: {
      template: 'lab',
      requiredFields: ['name', 'roll_number'],
      optionalFields: ['branch', 'year'],
      fieldPurposes: {
        name: 'Record lab attendance for department credit.',
        roll_number: 'Verify your seat on the department on-duty letter.',
        branch: 'Group lab reports by department.',
        year: 'Track cohort participation.',
      },
      recipientClubName: 'Meridian Coding Club',
      destinationType: 'kwik_only',
      retentionDays: 30,
      settlementGraceHours: 0,
      manualDecisionWindowSeconds: 120,
      entryGraceMinutes: 10,
      offlineAllowed: false,
      offlineMode: 'none',
      offlineManualReviewWindowHours: 0,
      allowCsvDownload: true,
      certificateMinSessions: 1,
      assistanceInstructions: 'Strict 30-seat lab. Wait at the lab door desk if offline or full.',
      allowFollowUpOptIn: false,
      followUpDescription: '',
    },
    updatedAtMs: nowMs,
  };
  const ses2 = {
    sessionId: 'ses_lab_304',
    eventId: ev2.eventId,
    clubId: ev2.clubId,
    name: 'Hands-on lab',
    startAtMs,
    endAtMs,
    entryOpenAtMs: startAtMs - 15 * 60_000,
    entryCloseAtMs: endAtMs,
    exitTracking: true,
    reEntryRule: 'limited_reentry',
    maxReEntries: 2,
    capacityMode: 'hard_room_cap',
    capacityLimit: 30,
    remainingSeats: 30,
    occupancyCount: 0,
    seatsFreedOnExit: false,
    exclusiveGroup: 'slot_morning_lab',
    offlineAllowed: false,
    offlineMode: 'none',
    gates: [{ gateId: 'lab_door', label: 'Lab 304 door' }],
    requireRegistration: false,
    allowWalkIns: true,
    requireDurationForCertificate: false,
    minDurationMinutes: null,
    highStakesType: 'none',
    settlementDeadlineMs: endAtMs,
    manualReviewDeadlineMs: endAtMs,
    status: 'open',
    policyVersion: 1,
    confirmedCount: 0,
    revision: 1,
  };
  await db.collection('events').doc(ev2.eventId).set(ev2);
  await db.collection('sessions').doc(ses2.sessionId).set(ses2);
  await db.collection('publicEvents').doc(ev2.eventCode).set({
    eventId: ev2.eventId,
    eventCode: ev2.eventCode,
    clubId: ev2.clubId,
    clubName: ev2.clubName,
    institutionName: ev2.institutionName,
    campus: ev2.campus,
    verificationStatus: ev2.verificationStatus,
    title: ev2.title,
    venue: ev2.venue,
    startAtMs,
    endAtMs,
    timezone: ev2.timezone,
    lifecycle: ev2.lifecycle,
    visibility: ev2.visibility,
    requiredFields: ev2.policy.requiredFields,
    optionalFields: ev2.policy.optionalFields,
    fieldPurposes: ev2.policy.fieldPurposes,
    recipientClubName: ev2.policy.recipientClubName,
    destinationType: ev2.policy.destinationType,
    retentionDays: ev2.policy.retentionDays,
    offlineAllowed: false,
    offlineMode: 'none',
    assistanceInstructions: ev2.policy.assistanceInstructions,
    cancellationNote: null,
    clubContact: ev2.clubContact,
    sessionsPreview: [
      {
        sessionId: ses2.sessionId,
        name: ses2.name,
        startAtMs,
        endAtMs,
        status: ses2.status,
        gates: ses2.gates,
        offlineAllowed: false,
        offlineMode: 'none',
        capacityMode: 'hard_room_cap',
        exitTracking: true,
        reEntryRule: 'limited_reentry',
      },
    ],
  });

  // 7. Two active volunteer assignments for Git to Cloud
  await db.collection('assignments').doc('asg_karan_west').set({
    assignmentId: 'asg_karan_west',
    eventId: ev1.eventId,
    eventTitle: ev1.title,
    clubId: ev1.clubId,
    clubName: ev1.clubName,
    sessionIds: [ses1.sessionId],
    gateId: 'west',
    gateLabel: 'West Hall door',
    operatorUid: 'vol_karan',
    operatorDisplayName: 'Karan Verma',
    deviceId: 'dev_karan_1',
    shiftLabel: 'Morning West Hall',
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
  await db.collection('assignments').doc('asg_meera_east').set({
    assignmentId: 'asg_meera_east',
    eventId: ev1.eventId,
    eventTitle: ev1.title,
    clubId: ev1.clubId,
    clubName: ev1.clubName,
    sessionIds: [ses1.sessionId],
    gateId: 'east',
    gateLabel: 'East door',
    operatorUid: 'vol_meera',
    operatorDisplayName: 'Meera Iyer',
    deviceId: 'dev_meera_1',
    shiftLabel: 'Morning East Door',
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

  console.log('Seeded isolated kwik demo fixtures on', projectId);
  console.log('  Events   : GITCLOUD (Git to Cloud, Local Test Sink:', sinkMeta.spreadsheetId, '), SECLAB30 (Cloud Security Lab)');
  console.log('  Password :', DEMO_PASSWORD);
  console.log('  Accounts : asha.login@example.invalid | ravi.login@example.invalid | nila.login@example.invalid');
  console.log('             priya.lead@example.invalid | karan.vol@example.invalid | meera.vol@example.invalid');
  console.log('             arjun.reviewer@example.invalid | dev.otherclub@example.invalid');

  await seedMgitWorkspace(ctx);
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
