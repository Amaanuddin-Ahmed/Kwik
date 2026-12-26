import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, setDoc, query, where } from 'firebase/firestore';

let testEnv: RulesTestEnvironment;

test.before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-kwik-local',
    firestore: {
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });
});

test.after(async () => {
  await testEnv?.cleanup();
});

test('Firestore rules: default deny, zero direct client writes, owner isolation, reviewer & volunteer restrictions', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'profiles/stu_asha'), { uid: 'stu_asha', displayName: 'Asha Rao' });
    await setDoc(doc(db, 'inboxProjections/stu_asha/items/req_1'), { status: 'pending', deadlineAtMs: 999 });
    await setDoc(doc(db, 'scannerProjections/vol_karan/items/op_1'), { code: 'WAIT_FOR_APPROVAL' });
    await setDoc(doc(db, 'attendance/ses1_stu_asha'), { subjectUid: 'stu_asha', receiptSuffix: 'AAA111' });
    await setDoc(doc(db, 'assignments/asg_karan'), { operatorUid: 'vol_karan', eventId: 'ev1' });
    await setDoc(doc(db, 'memberships/club1_rev_arjun'), { uid: 'rev_arjun', role: 'reviewer', status: 'active' });
    await setDoc(doc(db, 'publicEvents/GITCLOUD'), { visibility: 'public', title: 'Git to Cloud' });
    await setDoc(doc(db, 'publicEvents/PRIVATE1'), { visibility: 'private', title: 'Secret' });
    await setDoc(doc(db, 'snapshots/snp_1'), { values: { phone: '+919876500001' } });
    await setDoc(doc(db, 'providerCredentials/cred_1'), { encryptedRefreshToken: 'secret' });
  });

  const anonDb = testEnv.unauthenticatedContext().firestore();
  const ashaDb = testEnv.authenticatedContext('stu_asha', { email_verified: true }).firestore();
  const raviDb = testEnv.authenticatedContext('stu_ravi', { email_verified: true }).firestore();
  const karanDb = testEnv.authenticatedContext('vol_karan', { email_verified: true }).firestore();
  const arjunDb = testEnv.authenticatedContext('rev_arjun', { email_verified: true }).firestore();

  const unverified = testEnv.authenticatedContext('stu_asha', { email_verified: false }).firestore();
  await assertFails(getDoc(doc(unverified, 'profiles/stu_asha')));
  await assertFails(getDocs(collection(unverified, 'inboxProjections/stu_asha/items')));
  // Unauthenticated reads strictly denied everywhere
  await assertFails(getDoc(doc(anonDb, 'profiles/stu_asha')));
  await assertFails(getDoc(doc(anonDb, 'publicEvents/GITCLOUD')));

  // Public preview: authenticated single-doc GET allowed for public only; LIST forbidden!
  await assertSucceeds(getDoc(doc(ashaDb, 'publicEvents/GITCLOUD')));
  await assertFails(getDoc(doc(ashaDb, 'publicEvents/PRIVATE1')));
  await assertFails(getDocs(collection(ashaDb, 'publicEvents')));

  // Owner-only reads
  await assertSucceeds(getDoc(doc(ashaDb, 'profiles/stu_asha')));
  await assertFails(getDoc(doc(raviDb, 'profiles/stu_asha')));
  await assertSucceeds(getDocs(query(collection(ashaDb, 'inboxProjections/stu_asha/items'), where('status', '==', 'pending'))));
  await assertFails(getDocs(collection(raviDb, 'inboxProjections/stu_asha/items')));

  // Volunteer scanner projection & assignments isolation
  await assertSucceeds(getDoc(doc(karanDb, 'scannerProjections/vol_karan/items/op_1')));
  await assertFails(getDoc(doc(raviDb, 'scannerProjections/vol_karan/items/op_1')));
  await assertSucceeds(getDocs(query(collection(karanDb, 'assignments'), where('operatorUid', '==', 'vol_karan'))));
  await assertFails(getDocs(collection(karanDb, 'assignments')));

  // D10: Faculty reviewer CANNOT read individual attendance rows or snapshots!
  await assertSucceeds(getDoc(doc(ashaDb, 'attendance/ses1_stu_asha')));
  await assertFails(getDoc(doc(raviDb, 'attendance/ses1_stu_asha')));
  await assertFails(getDoc(doc(arjunDb, 'attendance/ses1_stu_asha')));
  await assertFails(getDoc(doc(arjunDb, 'snapshots/snp_1')));
  await assertFails(getDoc(doc(karanDb, 'providerCredentials/cred_1')));

  // ZERO direct client writes allowed (including self-role escalation!)
  await assertFails(setDoc(doc(ashaDb, 'profiles/stu_asha'), { uid: 'stu_asha', isAdmin: true }));
  await assertFails(setDoc(doc(ashaDb, 'memberships/club1_stu_asha'), { uid: 'stu_asha', role: 'owner', status: 'active' }));
  await assertFails(setDoc(doc(karanDb, 'attendance/fake'), { subjectUid: 'stu_asha' }));
});

test('Firestore rules (v2 MGIT edition): all 15 new collections enforce least-privilege & zero client writes', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'clubsDirectory/mgit-001'), { key: 'mgit-001', name: 'NOVA', institutionKey: 'mgit' });
    await setDoc(doc(db, 'emailClaims/v1_abc'), { ownerUid: 'stu_asha', status: 'active' });
    await setDoc(doc(db, 'rollClaims/v1_def'), { ownerUid: 'stu_asha', status: 'active' });
    await setDoc(doc(db, 'identityOperations/op_1'), { uid: 'stu_asha', stage: 'completed' });
    await setDoc(doc(db, 'sessionRegistry/stu_asha/sessions/ses_1'), { status: 'active' });
    await setDoc(doc(db, 'clubFollows/stu_asha/items/mgit-001'), { directoryKey: 'mgit-001' });
    await setDoc(doc(db, 'clubApplications/cap_1'), { applicantUid: 'stu_asha', status: 'pending' });
    await setDoc(doc(db, 'clubSuggestions/csg_1'), { submittedByUid: 'stu_asha', status: 'pending_review' });
    await setDoc(doc(db, 'clubClaims/ccl_1'), { prospectiveOwnerUid: 'stu_asha', status: 'pending_review' });
    await setDoc(doc(db, 'academicClaims/acl_1'), { uid: 'stu_asha', status: 'pending_review' });
    await setDoc(doc(db, 'campusVerifiers/ver_mgit'), { status: 'active', institutionKeys: ['mgit'] });
    await setDoc(doc(db, 'waitlist/ses1_stu_asha'), { subjectUid: 'stu_asha', status: 'waiting' });
    await setDoc(doc(db, 'seatOffers/off_1'), { subjectUid: 'stu_asha', status: 'active' });
    await setDoc(doc(db, 'notifications/stu_asha/items/ntf_1'), { read: false, title: 'Alert' });
    await setDoc(doc(db, 'deletionSuppressions/stu_closed'), { status: 'deletion_pending' });
  });

  const anonDb = testEnv.unauthenticatedContext().firestore();
  const ashaDb = testEnv.authenticatedContext('stu_asha', { email_verified: true }).firestore();
  const raviDb = testEnv.authenticatedContext('stu_ravi', { email_verified: true }).firestore();

  // Directory readable by signed-in users only, zero client writes
  await assertFails(getDoc(doc(anonDb, 'clubsDirectory/mgit-001')));
  await assertSucceeds(getDoc(doc(ashaDb, 'clubsDirectory/mgit-001')));
  await assertFails(setDoc(doc(ashaDb, 'clubsDirectory/mgit-001'), { adminVerified: true }));

  // Server-only uniqueness / security collections denied to ALL clients
  for (const p of [
    'emailClaims/v1_abc',
    'rollClaims/v1_def',
    'identityOperations/op_1',
    'clubClaims/ccl_1',
    'campusVerifiers/ver_mgit',
    'deletionSuppressions/stu_closed',
  ]) {
    await assertFails(getDoc(doc(ashaDb, p)));
    await assertFails(getDoc(doc(raviDb, p)));
    await assertFails(setDoc(doc(ashaDb, p), { hacked: true }));
  }

  // Strictly owner-only subcollections
  await assertSucceeds(getDoc(doc(ashaDb, 'sessionRegistry/stu_asha/sessions/ses_1')));
  await assertFails(getDoc(doc(raviDb, 'sessionRegistry/stu_asha/sessions/ses_1')));
  await assertSucceeds(getDoc(doc(ashaDb, 'clubFollows/stu_asha/items/mgit-001')));
  await assertFails(getDoc(doc(raviDb, 'clubFollows/stu_asha/items/mgit-001')));
  await assertSucceeds(getDoc(doc(ashaDb, 'notifications/stu_asha/items/ntf_1')));
  await assertFails(getDoc(doc(raviDb, 'notifications/stu_asha/items/ntf_1')));

  // Strictly owner-field-only collections (zero cross-user reads or self-writes!)
  for (const p of ['clubApplications/cap_1', 'clubSuggestions/csg_1', 'academicClaims/acl_1', 'waitlist/ses1_stu_asha', 'seatOffers/off_1']) {
    await assertSucceeds(getDoc(doc(ashaDb, p)));
    await assertFails(getDoc(doc(raviDb, p)));
    await assertFails(setDoc(doc(ashaDb, p), { status: 'approved' }));
  }
});
