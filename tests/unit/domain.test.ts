import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPlainDisclosureNotice,
  buildSafeCsv,
  formatEventDiscoveryPayload,
  formatPresentationEnvelope,
  isFormulaRisk,
  normaliseReadbackRow,
  parseEventDiscoveryCode,
  parsePresentationEnvelope,
  parseSafeCsv,
  projectRowValues,
  rowsEqual,
  sanitizeCsvCell,
  validatePublicClientEnv,
  validateServerEnv,
} from '@kwik/contracts';
import {
  assessClockDrift,
  computeAttendedDuration,
  evaluateVisitTransition,
  FakeClock,
  formatEventTime,
  formatIsoWithOffset,
  isSafeInternalRoute,
  isWithinHalfOpenWindow,
  resolveApprovedProjection,
  ScannerDebounceController,
  validateBio,
  validateDisplayName,
  validateEventAndSessionsPolicy,
  validatePhone,
  validateRollNumber,
} from '@kwik/domain';
import { contrastRatio, DARK_THEME, LIGHT_THEME } from '@kwik/design';
import { PassBrightnessController } from '../../apps/mobile/dist-test/lib/brightness.js';

test('design tokens meet WCAG 2.2 AA contrast in both light and dark themes', () => {
  const check = (name: string, fg: string, bg: string, min: number) => {
    const ratio = contrastRatio(fg, bg);
    assert.ok(ratio >= min, `${name} contrast ${ratio.toFixed(2)}:1 < ${min}:1 (${fg} on ${bg})`);
  };
  check('light ink/paper', LIGHT_THEME.ink, LIGHT_THEME.paper, 4.5);
  check('light inkSecondary/paper', LIGHT_THEME.inkSecondary, LIGHT_THEME.paper, 4.5);
  check('light inkMuted/paper', LIGHT_THEME.inkMuted, LIGHT_THEME.paper, 4.5);
  check('light actionInk/action', LIGHT_THEME.actionInk, LIGHT_THEME.action, 4.5);
  check('light amber/amberTint', LIGHT_THEME.amber, LIGHT_THEME.amberTint, 4.5);
  check('light red/redTint', LIGHT_THEME.red, LIGHT_THEME.redTint, 4.5);
  check('light borderStrong/paper', LIGHT_THEME.borderStrong, LIGHT_THEME.paper, 3.0);
  check('light qrInk/qrSurface', LIGHT_THEME.qrInk, LIGHT_THEME.qrSurface, 15.0);

  check('dark ink/paper', DARK_THEME.ink, DARK_THEME.paper, 4.5);
  check('dark inkSecondary/paper', DARK_THEME.inkSecondary, DARK_THEME.paper, 4.5);
  check('dark inkMuted/paper', DARK_THEME.inkMuted, DARK_THEME.paper, 4.5);
  check('dark actionInk/action', DARK_THEME.actionInk, DARK_THEME.action, 4.5);
  check('dark amber/amberTint', DARK_THEME.amber, DARK_THEME.amberTint, 4.5);
  check('dark red/redTint', DARK_THEME.red, DARK_THEME.redTint, 4.5);
  check('dark borderStrong/paper', DARK_THEME.borderStrong, DARK_THEME.paper, 3.0);
  check('dark qrInk/qrSurface', DARK_THEME.qrInk, DARK_THEME.qrSurface, 15.0);
});

test('environment validation blocks local_test_sink and emulators in production and staging→prod cross-wiring', () => {
  const prodSink = validateServerEnv({
    KWIK_ENV: 'production',
    FIREBASE_PROJECT_ID: 'kwik-prod-real',
    KWIK_SHEET_ADAPTER: 'local_test_sink',
    KWIK_CREDENTIAL_KEY_B64: 'x'.repeat(44),
  });
  assert.equal(prodSink.valid, false);
  assert.ok(prodSink.errors.some((e) => e.includes('local_test_sink')));

  const stagingToProd = validatePublicClientEnv({
    env: 'staging',
    projectId: 'kwik-production',
    apiBaseUrl: 'https://staging.example.invalid',
    useEmulators: 'false',
    sheetAdapter: 'google_sheets',
  });
  assert.equal(stagingToProd.valid, false);
  assert.ok(stagingToProd.errors.some((e) => e.includes('production')));

  const devOk = validateServerEnv({
    KWIK_ENV: 'development',
    FIREBASE_PROJECT_ID: 'demo-kwik-local',
    KWIK_SHEET_ADAPTER: 'local_test_sink',
  });
  assert.equal(devOk.valid, true);
  assert.equal(devOk.isNonProduction, true);
});

test('A05: inclusive names, Telugu scripts, leading-zero roll numbers, and grapheme bio limit', () => {
  assert.equal(validateDisplayName('రవి తేజ'), null);
  assert.equal(validateDisplayName("O'Connor-Singh"), null);
  assert.equal(validateDisplayName('   \u200B  ')?.field, 'displayName');
  assert.equal(validateRollNumber('0017/CS'), null);
  assert.equal(validateRollNumber('0042'), null);
  assert.equal(validatePhone('+91 98765 00001'), null);

  // Composed emoji/ZWJ or Telugu vowel clusters count as user-perceived graphemes
  const telugu150 = 'క'.repeat(149) + 'కి'; // 150 graphemes (కి is 2 code units)
  assert.equal(validateBio(telugu150), null);
  assert.ok(validateBio(telugu150 + 'అ') != null);
});

test('D05: safe CSV parsing preserves leading zeros/quotes/multiline and neutralizes formula injection', () => {
  assert.equal(isFormulaRisk('=CMD()'), true);
  assert.equal(isFormulaRisk('   =1+1'), true);
  assert.equal(isFormulaRisk('\t@SUM(A1)'), true);
  assert.equal(isFormulaRisk('+919876500001'), true);
  assert.equal(isFormulaRisk('Asha Rao'), false);

  const built = buildSafeCsv(
    ['Name', 'Phone', 'Branch', 'Roll No', 'Bio'],
    [['=Asha', '+919876500001', 'Computer Science, AI', '0017/CS', 'Line 1\nLine 2']]
  );
  assert.ok(built.csv.includes("'=Asha"));
  assert.ok(built.csv.includes("'+919876500001"));
  assert.ok(built.csv.includes('"Computer Science, AI"'));
  assert.equal(built.neutralizedCount, 2);

  const parsed = parseSafeCsv(built.csv);
  assert.deepEqual(parsed.rejectedReasons, []);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0]?.[3], '0017/CS');
  assert.equal(parsed.rows[0]?.[2], 'Computer Science, AI');
  assert.equal(parsed.rows[0]?.[4], 'Line 1\nLine 2');
});

test('QR envelope strictly separates attendance passes from URLs, discovery codes, and invites', () => {
  const valid = formatPresentationEnvelope('general', 'abcDEF123456_7890-ghijkl');
  const parsed = parsePresentationEnvelope(valid);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.mode, 'general');
    assert.ok(!parsed.raw.includes('@'));
  }
  assert.deepEqual(parsePresentationEnvelope('https://evil.example/steal'), { ok: false, reason: 'url_rejected' });
  assert.deepEqual(parsePresentationEnvelope(formatEventDiscoveryPayload('GITCLOUD')), { ok: false, reason: 'discovery_code' });
  assert.deepEqual(parsePresentationEnvelope('kwik-invite:AB23CD'), { ok: false, reason: 'invite_code' });
  assert.equal(parseEventDiscoveryCode('kwik-event:gitcloud'), 'GITCLOUD');
  assert.equal(isSafeInternalRoute('/e/GITCLOUD'), true);
  assert.equal(isSafeInternalRoute('https://evil.example'), false);
  assert.equal(isSafeInternalRoute('//evil.example'), false);
});

test('policy engine blocks incompatible combinations (strict offline capacity, unlimited re-entry w/o exit, high stakes, unverified phone)', () => {
  const now = Date.UTC(2026, 11, 29, 4, 45, 0);
  const issues = validateEventAndSessionsPolicy({
    verificationStatus: 'unverified_student',
    eventStartAtMs: now,
    eventEndAtMs: now + 3600_000,
    policy: {
      template: 'lab',
      requiredFields: ['name', 'phone'],
      optionalFields: [],
      fieldPurposes: { name: 'Attendance', phone: 'Alerts' },
      recipientClubName: 'Test Club',
      destinationType: 'kwik_only',
      retentionDays: 30,
      settlementGraceHours: 0,
      manualDecisionWindowSeconds: 120,
      entryGraceMinutes: 10,
      offlineAllowed: true,
      offlineMode: 'provisional',
      offlineManualReviewWindowHours: 0,
      allowCsvDownload: false,
      certificateMinSessions: 1,
      assistanceInstructions: 'Help desk',
      allowFollowUpOptIn: false,
      followUpDescription: '',
    },
    sessions: [
      {
        name: 'Lab 1',
        startAtMs: now,
        endAtMs: now + 3600_000,
        entryOpenAtMs: now,
        entryCloseAtMs: now + 3600_000,
        exitTracking: false,
        reEntryRule: 'unlimited_with_exit',
        maxReEntries: null,
        capacityMode: 'hard_room_cap',
        capacityLimit: 30,
        seatsFreedOnExit: false,
        exclusiveGroup: null,
        offlineAllowed: true,
        offlineMode: 'provisional',
        gates: [{ gateId: 'door', label: 'Door' }],
        requireRegistration: false,
        allowWalkIns: false,
        requireDurationForCertificate: false,
        minDurationMinutes: null,
        highStakesType: 'exam',
      },
    ],
  });
  const fields = new Set(issues.filter((i) => i.severity === 'blocker').map((i) => i.field));
  assert.ok(fields.has('verificationStatus'));
  assert.ok(fields.has('session.Lab 1.offlineMode'));
  assert.ok(fields.has('session.Lab 1.reEntryRule'));
  assert.ok(fields.has('session.Lab 1.highStakesType'));
});

test('A04/A07: projection excludes login email, unrequested fields, and shifts zero columns', () => {
  const proj = resolveApprovedProjection({
    policyRequired: ['name'],
    policyOptional: ['email'],
    selectedFieldIds: ['name', 'email'],
    profile: {
      uid: 'u1',
      displayName: 'Asha Rao',
      contactEmail: '', // blank contact email — MUST stay blank!
      contactEmailVerified: false,
      phone: '+919876500001',
      phoneCountry: '+91',
      phoneVerified: false,
      bio: 'Secret bio',
      defaults: { preset: 'name_and_email', selectedFields: ['name', 'email'], askBeforeSharing: true },
      defaultAffiliationId: null,
      profileRevision: 1,
      updatedAtMs: 1,
    },
    affiliation: {
      id: 'a1',
      institutionKey: 'lakeside',
      institutionName: 'Lakeside',
      campus: '',
      rollNumber: '0017/CS',
      branch: 'CSE',
      year: 'Third year',
      isVisitor: false,
      verified: false,
      evidenceRef: null,
      updatedAtMs: 1,
    },
  });
  assert.equal(proj.ok, true);
  assert.equal(proj.values.email, undefined);
  assert.equal(proj.values.phone, undefined);

  const row = projectRowValues({
    timestampIsoWithOffset: '2026-12-29T10:15:00+05:30',
    approvedFields: ['name', 'email'],
    approvedValues: { name: 'Asha Rao', email: 'asha@example.invalid' },
    sessionName: 'Morning workshop',
    attendanceStatus: 'confirmed',
    localRowRef: 'kw-1',
    revision: 1,
    includeExtended: false,
  });
  assert.deepEqual(row, ['2026-12-29T10:15:00+05:30', 'Asha Rao', 'asha@example.invalid', '', '', '', '']);
  assert.equal(rowsEqual(row, ['2026-12-29T10:15:00+05:30', 'Asha Rao', 'asha@example.invalid'], 7), true);
  assert.equal(normaliseReadbackRow(['a', 'b'], 4).length, 4);

  const rejectExtra = resolveApprovedProjection({
    policyRequired: ['name'],
    policyOptional: [],
    selectedFieldIds: ['name', 'roll_number'],
    profile: { uid: 'u1', displayName: 'Asha', contactEmail: '', contactEmailVerified: false, phone: '', phoneCountry: '+91', phoneVerified: false, bio: '', defaults: { preset: 'name_only', selectedFields: ['name'], askBeforeSharing: true }, defaultAffiliationId: null, profileRevision: 1, updatedAtMs: 1 },
    affiliation: null,
  });
  assert.equal(rejectExtra.ok, false);
  assert.deepEqual(rejectExtra.rejectedUnrequested, ['roll_number']);
});

test('B12: visit state machine & non-overlapping duration merge', () => {
  assert.equal(evaluateVisitTransition({ currentState: 'never_entered', action: 'exit', reEntryRule: 'single_entry', completedReEntries: 0, maxReEntries: null, seatsFreedOnExit: false }).outcome, 'exit_without_entry');
  assert.equal(evaluateVisitTransition({ currentState: 'inside', action: 'entry', reEntryRule: 'limited_reentry', completedReEntries: 0, maxReEntries: 2, seatsFreedOnExit: false }).outcome, 'duplicate_entry');
  assert.equal(evaluateVisitTransition({ currentState: 'outside', action: 'exit', reEntryRule: 'limited_reentry', completedReEntries: 0, maxReEntries: 2, seatsFreedOnExit: true }).outcome, 'duplicate_exit');
  assert.equal(evaluateVisitTransition({ currentState: 'outside', action: 'entry', reEntryRule: 'single_entry', completedReEntries: 0, maxReEntries: null, seatsFreedOnExit: false }).outcome, 'reentry_blocked');
  assert.equal(evaluateVisitTransition({ currentState: 'outside', action: 'entry', reEntryRule: 'limited_reentry', completedReEntries: 1, maxReEntries: 2, seatsFreedOnExit: true }).outcome, 'reenter');

  const dur = computeAttendedDuration([
    { entryAtMs: 0, exitAtMs: 1800_000 },
    { entryAtMs: 1200_000, exitAtMs: 3600_000 }, // overlaps
    { entryAtMs: 4000_000, exitAtMs: null },     // missing exit
  ]);
  assert.equal(dur.totalSeconds, 3600);
  assert.equal(dur.incompleteExitCount, 1);
});

test('B08 & E02: scanner debounce holds code across repeated frames and rejects busy multi-code frames', () => {
  const d = new ScannerDebounceController();
  const pass = formatPresentationEnvelope('general', 'VALID_HANDLE_0123456789012');
  const busy = d.evaluateFrame([pass, 'kwik-event:GITCLOUD'], 100);
  assert.equal(busy.action, 'multi_code_warning');

  const first = d.evaluateFrame([pass], 200);
  assert.equal(first.action, 'accept');
  // Hold still for 5s -> ignored (single logical operation!)
  for (let t = 300; t <= 5200; t += 250) {
    assert.equal(d.evaluateFrame([pass], t).action, 'ignore');
  }
  d.rearm(true);
  assert.equal(d.evaluateFrame([pass], 5300).action, 'ignore'); // not removed yet
  d.evaluateFrame([], 5400); // removed
  assert.equal(d.evaluateFrame([pass], 6500).action, 'accept'); // deliberate re-scan
});

test('E03: brightness controller boosts and restores on exit, reporting manual guidance if OS denies', async () => {
  let level = 0.3;
  let restoredSystem = false;
  const ctrl = new PassBrightnessController({
    getBrightness: async () => level,
    setBrightness: async (v) => { level = v; },
    restoreSystem: async () => { restoredSystem = true; level = 0.3; },
  });
  assert.deepEqual(await ctrl.boost(0.95), { ok: true, manualGuidance: false });
  assert.equal(level, 0.95);
  await ctrl.restore();
  assert.equal(restoredSystem, true);
  assert.equal(level, 0.3);

  const denied = new PassBrightnessController({
    getBrightness: async () => { throw new Error('blocked'); },
    setBrightness: async () => { throw new Error('blocked'); },
  });
  assert.deepEqual(await denied.boost(0.95), { ok: false, manualGuidance: true });
});

test('time helpers format IST offset & detect half-open windows and clock jumps', () => {
  const clock = new FakeClock(Date.UTC(2026, 11, 29, 4, 45, 0)); // 10:15 am IST
  assert.equal(formatIsoWithOffset(clock.nowMs(), 'Asia/Kolkata'), '2026-12-29T10:15:00+05:30');
  assert.ok(formatEventTime(clock.nowMs(), 'Asia/Kolkata').includes('2026'));
  assert.equal(isWithinHalfOpenWindow(100, 100, 200), true);
  assert.equal(isWithinHalfOpenWindow(200, 100, 200), false);
  assert.equal(assessClockDrift({ lastServerSampleMs: 1000, lastDeviceWallMs: 1000 + 400_000, currentDeviceWallMs: 1000 + 400_000, lastMonotonicSeq: 10, currentMonotonicSeq: 11 }).uncertain, true);
  assert.equal(assessClockDrift({ lastServerSampleMs: 1000, lastDeviceWallMs: 1000, currentDeviceWallMs: 2000, lastMonotonicSeq: 50, currentMonotonicSeq: 10 }).reason, 'device_restarted');
  assert.ok(buildPlainDisclosureNotice({ clubName: 'Meridian Coding Club', eventTitle: 'Git to Cloud', requiredFields: ['name'], optionalFields: ['email'], destinationType: 'google_sheets' }).includes('restricted Google Sheet'));
  assert.equal(sanitizeCsvCell('=1+1').text, "'=1+1");
});
