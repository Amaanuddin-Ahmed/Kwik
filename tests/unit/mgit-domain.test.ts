import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildManagedHeaders,
  canJoinDirectoryEntry,
  MGIT_DIRECTORY_SEED,
  MGIT_PROGRAMMES,
  projectRowValues,
  type AffiliationRecord,
  type ProfileRecord,
} from '@kwik/contracts';
import {
  buildAcademicSummary,
  canonicaliseRollForNamespace,
  findSimilarDirectoryEntries,
  normaliseEmailForIdentity,
  resolveApprovedProjection,
  searchDirectoryClubs,
  validateProfessionalLink,
} from '@kwik/domain';

test('MGIT catalogue holds 66 sourced entries, 11 B.Tech + 5 M.Tech programmes, and exact search disambiguation (K17, K18)', () => {
  assert.equal(MGIT_DIRECTORY_SEED.length, 66);
  assert.equal(MGIT_PROGRAMMES['B.Tech'].length, 11);
  assert.equal(MGIT_PROGRAMMES['M.Tech'].length, 5);

  // Every fixture has empty memberships array (zero live student data)
  for (const e of MGIT_DIRECTORY_SEED) {
    assert.deepEqual(e.memberships, []);
  }

  // Alias lookups (K17)
  assert.ok(searchDirectoryClubs(MGIT_DIRECTORY_SEED, { query: 'photography' }).some((c) => c.key === 'mgit-006'));
  assert.ok(searchDirectoryClubs(MGIT_DIRECTORY_SEED, { query: 'music' }).some((c) => c.key === 'mgit-002'));
  assert.ok(searchDirectoryClubs(MGIT_DIRECTORY_SEED, { query: 'NOVA' }).some((c) => c.key === 'mgit-001'));
  assert.ok(searchDirectoryClubs(MGIT_DIRECTORY_SEED, { query: 'ACM' }).some((c) => c.key === 'mgit-023'));
  assert.ok(searchDirectoryClubs(MGIT_DIRECTORY_SEED, { query: 'AI' }).some((c) => c.key === 'mgit-024'));
  assert.ok(searchDirectoryClubs(MGIT_DIRECTORY_SEED, { query: 'IETE' }).some((c) => c.key === 'mgit-039'));

  // Ambiguous searches (K18)
  const danceHits = searchDirectoryClubs(MGIT_DIRECTORY_SEED, { query: 'Dance' });
  assert.ok(danceHits.some((c) => c.key === 'mgit-003' && c.scope === 'Campus'));
  assert.ok(danceHits.some((c) => c.key === 'mgit-022' && c.scope === 'CSE'));
  assert.ok(danceHits.some((c) => c.key === 'mgit-029' && c.scope === 'ECE'));

  const microHits = searchDirectoryClubs(MGIT_DIRECTORY_SEED, { query: 'Microcosm' });
  const microClub = microHits.find((c) => c.key === 'mgit-030');
  const microFest = microHits.find((c) => c.key === 'mgit-062');
  assert.ok(microClub && microClub.type === 'club' && microClub.canJoin === true);
  assert.ok(microFest && microFest.type === 'event-series' && microFest.canJoin === false);

  const iicHits = searchDirectoryClubs(MGIT_DIRECTORY_SEED, { query: 'IIC' });
  assert.ok(iicHits.some((c) => c.key === 'mgit-012' && c.name === 'Idea Incubator Club'));
  assert.ok(iicHits.some((c) => c.key === 'mgit-044' && c.name.includes('Innovation Council')));

  // Non-joinable campus-unit / staff / event-series / committee (B1)
  assert.equal(canJoinDirectoryEntry({ type: 'campus-unit', status: 'active' }), false);
  assert.equal(canJoinDirectoryEntry({ type: 'staff', status: 'active' }), false);
  assert.equal(canJoinDirectoryEntry({ type: 'event-series', status: 'active' }), false);
  assert.equal(canJoinDirectoryEntry({ type: 'committee', status: 'active' }), false);

  // Suggest-a-club similar match detection (K26)
  const sim = findSimilarDirectoryEntries(MGIT_DIRECTORY_SEED, 'NOVA Literary Society');
  assert.ok(sim.some((s) => s.key === 'mgit-001'));
});

test('Safe professional link validator rejects lookalikes, user-info, ports, redirects, and repo paths (K21, K22)', () => {
  const ghUser = validateProfessionalLink('github', 'AshaRaoDemo');
  assert.equal(ghUser.ok, true);
  assert.equal(ghUser.normalizedUrl, 'https://github.com/AshaRaoDemo'); // preserves case!

  const ghTracked = validateProfessionalLink('github', 'https://github.com/AshaRaoDemo?utm_source=x#bio');
  assert.equal(ghTracked.ok, true);
  assert.equal(ghTracked.normalizedUrl, 'https://github.com/AshaRaoDemo');

  // Repo URL rejected for personal profile field
  assert.equal(validateProfessionalLink('github', 'https://github.com/AshaRaoDemo/kwik-app').ok, false);
  // Lookalikes & subdomains rejected
  assert.equal(validateProfessionalLink('github', 'https://github.com.evil.example/asha').ok, false);
  assert.equal(validateProfessionalLink('github', 'https://user:pass@github.com/asha').ok, false);
  assert.equal(validateProfessionalLink('github', 'https://github.com:8443/asha').ok, false);
  assert.equal(validateProfessionalLink('github', 'http://github.com/asha').ok, false);
  assert.equal(validateProfessionalLink('github', 'https://github.com/asha?redirect=https://evil.example').ok, false);

  // LinkedIn /in/ path enforced
  assert.equal(validateProfessionalLink('linkedin', 'https://www.linkedin.com/in/asha-rao-demo/?trk=abc').normalizedUrl, 'https://www.linkedin.com/in/asha-rao-demo');
  assert.equal(validateProfessionalLink('linkedin', 'https://www.linkedin.com/company/some-club').ok, false);
  assert.equal(validateProfessionalLink('portfolio', 'https://127.0.0.1/asha').ok, false);
  assert.equal(validateProfessionalLink('portfolio', 'https://asha.example.dev/projects?utm_campaign=hi').normalizedUrl, 'https://asha.example.dev/projects');
});

test('Email & roll canonicalization preserve leading zeros and reject invisible chars without mutating (K01, K03, K04)', () => {
  // Never strips Gmail dots or plus tags globally
  const e1 = normaliseEmailForIdentity('  Asha.Rao+events@MGIT.Example.Invalid  ');
  assert.equal(e1.ok, true);
  assert.equal(e1.canonical, 'asha.rao+events@mgit.example.invalid');
  assert.equal(e1.display, 'Asha.Rao+events@MGIT.Example.Invalid');

  // Valid leading zeros & slashes preserved
  const r1 = canonicaliseRollForNamespace({ institutionKey: 'mgit', rollNumber: '0042/CS' });
  assert.equal(r1.ok, true);
  assert.equal(r1.rawText, '0042/CS');
  assert.equal(r1.namespaceKey, 'mgit:mgit-inst-wide-v1:0042/CS');

  // Same roll at another institution has a DIFFERENT namespace (K03)
  const rOther = canonicaliseRollForNamespace({ institutionKey: 'lakeside', rollNumber: '0042/CS' });
  assert.notEqual(r1.namespaceKey, rOther.namespaceKey);

  // Zero-width space rejected explicitly instead of silently repaired (K04)
  const rInvisible = canonicaliseRollForNamespace({ institutionKey: 'mgit', rollNumber: '0042\u200B/CS' });
  assert.equal(rInvisible.ok, false);
  assert.match(rInvisible.error ?? '', /invisible/i);
});

test('Extended projection & Sheets row writer share only approved fields and blank declined links (B4, K21)', () => {
  const profile: ProfileRecord = {
    uid: 'stu_mgit_asha',
    displayName: 'Asha Rao',
    contactEmail: 'asha.cert@example.invalid',
    contactEmailVerified: true,
    phone: '+919876501111',
    phoneCountry: '+91',
    phoneVerified: false,
    bio: 'Demo bio',
    defaults: { preset: 'name_only', selectedFields: ['name'], askBeforeSharing: true },
    defaultAffiliationId: 'aff_mgit',
    profileRevision: 1,
    updatedAtMs: 0,
    professional: {
      github: 'https://github.com/asha-rao-demo',
      linkedin: 'https://www.linkedin.com/in/asha-rao-demo',
      portfolio: 'https://asha.example.dev',
      selfReported: true,
    },
  };
  const aff: AffiliationRecord = {
    id: 'aff_mgit',
    institutionKey: 'mgit',
    institutionName: 'Mahatma Gandhi Institute of Technology',
    campus: 'Gandipet, Hyderabad',
    rollNumber: '0042',
    branch: 'CSE',
    degree: 'B.Tech',
    department: 'CSE',
    programme: 'Computer Science and Engineering',
    year: 'Second year',
    semester: 'Sem 3',
    section: 'B',
    isVisitor: false,
    verified: true,
    evidenceRef: 'acl_1',
    updatedAtMs: 0,
  };

  assert.equal(buildAcademicSummary(aff).fullSummary, 'MGIT · B.Tech · CSE · Year 2 · Sem 3 · Section B');
  assert.equal(buildAcademicSummary(aff).classLabel, 'CSE 2B');

  // Showcase event: approves ONLY name + GitHub, declines LinkedIn & Portfolio (K21)
  const extra = ['professional.github', 'professional.linkedin', 'professional.portfolio'] as const;
  const proj = resolveApprovedProjection({
    policyRequired: ['name'],
    policyOptional: [...extra],
    selectedFieldIds: ['name', 'professional.github'],
    profile,
    affiliation: aff,
  });
  assert.equal(proj.ok, true);
  assert.equal(proj.values['professional.github'], 'https://github.com/asha-rao-demo');
  assert.equal(proj.values['professional.linkedin'], undefined);
  assert.equal(proj.values['professional.portfolio'], undefined);

  const headers = buildManagedHeaders(extra);
  assert.equal(headers.slice(0, 7).join('|'), 'Timestamp|Name|Email|Phone|Roll No|Branch|Bio');
  const row = projectRowValues({
    timestampIsoWithOffset: '2026-12-26T10:00:00+05:30',
    approvedFields: proj.approvedFields,
    approvedValues: proj.values,
    sessionName: 'Demo floor',
    attendanceStatus: 'confirmed',
    localRowRef: 'kw-test01',
    revision: 1,
    extraSchemaFields: extra,
  });
  assert.equal(row[headers.indexOf('GitHub')], 'https://github.com/asha-rao-demo');
  assert.equal(row[headers.indexOf('LinkedIn')], '');
  assert.equal(row[headers.indexOf('Portfolio')], '');
  assert.equal(row[headers.indexOf('Phone')], '');
  assert.equal(row[headers.indexOf('Roll No')], '');
});
