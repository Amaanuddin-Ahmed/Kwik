import React, { useEffect, useState } from 'react';
import {
  buildPlainDisclosureNotice,
  FIELD_CATALOGUE,
  SHARING_PRESET_FIELDS,
  SHARING_PRESET_LABELS,
  SHARING_PRESETS,
  YEAR_OPTIONS,
  type AffiliationRecord,
  type AttendanceRecord,
  type CaseRecord,
  type DisclosableFieldId,
  type GrantRecord,
  type InboxItemProjection,
  type ProfileRecord,
  type PublicEventPreview,
  type SharingPreset,
} from '@kwik/contracts';
import {
  countGraphemes,
  formatEventTime,
  MAX_BIO_GRAPHEMES,
  validateBio,
  validateContactEmail,
  validateDisplayName,
  validatePhone,
  validateRollNumber,
} from '@kwik/domain';
import {
  apiCommand,
  apiGet,
  auth,
  CLIENT_ENV,
  createUserWithEmailAndPassword,
  newOperationId,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  type User,
} from '../lib/client.js';
import { Icon } from '../components/Icons.js';
import { QrCodeSvg } from '../components/QrCode.js';
import {
  AccessibleSheet,
  EmptyState,
  ErrorSummary,
  StatusBanner,
  VerificationPill,
} from '../components/UiPrimitives.js';

const DEMO_ACCOUNTS = [
  { label: 'Asha Rao (student)', email: 'asha.login@example.invalid' },
  { label: 'రవి తేజ (student, roll 0042)', email: 'ravi.login@example.invalid' },
  { label: 'N. Rao (student, correction demo)', email: 'nila.login@example.invalid' },
  { label: 'Priya Nair (club lead)', email: 'priya.lead@example.invalid' },
  { label: 'Karan Verma (West door volunteer)', email: 'karan.vol@example.invalid' },
  { label: 'Meera Iyer (East door volunteer)', email: 'meera.vol@example.invalid' },
  { label: 'Dr. Arjun Menon (reviewer, counts only)', email: 'arjun.reviewer@example.invalid' },
];

export function WelcomeAuthView({
  eventPreview,
  onSignedIn,
  onOpenEventLookup,
}: {
  eventPreview: PublicEventPreview | null;
  onSignedIn: () => void;
  onOpenEventLookup: (code: string) => void;
}) {
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'waiting' | 'blocked'; text: string } | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [showSharingInfo, setShowSharingInfo] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      if (mode === 'reset') {
        await sendPasswordResetEmail(auth, email.trim());
        setMsg({ tone: 'success', text: 'If an account matches that address, a reset link is queued in the Auth emulator.' });
      } else if (mode === 'signup') {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await sendEmailVerification(cred.user).catch(() => {});
        setMsg({ tone: 'success', text: 'Account created. Complete your pass profile next.' });
        onSignedIn();
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
        onSignedIn();
      }
    } catch {
      // Helpful error without leaking account existence to strangers (S02)
      setMsg({
        tone: 'blocked',
        text: mode === 'signup'
          ? 'Could not create the account. Check email format and use at least 6 characters for the password.'
          : 'Sign-in did not succeed. Check your email and password, or request a reset link.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="narrow-col stack-24">
      <div>
        <h1>One pass. Quick entry. Your choice.</h1>
        <p className="support-text">
          Enter your campus details once. Approve exactly what each club receives at the door.
        </p>
      </div>

      {eventPreview && (
        <div className="surface-block stack-8" aria-label="Event preview">
          <div className="row-between">
            <strong>{eventPreview.title}</strong>
            <VerificationPill status={eventPreview.verificationStatus} />
          </div>
          <div className="support-text">
            {eventPreview.clubName} · {eventPreview.institutionName} ({eventPreview.campus})
          </div>
          <div className="support-text tabular">
            {formatEventTime(eventPreview.startAtMs, eventPreview.timezone)} · {eventPreview.venue}
          </div>
          {eventPreview.lifecycle === 'cancelled' ? (
            <StatusBanner
              tone="blocked"
              icon="stop"
              heading="This event is cancelled"
              body={eventPreview.cancellationNote ?? `Contact ${eventPreview.clubContact} for updates.`}
            />
          ) : (
            <p className="muted-text" style={{ marginBottom: 0 }}>
              {buildPlainDisclosureNotice({
                clubName: eventPreview.clubName,
                eventTitle: eventPreview.title,
                requiredFields: eventPreview.requiredFields,
                optionalFields: eventPreview.optionalFields,
                destinationType: eventPreview.destinationType,
              })}
              {eventPreview.destinationType === 'google_sheets' && CLIENT_ENV.sheetAdapter === 'local_test_sink' && (
                <> (In this local dev build, exports go to the isolated Local Test Sink instead of Google.)</>
              )}
            </p>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit} className="surface-block stack-12" noValidate>
        <div className="row-wrap" role="tablist" aria-label="Account mode">
          <button type="button" role="tab" aria-selected={mode === 'signin'} className={`btn btn-sm ${mode === 'signin' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setMode('signin')}>Sign in</button>
          <button type="button" role="tab" aria-selected={mode === 'signup'} className={`btn btn-sm ${mode === 'signup' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setMode('signup')}>Continue with email</button>
          <button type="button" role="tab" aria-selected={mode === 'reset'} className={`btn btn-sm ${mode === 'reset' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setMode('reset')}>Reset password</button>
        </div>

        {msg && <StatusBanner tone={msg.tone} icon={msg.tone === 'success' ? 'tick' : 'stop'} heading={msg.text} />}

        <div className="field-group" style={{ marginBottom: 0 }}>
          <label className="field-label" htmlFor="auth-email">Login email</label>
          <input
            id="auth-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            spellCheck={false}
            className="field-input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@college.edu…"
            required
          />
          <span className="muted-text">Kept private from clubs unless you explicitly share a contact email.</span>
        </div>

        {mode !== 'reset' && (
          <div className="field-group" style={{ marginBottom: 0 }}>
            <label className="field-label" htmlFor="auth-password">Password</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                id="auth-password"
                name="password"
                type={showPw ? 'text' : 'password'}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                className="field-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button type="button" className="btn btn-secondary" onClick={() => setShowPw((s) => !s)} aria-label={showPw ? 'Hide password' : 'Show password'}>
                {showPw ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>
        )}

        <button type="submit" className="btn btn-primary btn-full" disabled={busy}>
          {busy ? 'Working…' : mode === 'signup' ? 'Create account' : mode === 'reset' ? 'Send reset link' : 'Sign in'}
        </button>

        <button type="button" className="btn btn-quiet btn-sm" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} onClick={() => setShowSharingInfo((v) => !v)}>
          How data sharing works
        </button>
        {showSharingInfo && (
          <div className="support-text" style={{ borderTop: '1px solid var(--kwik-border)', paddingTop: 10 }}>
            Your kwik pass code contains only a short random reference — never your name, email, phone, or roll number.
            Each club receives only the approved fields for that event, frozen at check-in time.
          </div>
        )}
      </form>

      <div className="surface-block stack-12">
        <h2>Open an event link</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (codeInput.trim()) onOpenEventLookup(codeInput.trim());
          }}
          className="row-wrap"
        >
          <label htmlFor="event-code-input" className="field-label" style={{ width: '100%' }}>Event code (try GITCLOUD or SECLAB30)</label>
          <input
            id="event-code-input"
            className="field-input"
            style={{ flex: 1, minWidth: 160 }}
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
            placeholder="GITCLOUD…"
            spellCheck={false}
          />
          <button type="submit" className="btn btn-secondary">Preview event</button>
        </form>
      </div>

      <div className="surface-block stack-8">
        <h3>Local emulator demo accounts</h3>
        <p className="muted-text" style={{ marginBottom: 4 }}>
          Fictional seeded accounts for local development only (password pre-filled when selected).
        </p>
        <div className="row-wrap">
          {DEMO_ACCOUNTS.map((acct) => (
            <button
              key={acct.email}
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setMode('signin');
                setEmail(acct.email);
                setPassword('kwik-demo-pass-2026');
              }}
            >
              {acct.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ProfileEditorView({
  profile,
  onSaved,
}: {
  profile: ProfileRecord | null;
  onSaved: (next: ProfileRecord) => void;
}) {
  const [displayName, setDisplayName] = useState(profile?.displayName ?? auth.currentUser?.displayName ?? '');
  const [contactEmail, setContactEmail] = useState(profile?.contactEmail ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [phoneCountry, setPhoneCountry] = useState(profile?.phoneCountry ?? '+91');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [errors, setErrors] = useState<{ field: string; message: string }[]>([]);
  const [status, setStatus] = useState<{ tone: 'success' | 'blocked'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Affiliation form
  const [isVisitor, setIsVisitor] = useState(false);
  const [instKey, setInstKey] = useState('lakeside');
  const [instName, setInstName] = useState('Lakeside Institute');
  const [rollNumber, setRollNumber] = useState('');
  const [branch, setBranch] = useState('');
  const [year, setYear] = useState<string>('Third year');
  const [affMsg, setAffMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.displayName);
    setContactEmail(profile.contactEmail);
    setPhone(profile.phone);
    setPhoneCountry(profile.phoneCountry || '+91');
    setBio(profile.bio);
  }, [profile]);

  const bioCount = countGraphemes(bio);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    const errs: { field: string; message: string }[] = [];
    const n = validateDisplayName(displayName);
    if (n) errs.push(n);
    const em = validateContactEmail(contactEmail);
    if (em) errs.push(em);
    const ph = validatePhone(phone);
    if (ph) errs.push(ph);
    const b = validateBio(bio);
    if (b) errs.push(b);
    setErrors(errs);
    if (errs.length > 0) return;

    setSaving(true);
    setStatus(null);
    const res = await apiCommand<{ profile: ProfileRecord }>('saveProfile', {
      displayName,
      profileRevision: profile?.profileRevision ?? 0,
      contactEmail,
      phone,
      phoneCountry,
      bio,
      defaults: profile?.defaults ?? { preset: 'name_and_email', selectedFields: ['name', 'email'], askBeforeSharing: true },
      defaultAffiliationId: profile?.defaultAffiliationId ?? null,
    });
    setSaving(false);
    if (res.ok && res.data?.profile) {
      setStatus({ tone: 'success', text: res.message });
      onSaved({ ...res.data.profile, affiliations: profile?.affiliations ?? [] });
    } else {
      setStatus({ tone: 'blocked', text: res.message });
    }
  }

  async function addAffiliation(e: React.FormEvent) {
    e.preventDefault();
    setAffMsg(null);
    const rErr = validateRollNumber(rollNumber);
    if (rErr) {
      setAffMsg(rErr.message);
      return;
    }
    const res = await apiCommand<{ affiliation: AffiliationRecord }>('manageAffiliation', {
      mode: 'upsert',
      isVisitor,
      institutionKey: instKey,
      institutionName: instName,
      rollNumber,
      branch,
      year,
      makeDefault: !(profile?.affiliations?.length),
    });
    if (res.ok) {
      setAffMsg(res.message);
      const refreshed = await apiGet<{ profile: ProfileRecord }>('/v1/profile');
      if (refreshed.ok && refreshed.data?.profile) onSaved(refreshed.data.profile);
      setRollNumber('');
      setBranch('');
    } else {
      setAffMsg(res.message);
    }
  }

  return (
    <div className="narrow-col stack-24">
      <div>
        <h1>Create or edit my pass</h1>
        <p className="support-text">
          Editing your profile updates future events only. Earlier event receipts and spreadsheet rows remain frozen unless you request a correction.
        </p>
      </div>

      <ErrorSummary errors={errors} />
      {status && <StatusBanner tone={status.tone} icon={status.tone === 'success' ? 'tick' : 'stop'} heading={status.text} />}

      <form onSubmit={saveProfile} className="surface-block stack-12" noValidate>
        <h2>Core details</h2>
        <div className="field-group">
          <label className="field-label" htmlFor="field-displayName">Name for attendance</label>
          <input
            id="field-displayName"
            className="field-input"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Single name, full name, or regional script…"
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="field-contactEmail">Contact / certificate email (optional)</label>
          <input
            id="field-contactEmail"
            type="email"
            inputMode="email"
            spellCheck={false}
            className="field-input"
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
            placeholder="personal@example.com…"
          />
          <span className="muted-text">Separate from your login email. Blank means nothing is sent even for certificate workshops.</span>
        </div>

        <div className="grid-2">
          <div className="field-group">
            <label className="field-label" htmlFor="field-phoneCountry">Country code</label>
            <select id="field-phoneCountry" className="field-select" value={phoneCountry} onChange={(e) => setPhoneCountry(e.target.value)}>
              <option value="+91">India (+91)</option>
              <option value="+1">US / Canada (+1)</option>
              <option value="+44">UK (+44)</option>
              <option value="+65">Singapore (+65)</option>
            </select>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="field-phone">Phone (optional, off by default)</label>
            <input
              id="field-phone"
              type="tel"
              inputMode="tel"
              className="field-input"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+919876500000…"
            />
          </div>
        </div>

        <div className="field-group">
          <div className="row-between">
            <label className="field-label" htmlFor="field-bio">Short bio (optional)</label>
            <span className={`tabular ${bioCount > MAX_BIO_GRAPHEMES ? 'field-error' : 'muted-text'}`}>
              {bioCount}/{MAX_BIO_GRAPHEMES}
            </span>
          </div>
          <textarea
            id="field-bio"
            className="field-textarea"
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="One line about what you study or build…"
          />
        </div>

        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save my pass'}
        </button>
      </form>

      <div className="surface-block stack-12">
        <h2>Colleges and affiliations</h2>
        {(profile?.affiliations ?? []).length === 0 ? (
          <p className="support-text">No affiliation saved yet. Add a college or choose visitor mode.</p>
        ) : (
          <div className="list-plain">
            {(profile?.affiliations ?? []).map((a) => (
              <div key={a.id} className="list-row">
                <div>
                  <strong>{a.isVisitor ? 'External visitor' : a.institutionName}</strong>
                  {profile?.defaultAffiliationId === a.id && <span className="pill pill-green" style={{ marginLeft: 8 }}>Default</span>}
                  <div className="support-text">
                    {a.rollNumber ? `Roll ${a.rollNumber}` : 'No roll number'}
                    {a.branch ? ` · ${a.branch}` : ''}
                    {a.year ? ` · ${a.year}` : ''}
                  </div>
                </div>
                <div className="row-wrap">
                  {profile?.defaultAffiliationId !== a.id && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={async () => {
                        const res = await apiCommand<{ profile: ProfileRecord }>('saveProfile', {
                          displayName: profile?.displayName ?? displayName,
                          contactEmail: profile?.contactEmail ?? contactEmail,
                          phone: profile?.phone ?? phone,
                          phoneCountry: profile?.phoneCountry ?? phoneCountry,
                          bio: profile?.bio ?? bio,
                          defaults: profile?.defaults,
                          defaultAffiliationId: a.id,
                        });
                        if (res.ok && res.data?.profile) onSaved({ ...res.data.profile, affiliations: profile?.affiliations });
                      }}
                    >
                      Set default
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-quiet btn-sm"
                    onClick={async () => {
                      await apiCommand('manageAffiliation', { mode: 'delete', id: a.id });
                      const refreshed = await apiGet<{ profile: ProfileRecord }>('/v1/profile');
                      if (refreshed.ok && refreshed.data?.profile) onSaved(refreshed.data.profile);
                    }}
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={addAffiliation} className="stack-12" style={{ borderTop: '1px solid var(--kwik-border)', paddingTop: 14 }}>
          <div className="row-wrap">
            <button type="button" className={`btn btn-sm ${!isVisitor ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setIsVisitor(false)}>Add college</button>
            <button type="button" className={`btn btn-sm ${isVisitor ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setIsVisitor(true)}>I’m a visitor</button>
          </div>
          {!isVisitor && (
            <div className="grid-2">
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label" htmlFor="aff-college">Institution</label>
                <select
                  id="aff-college"
                  className="field-select"
                  value={instKey}
                  onChange={(e) => {
                    const v = e.target.value;
                    setInstKey(v);
                    setInstName(v === 'meridian' ? 'Meridian College' : v === 'lakeside' ? 'Lakeside Institute' : '');
                  }}
                >
                  <option value="lakeside">Lakeside Institute</option>
                  <option value="meridian">Meridian College</option>
                  <option value="other_pending">Other college (pending, unverified)</option>
                </select>
              </div>
              {instKey === 'other_pending' && (
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label" htmlFor="aff-custom-name">College name</label>
                  <input id="aff-custom-name" className="field-input" value={instName} onChange={(e) => setInstName(e.target.value)} placeholder="Type institution name…" />
                </div>
              )}
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label" htmlFor="aff-roll">Roll number (stored as text)</label>
                <input id="aff-roll" className="field-input" value={rollNumber} onChange={(e) => setRollNumber(e.target.value)} placeholder="0017/CS…" spellCheck={false} />
              </div>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label" htmlFor="aff-branch">Branch or department</label>
                <input id="aff-branch" className="field-input" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="Computer Science…" />
              </div>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label" htmlFor="aff-year">Year</label>
                <select id="aff-year" className="field-select" value={year} onChange={(e) => setYear(e.target.value)}>
                  {YEAR_OPTIONS.map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
              </div>
            </div>
          )}
          {affMsg && <div className="support-text" role="status">{affMsg}</div>}
          <button type="submit" className="btn btn-secondary">Save affiliation</button>
        </form>
      </div>
    </div>
  );
}

export function PassView({
  invitation,
  profile,
  publicEvents,
  grants,
  onProfileUpdated,
  onRefreshData,
}: {
  profile: ProfileRecord | null;
  publicEvents: PublicEventPreview[];
  grants: GrantRecord[];
  invitation?: PublicEventPreview | null;
  onProfileUpdated: (next: ProfileRecord) => void;
  onRefreshData: () => Promise<void>;
}) {
  const [qrPayload, setQrPayload] = useState<string | null>(null);
  const [mode, setMode] = useState<'general' | 'prepared' | 'offline'>('general');
  const [expiresAtMs, setExpiresAtMs] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState('Open pass to generate a short-lived opaque code.');
  const [copiedNote, setCopiedNote] = useState<string | null>(null);
  const [offlineLocalCancelled, setOfflineLocalCancelled] = useState<Record<string, boolean>>({});
  const [activeGrantId, setActiveGrantId] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<PublicEventPreview | null>(null);
  const [chosenSession, setChosenSession] = useState('');
  const issuing = React.useRef(false);
  const preparation = React.useRef<HTMLDivElement>(null);
  function selectEvent(ev: PublicEventPreview) {
    setSelectedEvent(ev);
    setChosenSession(ev.sessionsPreview.find(x => x.status !== 'cancelled')?.sessionId ?? '');
    setPrepFields([...ev.requiredFields,...ev.optionalFields.filter(f=>selectedDefaults.includes(f))]);
    setPrepOffline(false);
    setPrepMsg(null);
    requestAnimationFrame(()=>preparation.current?.scrollIntoView({block:'start'}));
  }
  useEffect(()=>{
    if (invitation && invitation.lifecycle !== 'cancelled') selectEvent(invitation);
  }, [invitation?.eventId]);
  const [prepFields, setPrepFields] = useState<DisclosableFieldId[]>(['name', 'email']);
  const [prepDecisionMode, setPrepDecisionMode] = useState<'advance' | 'manual'>('advance');
  const [prepOffline, setPrepOffline] = useState(false);
  const [prepAffId, setPrepAffId] = useState<string>(profile?.defaultAffiliationId ?? '');
  const [prepMsg, setPrepMsg] = useState<{ tone: 'success' | 'waiting' | 'blocked'; text: string } | null>(null);
  const [preset, setPreset] = useState<SharingPreset>(profile?.defaults.preset ?? 'name_and_email');
  const [selectedDefaults, setSelectedDefaults] = useState<DisclosableFieldId[]>(profile?.defaults.selectedFields ?? ['name', 'email']);

  useEffect(() => {
    if (profile) {
      setPreset(profile.defaults.preset);
      setSelectedDefaults(profile.defaults.selectedFields);
      setPrepAffId(profile.defaultAffiliationId ?? profile.affiliations?.[0]?.id ?? '');
    }
  }, [profile]);

  // Countdown tick — does NOT spam screen reader live region (E01)!
  useEffect(() => {
    if (!expiresAtMs) {
      setSecondsLeft(null);
      return;
    }
    const tick = () => setSecondsLeft(Math.max(0, Math.ceil((expiresAtMs - Date.now()) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [expiresAtMs]);

  async function issueGeneral() {
    if (issuing.current) return;
    issuing.current = true;
    try { await issueGeneralRequest(); }
    catch { setStatusMsg('Reconnect to refresh your pass.'); }
    finally { issuing.current = false; }
  }
  async function issueGeneralRequest() {
    const res = await apiCommand<{ qrPayload: string; expiresAtMs: number }>('issuePresentation', { mode: 'general' });
    if (res.ok && res.data) {
      setQrPayload(res.data.qrPayload);
      setMode('general');
      setExpiresAtMs(res.data.expiresAtMs);
      setActiveGrantId(null);
      setStatusMsg('Review each request · expires automatically');
    } else {
      setStatusMsg(res.message);
    }
  }

  async function issuePrepared(grantId: string) {
    const res = await apiCommand<{ qrPayload: string; expiresAtMs: number }>('issuePresentation', { mode: 'prepared', grantId });
    if (res.ok && res.data) {
      setQrPayload(res.data.qrPayload);
      setMode('prepared');
      setActiveGrantId(grantId);
      setExpiresAtMs(res.data.expiresAtMs);
      setStatusMsg('Prepared pass active for this session only');
    } else {
      setStatusMsg(res.message);
    }
  }

  useEffect(() => {
    if (profile && !qrPayload) {
      void issueGeneral();
    }
  }, [profile]);

  useEffect(() => {
    if (!qrPayload || !expiresAtMs || mode === 'offline') return;
    const rotate = () => {
      if (document.hidden) return;
      if (Date.now() < expiresAtMs - 15000) return;
      if (mode === 'prepared' && activeGrantId) void issuePrepared(activeGrantId).catch(()=>setStatusMsg('Reconnect to refresh this pass.'));
      else void issueGeneral();
    };
    const timer = window.setTimeout(rotate, Math.max(1000, expiresAtMs - Date.now() - 15000));
    document.addEventListener('visibilitychange',rotate);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', rotate); };
  }, [expiresAtMs,mode,qrPayload,activeGrantId]);

  async function applyPreset(nextPreset: SharingPreset) {
    setPreset(nextPreset);
    const fields = nextPreset === 'custom' ? selectedDefaults : [...SHARING_PRESET_FIELDS[nextPreset]];
    setSelectedDefaults(fields);
    if (!profile) return;
    const res = await apiCommand<{ profile: ProfileRecord }>('saveProfile', {
      displayName: profile.displayName,
      profileRevision: profile.profileRevision,
      contactEmail: profile.contactEmail,
      phone: profile.phone,
      phoneCountry: profile.phoneCountry,
      bio: profile.bio,
      defaultAffiliationId: profile.defaultAffiliationId,
      defaults: { preset: nextPreset, selectedFields: fields, askBeforeSharing: profile.defaults.askBeforeSharing },
    });
    if (res.ok && res.data?.profile) {
      onProfileUpdated({ ...res.data.profile, affiliations: profile.affiliations });
      await onRefreshData();
    }
  }

  async function submitPrepare() {
    if (!selectedEvent) return;
    const ses = selectedEvent.sessionsPreview.find(s=>s.sessionId===chosenSession && s.status !== 'cancelled');
    if (!ses) { setPrepMsg({tone:'blocked',text:'Choose an available session.'}); return; }
    setPrepMsg(null);
    const res = await apiCommand<{ grantId: string; offlineQrPayload?: string | null; offlineDisplayCloseAtMs?:number|null }>('prepareSession', {
      eventId: selectedEvent.eventId,
      sessionId: ses.sessionId,
      decisionMode: prepDecisionMode,
      prepareOffline: prepOffline,
      affiliationId: prepAffId || null,
      selectedFields: prepFields,
    });
    if (res.ok && res.data) {
      setPrepMsg({ tone: 'success', text: res.message });
      if (res.data.offlineQrPayload) {
        setQrPayload(res.data.offlineQrPayload);
        setMode('offline');
        setActiveGrantId(res.data.grantId);
        setExpiresAtMs(res.data.offlineDisplayCloseAtMs ?? ses.endAtMs);
        setStatusMsg('Prepared for offline capture · verify after reconnection');
      } else {
        await issuePrepared(res.data.grantId);
      }
      await onRefreshData();
    } else {
      setPrepMsg({ tone: 'blocked', text: res.message });
    }
  }

  useEffect(()=>{
    const showPending=()=>setOfflineLocalCancelled({});
    window.addEventListener('online',showPending);
    return ()=>window.removeEventListener('online',showPending);
  },[]);
  const activeGrants = grants.filter((g) => g.status === 'active' && !offlineLocalCancelled[g.grantId]);
  const isExpired = expiresAtMs != null && secondsLeft === 0;

  return (
    <div className="narrow-col stack-24">
      <div className="pass-card">
        <div className="pass-header">
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: '1.35rem', marginBottom: 2 }}>
              {mode === 'prepared' ? 'Prepared session pass' : mode === 'offline' ? 'Offline pass' : 'General pass'}
            </h1>
            <div className="support-text">
              {profile?.displayName || 'Pass holder'} · {statusMsg}
            </div>
          </div>
          <span className={`pill ${isExpired ? 'pill-red' : mode === 'offline' ? 'pill-amber' : 'pill-green'}`}>
            <Icon name={isExpired ? 'stop' : mode === 'offline' ? 'clock' : 'shield'} size={14} />
            {isExpired ? 'Expired' : mode === 'offline' ? 'Offline' : 'Live'}
          </span>
        </div>

        <div className="pass-divider" aria-hidden="true" />

        <div className="qr-paper">
          {qrPayload && !isExpired ? (
            <QrCodeSvg value={qrPayload} size={248} label="Your opaque kwik attendance QR code. Contains no personal details." />
          ) : (
            <div className="stack-12" style={{ textAlign: 'center', padding: 24, maxWidth: 280 }}>
              <Icon name="stop" size={28} />
              <strong>{isExpired ? 'Pass expired' : 'Pass unavailable'}</strong>
              <p className="support-text" style={{ marginBottom: 0 }}>
                Expired codes never stay active. Refresh online or visit the help desk.
              </p>
              <button type="button" className="btn btn-primary" onClick={() => void issueGeneral()}>
                Refresh pass
              </button>
            </div>
          )}
        </div>

        <div className="pass-footer">
          <div className="row-between">
            <span className="muted-text tabular">
              {secondsLeft != null && !isExpired ? `Expires in ${secondsLeft}s` : 'No active pass'}
            </span>
            <span className="muted-text">Contains random token only</span>
          </div>
          <div className="row-wrap">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void issueGeneral()}>
              <Icon name="refresh" size={16} /> Refresh pass
            </button>
            {CLIENT_ENV.projectId?.startsWith('demo-') && qrPayload && !isExpired && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(qrPayload).catch(() => {});
                  setCopiedNote('Opaque QR token copied for local scanner demo.');
                  window.setTimeout(() => setCopiedNote(null), 2500);
                }}
              >
                <Icon name="copy" size={16} /> Copy token
              </button>
            )}
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={async () => {
                const res = await apiCommand('invalidatePresentations', {});
                setQrPayload(null);
                setStatusMsg(res.message);
              }}
            >
              Invalidate active codes
            </button>
          </div>
          {copiedNote && <div className="muted-text" role="status" aria-live="polite">{copiedNote}</div>}
        </div>
      </div>

      {/* Sharing controls — flat list below pass (S05) */}
      <div className="surface-block stack-12">
        <h2>Suggested sharing defaults</h2>
        <p className="support-text" style={{ marginBottom: 0 }}>
          Review every request. Reducing what you share cancels affected advance approvals.
        </p>
        <div className="row-wrap">
          {SHARING_PRESETS.filter((p) => p !== 'custom').map((p) => (
            <button
              key={p}
              type="button"
              className={`btn btn-sm ${preset === p ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => void applyPreset(p)}
            >
              {SHARING_PRESET_LABELS[p]}
            </button>
          ))}
        </div>
        <div className="muted-text">
          Current suggestion: {selectedDefaults.map((f) => FIELD_CATALOGUE[f].shortLabel).join(', ') || 'None'}
        </div>
      </div>

      {/* Active preparations */}
      {activeGrants.length > 0 && (
        <div className="surface-block stack-12">
          <h2>Ready in advance</h2>
          <div className="list-plain">
            {activeGrants.map((g) => (
              <div key={g.grantId} className="list-row">
                <div>
                  <strong>{g.grantType === 'advance' ? 'Advance approval' : 'Prepared manual'}</strong>
                  <div className="support-text">
                    Fields: {g.approvedFields.map((f) => FIELD_CATALOGUE[f].shortLabel).join(', ') || 'None'} · policy v{g.policyVersion}
                  </div>
                </div>
                <div className="row-wrap">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void issuePrepared(g.grantId)}>
                    {activeGrantId === g.grantId ? 'Showing' : 'Use pass'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={async () => {
                      if (!navigator.onLine) {
                        // Hiding a code does not withdraw a grant on the server.
                        setOfflineLocalCancelled((m) => ({ ...m, [g.grantId]: true }));
                        setQrPayload(null);
                        setStatusMsg('Hidden on this device only. Reconnect to cancel approval on the server.');
                        return;
                      }
                      const res = await apiCommand('revokePreparation', { grantId: g.grantId });
                      setStatusMsg(res.message);
                      if (activeGrantId === g.grantId) setQrPayload(null);
                      await onRefreshData();
                    }}
                  >
                    Cancel advance approval
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* S06 Prepare for an event */}
      <div className="surface-block stack-12">
        <h2>Prepare for an event</h2>
        <div className="list-plain">
          {publicEvents.map((ev) => (
            <div key={ev.eventId} className="list-row">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="row-wrap">
                  <strong>{ev.title}</strong>
                  <VerificationPill status={ev.verificationStatus} />
                </div>
                <div className="support-text">
                  {ev.clubName} · {ev.venue} · {ev.offlineAllowed ? 'Offline permit allowed' : 'Online only'}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={ev.lifecycle === 'cancelled'}
                onClick={() => selectEvent(ev)}
              >
                Prepare
              </button>
            </div>
          ))}
        </div>

        {selectedEvent && (
          <div style={{ borderTop: '1px solid var(--kwik-border)', paddingTop: 16 }} className="stack-12">
            <div ref={preparation} style={{scrollMarginTop:100}}>
              <h3>{selectedEvent.title}</h3>
              <label className="field-label" htmlFor="pass-session">Session</label>
              <select id="pass-session" className="field-select" value={chosenSession} onChange={e=>{setChosenSession(e.target.value);setPrepOffline(false);}}>
                {selectedEvent.sessionsPreview.map(s=><option key={s.sessionId} value={s.sessionId} disabled={s.status==='cancelled'}>{s.name} · {s.status}</option>)}
              </select>
              <p className="support-text">{selectedEvent.recipientClubName} · retained for {selectedEvent.retentionDays} days. Cancel unused approvals from this pass.</p>
            </div>
            <p className="support-text" style={{ marginBottom: 0 }}>
              {buildPlainDisclosureNotice({
                clubName: selectedEvent.clubName,
                eventTitle: selectedEvent.title,
                requiredFields: selectedEvent.requiredFields,
                optionalFields: selectedEvent.optionalFields,
                destinationType: selectedEvent.destinationType,
              })}
            </p>
            {(profile?.affiliations ?? []).length > 0 && (
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label" htmlFor="prep-aff">Affiliation to use</label>
                <select id="prep-aff" className="field-select" value={prepAffId} onChange={(e) => setPrepAffId(e.target.value)}>
                  {(profile?.affiliations ?? []).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.isVisitor ? 'External visitor' : `${a.institutionName} — ${a.rollNumber || 'no roll'}`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              {[...selectedEvent.requiredFields, ...selectedEvent.optionalFields].map((fid) => {
                const isReq = selectedEvent.requiredFields.includes(fid);
                return (
                  <label key={fid} className="check-row">
                    <input
                      type="checkbox"
                      checked={prepFields.includes(fid)}
                      onChange={(e) => {
                        setPrepFields((prev) => (e.target.checked ? Array.from(new Set([...prev, fid])) : prev.filter((x) => x !== fid)));
                      }}
                    />
                    <span>
                      <strong>{FIELD_CATALOGUE[fid].label}</strong>{' '}
                      <span className="pill">{isReq ? 'Required' : 'Optional'}</span>
                      <div className="support-text">{selectedEvent.fieldPurposes[fid] ?? FIELD_CATALOGUE[fid].defaultPurpose}</div>
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="row-wrap">
              <button type="button" className={`btn btn-sm ${prepDecisionMode === 'advance' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setPrepDecisionMode('advance')}>Approve this session in advance</button>
              <button type="button" className={`btn btn-sm ${prepDecisionMode === 'manual' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setPrepDecisionMode('manual')}>Ask me at the gate</button>
            </div>

            {selectedEvent.offlineAllowed && (
              <label className="check-row" style={{ borderBottom: 'none' }}>
                <input type="checkbox" checked={prepOffline} onChange={(e) => setPrepOffline(e.target.checked)} />
                <span>
                  <strong>Prepare offline pass</strong>
                  <div className="support-text">Keep this page open. Closing or reloading clears the single-use code.</div>
                </span>
              </label>
            )}

            {prepMsg && <StatusBanner tone={prepMsg.tone} icon={prepMsg.tone === 'success' ? 'tick' : 'stop'} heading={prepMsg.text} />}
            <div className="row-wrap">
              <button type="button" className="btn btn-primary" onClick={() => void submitPrepare()}>Confirm preparation</button>
              <button type="button" className="btn btn-quiet" onClick={() => setSelectedEvent(null)}>Cancel</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * S07 Live Approval Sheet — accessible modal with focus trap, separate Required/Optional sections,
 * actual values visible ONLY on student's authenticated phone!
 */
export function LiveApprovalModal({
  request,
  profile,
  onClose,
  onDecided,
}: {
  request: InboxItemProjection | null;
  profile: ProfileRecord | null;
  onClose: () => void;
  onDecided: (message: string) => void;
}) {
  const [selected, setSelected] = useState<DisclosableFieldId[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!request) return;
    const defaults = new Set(profile?.defaults.selectedFields ?? ['name', 'email']);
    const initial = [
      ...request.requiredFields,
      ...request.optionalFields.filter((f) => defaults.has(f)),
    ];
    setSelected(Array.from(new Set(initial)));
    setErr(null);
  }, [request?.requestId]);

  if (!request) return null;

  const valuePreview = (f: DisclosableFieldId): string => {
    const aff = profile?.affiliations?.find((a) => a.id === profile.defaultAffiliationId) ?? profile?.affiliations?.[0];
    switch (f) {
      case 'name': return profile?.displayName || '(empty)';
      case 'certificate_name': return profile?.identity?.certificateName || profile?.identity?.fullName || profile?.displayName || '(empty)';
      case 'email': return profile?.contactEmail || '(blank)';
      case 'phone': return profile?.phone || '(blank)';
      case 'bio': return profile?.about?.bio || profile?.bio || '(blank)';
      case 'roll_number': return aff?.rollNumber || '(blank)';
      case 'branch': return aff?.branch || aff?.department || '(blank)';
      case 'year':
      case 'academic.year': return aff?.year || '(blank)';
      case 'college': return aff?.isVisitor ? 'External visitor' : aff?.institutionName || '(blank)';
      case 'academic.department': return aff?.department || aff?.branch || '(blank)';
      case 'academic.programme': return aff?.programme || '(blank)';
      case 'academic.classLabel': return aff?.classLabel || '(blank)';
      case 'academic.section': return aff?.section || '(blank)';
      case 'academic.semester': return aff?.semester || '(blank)';
      case 'academic.batch': return aff?.batch || '(blank)';
      case 'academic.labGroup': return aff?.labGroup || '(blank)';
      case 'professional.github': return profile?.professional?.github || '(blank)';
      case 'professional.linkedin': return profile?.professional?.linkedin || '(blank)';
      case 'professional.portfolio': return profile?.professional?.portfolio || '(blank)';
    }
  };

  async function decide(decision: 'approve' | 'decline') {
    if (!request || busy) return;
    setBusy(true);
    setErr(null);
    const res = await apiCommand('decideRequest', {
      requestId: request.requestId,
      decision,
      previewRevision: request.previewRevision,
      selectedFields: decision === 'approve' ? selected : [],
    }, { operationId: newOperationId('dec') });
    setBusy(false);
    if (res.ok) {
      onDecided(res.message);
      onClose();
    } else {
      setErr(res.message);
    }
  }

  return (
    <AccessibleSheet open={Boolean(request)} titleId="approval-sheet-title" onClose={onClose}>
      <div className="stack-16">
        <div className="row-between">
          <VerificationPill status={request.verificationStatus} />
          <span className="pill tabular">Match: {request.matchingPhrase}</span>
        </div>

        <div>
          <h2 id="approval-sheet-title">
            {request.clubName} is checking you in for {request.eventTitle}
          </h2>
          <p className="support-text" style={{ marginBottom: 0 }}>
            {request.sessionName} · {request.gateLabel} · {request.campus}
          </p>
        </div>

        {(request.profileChangedSinceCreate || request.policyChangedSinceCreate) && (
          <StatusBanner
            tone="waiting"
            icon="warning"
            heading="Details changed since scan"
            body="Review the updated fields below before deciding."
          />
        )}

        <div>
          <h3>Required for this event</h3>
          {request.requiredFields.map((fid) => (
            <label key={fid} className="check-row">
              <input
                type="checkbox"
                checked={selected.includes(fid)}
                onChange={(e) => setSelected((prev) => (e.target.checked ? [...prev, fid] : prev.filter((x) => x !== fid)))}
              />
              <span>
                <strong>{FIELD_CATALOGUE[fid].label}:</strong> <span className="wrap-break">{valuePreview(fid)}</span>
                <div className="support-text">{request.fieldPurposes[fid] ?? FIELD_CATALOGUE[fid].defaultPurpose}</div>
              </span>
            </label>
          ))}
        </div>

        {request.optionalFields.length > 0 && (
          <div>
            <h3>Optional</h3>
            {request.optionalFields.map((fid) => (
              <label key={fid} className="check-row">
                <input
                  type="checkbox"
                  checked={selected.includes(fid)}
                  onChange={(e) => setSelected((prev) => (e.target.checked ? [...prev, fid] : prev.filter((x) => x !== fid)))}
                />
                <span>
                  <strong>{FIELD_CATALOGUE[fid].label}:</strong> <span className="wrap-break">{valuePreview(fid)}</span>
                  <div className="support-text">{request.fieldPurposes[fid] ?? FIELD_CATALOGUE[fid].defaultPurpose}</div>
                </span>
              </label>
            ))}
          </div>
        )}

        <div className="muted-text">
          Destination: {request.destinationType === 'google_sheets' ? 'Club Google Sheet' : request.destinationType === 'csv_only' ? 'kwik + authorised CSV' : 'kwik only'}. Closing minimises this request without approving.
        </div>

        {err && <StatusBanner tone="blocked" icon="stop" heading={err} live="assertive" />}

        <div className="grid-2">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void decide('decline')}>
            Decline
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void decide('approve')}>
            {busy ? 'Sending…' : 'Approve and send'}
          </button>
        </div>
        <button type="button" className="btn btn-quiet btn-sm" onClick={onClose}>Minimise to inbox</button>
      </div>
    </AccessibleSheet>
  );
}

export function HistoryView({
  attendance,
  cases,
  publicEvents,
  onRefresh,
}: {
  attendance: AttendanceRecord[];
  cases: CaseRecord[];
  publicEvents: PublicEventPreview[];
  onRefresh: () => Promise<void>;
}) {
  const [correctingId, setCorrectingId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [reason, setReason] = useState('');
  const [missingEventId, setMissingEventId] = useState(publicEvents[0]?.eventId ?? '');
  const [missingNote, setMissingNote] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  return (
    <div className="narrow-col stack-24">
      <div>
        <h1>Attendance history</h1>
        <p className="support-text">Confirmed receipts stay frozen as approved. Request corrections or removals separately from editing your profile.</p>
      </div>

      {feedback && <StatusBanner tone="success" icon="tick" heading={feedback} />}

      {attendance.length === 0 ? (
        <EmptyState title="No confirmed entries yet" body="Once a volunteer scans your pass and attendance commits, your receipt appears here." />
      ) : (
        <div className="stack-12">
          {attendance.map((rec) => (
            <div key={rec.attendanceId} className="surface-block stack-8">
              <div className="row-between">
                <strong>{rec.eventTitle}</strong>
                <span className={`pill ${rec.lifecycle === 'redacted' ? 'pill-amber' : 'pill-green'}`}>
                  {rec.lifecycle === 'redacted' ? 'Redacted' : rec.lifecycle === 'corrected' ? `Corrected (v${rec.currentRevision})` : 'Checked in'}
                </span>
              </div>
              <div className="support-text tabular">
                {rec.sessionName} · {formatEventTime(rec.acceptedAtMs, rec.timezone)} · Receipt {rec.receiptSuffix}
              </div>
              <div className="muted-text">
                Export: {rec.exportStatus === 'delivered' ? 'Delivered to sheet' : rec.exportStatus === 'local_only' ? 'kwik only' : rec.exportStatus}
                {rec.approvedValues && Object.keys(rec.approvedValues).length > 0 && (
                  <> · Shared: {Object.entries(rec.approvedValues).map(([k, v]) => `${FIELD_CATALOGUE[k as DisclosableFieldId]?.shortLabel ?? k}: ${v}`).join(' | ')}</>
                )}
              </div>
              <div className="row-wrap">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCorrectingId(rec.attendanceId)}>Request correction</button>
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={async () => {
                    const res = await apiCommand('fileCase', {
                      type: 'deletion',
                      eventId: rec.eventId,
                      attendanceId: rec.attendanceId,
                      reason: 'Requested removal of my record.',
                    });
                    setFeedback(res.message);
                    await onRefresh();
                  }}
                >
                  Request removal
                </button>
              </div>
              {correctingId === rec.attendanceId && (
                <div className="stack-8" style={{ borderTop: '1px solid var(--kwik-border)', paddingTop: 12 }}>
                  <label className="field-label" htmlFor={`corr-${rec.attendanceId}`}>Proposed name for this event</label>
                  <input id={`corr-${rec.attendanceId}`} className="field-input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Corrected name…" />
                  <label className="field-label" htmlFor={`corr-r-${rec.attendanceId}`}>Note</label>
                  <input id={`corr-r-${rec.attendanceId}`} className="field-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for correction…" />
                  <div className="row-wrap">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={async () => {
                        const res = await apiCommand('fileCase', {
                          type: 'correction',
                          eventId: rec.eventId,
                          attendanceId: rec.attendanceId,
                          proposedPatch: { name: newName },
                          reason,
                        });
                        setFeedback(res.message);
                        setCorrectingId(null);
                        setNewName('');
                        setReason('');
                        await onRefresh();
                      }}
                    >
                      Submit correction
                    </button>
                    <button type="button" className="btn btn-quiet btn-sm" onClick={() => setCorrectingId(null)}>Cancel</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="surface-block stack-12">
        <h2>I attended but it is missing</h2>
        <div className="field-group" style={{ marginBottom: 0 }}>
          <label className="field-label" htmlFor="missing-ev">Event</label>
          <select id="missing-ev" className="field-select" value={missingEventId} onChange={(e) => setMissingEventId(e.target.value)}>
            {publicEvents.map((e) => <option key={e.eventId} value={e.eventId}>{e.title}</option>)}
          </select>
        </div>
        <div className="field-group" style={{ marginBottom: 0 }}>
          <label className="field-label" htmlFor="missing-note">Approximate time and optional desk reference</label>
          <input id="missing-note" className="field-input" value={missingNote} onChange={(e) => setMissingNote(e.target.value)} placeholder="10:15 am at West Hall…" />
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={async () => {
            if (!missingEventId) return;
            const res = await apiCommand('fileCase', { type: 'missing_attendance', eventId: missingEventId, reason: missingNote });
            setFeedback(res.message);
            setMissingNote('');
            await onRefresh();
          }}
        >
          Send missing-attendance report
        </button>
      </div>

      {cases.length > 0 && (
        <div className="surface-block stack-8">
          <h2>Open and resolved requests</h2>
          <div className="list-plain">
            {cases.map((c) => (
              <div key={c.caseId} className="list-row">
                <div>
                  <strong>{c.type.replace('_', ' ')}</strong> · <span className="pill">{c.status}</span>
                  <div className="support-text">{c.reason}</div>
                  {c.resolutionNote && <div className="muted-text">Lead note: {c.resolutionNote}</div>}
                </div>
                <span className="muted-text">{c.caseId}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function SettingsView({
  user,
  theme,
  textScale,
  onToggleTheme,
  onToggleTextScale,
  onSignOut,
}: {
  user: User;
  theme: 'light' | 'dark';
  textScale: 'normal' | 'large';
  onToggleTheme: () => void;
  onToggleTextScale: () => void;
  onSignOut: () => void;
}) {
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  return (
    <div className="narrow-col stack-24">
      <h1>Settings and account control</h1>
      <div className="surface-block list-plain">
        <div className="list-row">
          <div>
            <strong>Signed-in account</strong>
            <div className="support-text">{user.email}</div>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onSignOut}>Switch account / sign out</button>
        </div>
        <div className="list-row">
          <div>
            <strong>Appearance</strong>
            <div className="support-text">QR paper remains black on white in both themes.</div>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onToggleTheme}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
            {theme === 'dark' ? 'Use light theme' : 'Use dark theme'}
          </button>
        </div>
        <div className="list-row">
          <div>
            <strong>Text size preview</strong>
            <div className="support-text">Verify readable approvals at enlarged system scale.</div>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onToggleTextScale}>
            {textScale === 'large' ? 'Use normal text' : 'Use large text'}
          </button>
        </div>
        <div className="list-row">
          <div>
            <strong>My data</strong>
            <div className="support-text">Download a private copy of your profile, receipts, and open cases.</div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={async () => {
              const res = await apiCommand('exportMyData', {});
              if (res.ok) {
                const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'kwik-my-data.json';
                a.click();
                URL.revokeObjectURL(url);
                setExportMsg('Downloaded your personal export.');
              } else {
                setExportMsg(res.message);
              }
            }}
          >
            <Icon name="download" size={16} /> Export my data
          </button>
        </div>
      </div>
      {exportMsg && <StatusBanner tone="waiting" icon="help" heading={exportMsg} />}
    </div>
  );
}
