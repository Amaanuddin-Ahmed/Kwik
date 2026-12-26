import React, { useEffect, useState } from 'react';
import type { PublicEventPreview, SessionRegistryEntry } from '@kwik/contracts';
import { maskEmailAddress } from '@kwik/domain';
import {
  apiCommand,
  apiGet,
  applyActionCode,
  auth,
  browserLocalPersistence,
  browserSessionPersistence,
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  verifyBeforeUpdateEmail,
  verifyPasswordResetCode,
  type User,
} from '../lib/client.js';
import { Icon, KwikMark } from '../components/Icons.js';
import { AccessibleSheet, StatusBanner } from '../components/UiPrimitives.js';

export interface RememberedAccount {
  maskedEmail: string;
  initials: string;
  emailHint: string;
}

const REMEMBERED_KEY = 'kwik_remembered_accounts_v1';

export function loadRememberedAccounts(): RememberedAccount[] {
  try {
    const raw = localStorage.getItem(REMEMBERED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 4) : [];
  } catch {
    return [];
  }
}

export function saveRememberedAccount(email: string, name: string): void {
  try {
    const masked = maskEmailAddress(email);
    const initials = (name || email).trim().slice(0, 2).toUpperCase();
    const list = loadRememberedAccounts().filter((a) => a.maskedEmail !== masked);
    list.unshift({ maskedEmail: masked, initials, emailHint: email });
    localStorage.setItem(REMEMBERED_KEY, JSON.stringify(list.slice(0, 4)));
  } catch {
    // private browsing may block localStorage
  }
}

export function clearRememberedAccounts(): void {
  try {
    localStorage.removeItem(REMEMBERED_KEY);
  } catch {
    // ignore
  }
}

/**
 * Auth & Recovery views covering Board 06 (06.1–06.8) and Board 10 (10.1–10.8).
 * - Never renders a decorative 6-digit password reset input!
 * - Validates single-use Firebase email action codes before rendering reset password boxes.
 * - Offers "Use once" ephemeral browser session persistence on borrowed phones (K15).
 */
export function EnhancedAuthView({
  route,
  eventPreview,
  onNavigate,
  onSignedIn,
  onOpenEventLookup,
}: {
  route: string;
  eventPreview: PublicEventPreview | null;
  onNavigate: (path: string) => void;
  onSignedIn: (ephemeral: boolean) => void;
  onOpenEventLookup: (code: string) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [useOnce, setUseOnce] = useState(false);
  const [eventCodeInput, setEventCodeInput] = useState('');
  const [remembered, setRemembered] = useState<RememberedAccount[]>(() => loadRememberedAccounts());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'waiting' | 'blocked' | 'neutral'; heading: string; body?: string } | null>(null);

  // One-time Firebase email action validation (06.6, 10.8, K07)
  const search = new URLSearchParams(window.location.search);
  const actionMode = search.get('mode');
  const oobCode = search.get('oobCode');
  const [resetTargetMasked, setResetTargetMasked] = useState<string | null>(null);
  const [resetCodeStatus, setResetCodeStatus] = useState<'checking' | 'valid' | 'invalid'>('checking');

  useEffect(() => {
    if (route !== '/password/reset') return;
    if (!oobCode || actionMode !== 'resetPassword') {
      setResetCodeStatus('invalid');
      return;
    }
    let cancelled = false;
    setResetCodeStatus('checking');
    verifyPasswordResetCode(auth, oobCode)
      .then((verifiedEmail) => {
        if (cancelled) return;
        setResetTargetMasked(maskEmailAddress(verifiedEmail));
        setResetCodeStatus('valid');
      })
      .catch(() => {
        if (cancelled) return;
        setResetCodeStatus('invalid');
      });
    return () => {
      cancelled = true;
    };
  }, [route, oobCode, actionMode]);

  useEffect(() => {
    if (route === '/verify' && oobCode && actionMode === 'verifyEmail') {
      applyActionCode(auth, oobCode)
        .then(async () => {
          if (auth.currentUser) {
            await auth.currentUser.reload();
            await auth.currentUser.getIdToken(true);
            await apiCommand('syncEmailVerification', {});
          }
          setNotice({ tone: 'success', heading: 'Email verified', body: 'Your account email is now verified. You can create your pass and check in.' });
          window.history.replaceState({}, '', '/verify');
        })
        .catch(() => {
          setNotice({ tone: 'blocked', heading: 'This verification link expired or was already used', body: 'Request a fresh link below.' });
        });
    }
  }, [route, oobCode, actionMode]);

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      await setPersistence(auth, useOnce ? browserSessionPersistence : browserLocalPersistence);
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      if (!useOnce && cred.user.email) {
        saveRememberedAccount(cred.user.email, cred.user.displayName ?? '');
      }
      onSignedIn(useOnce);
    } catch {
      setNotice({
        tone: 'blocked',
        heading: 'Could not sign in',
        body: 'Check your email and password, or request a password reset link.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleSignUp(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 6) {
      setNotice({ tone: 'blocked', heading: 'Choose a password with at least 6 characters.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await setPersistence(auth, useOnce ? browserSessionPersistence : browserLocalPersistence);
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      const boot = await apiCommand('bootstrapAccount', { deviceLabel: 'Web browser', isEphemeral: useOnce });
      if (!boot.ok) {
        setNotice({ tone: 'waiting', heading: 'Account needs review', body: boot.message });
      }
      try {
        await sendEmailVerification(cred.user);
      } catch {
        // Emulator mailbox may not require SMTP; still show /verify screen!
      }
      onSignedIn(useOnce);
      onNavigate('/verify');
    } catch {
      // Enumeration-safe generic message (A6, 06.3, 11.1)
      setNotice({
        tone: 'waiting',
        heading: 'We could not create this account',
        body: 'If you already have a kwik account with this address, sign in or recover access instead.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleForgotRequest(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch {
      // Always return neutral message to prevent account enumeration (06.5)!
    } finally {
      setBusy(false);
      setNotice({
        tone: 'success',
        heading: 'Check your email',
        body: 'If an eligible account exists for this address, a single-use password reset link has been sent.',
      });
    }
  }

  async function handleResetSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!oobCode || resetCodeStatus !== 'valid') return;
    if (password.length < 6 || password !== confirmPw) {
      setNotice({ tone: 'blocked', heading: 'Passwords must match and be at least 6 characters.' });
      return;
    }
    setBusy(true);
    try {
      await confirmPasswordReset(auth, oobCode, password);
      setPassword('');
      setConfirmPw('');
      window.history.replaceState({}, '', '/password/done');
      onNavigate('/password/done');
    } catch {
      setResetCodeStatus('invalid');
      setNotice({ tone: 'blocked', heading: 'Link expired or already consumed', body: 'Start a new password reset request.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="narrow-col stack-24">
      <div className="row-wrap" style={{ alignItems: 'center', gap: 10 }}>
        <KwikMark size={32} />
        <div>
          <h1 style={{ fontSize: 28, margin: 0 }}>
            {route === '/signup'
              ? 'Create your kwik account'
              : route === '/password/request'
                ? 'Forgot password'
                : route === '/password/reset'
                  ? 'Choose a new password'
                  : route === '/password/done'
                    ? 'Password updated'
                    : route === '/recover'
                      ? 'Recover access'
                      : 'One pass for campus'}
          </h1>
          <p className="support-text" style={{ margin: 0 }}>One pass. Quick entry. Your choice.</p>
        </div>
      </div>

      {eventPreview && (
        <div className="pass-ticket stack-8">
          <div className="row-between">
            <strong>{eventPreview.title}</strong>
            {eventPreview.lifecycle === 'cancelled' && <span className="pill pill-red">Cancelled</span>}
            {eventPreview.isFictionalDemo && <span className="pill pill-amber">Fictional demo</span>}
          </div>
          <div className="support-text">{eventPreview.clubName} · {eventPreview.institutionName}</div>
          <div className="support-text">{eventPreview.venue}</div>
        </div>
      )}

      {notice && <StatusBanner tone={notice.tone} icon={notice.tone === 'success' ? 'tick' : notice.tone === 'blocked' ? 'stop' : 'clock'} heading={notice.heading} body={notice.body} />}

      {route === '/password/done' ? (
        <div className="surface-block stack-12">
          <StatusBanner tone="success" icon="tick" heading="Your password is updated" body="Old sessions are revoked. Sign in again with your new password." />
          <button type="button" className="btn btn-primary btn-full" onClick={() => onNavigate('/login')}>Back to sign in</button>
        </div>
      ) : route === '/password/reset' ? (
        <div className="surface-block stack-12">
          {resetCodeStatus === 'checking' && <p>Checking link…</p>}
          {resetCodeStatus === 'invalid' && (
            <div className="stack-12">
              <StatusBanner
                tone="blocked"
                icon="stop"
                heading="This reset link is invalid, expired, or already used"
                body="Request a new single-use link to choose a password. No account details were changed."
              />
              <button type="button" className="btn btn-primary" onClick={() => onNavigate('/password/request')}>Send a new link</button>
            </div>
          )}
          {resetCodeStatus === 'valid' && (
            <form onSubmit={handleResetSubmit} className="stack-12">
              <p className="support-text">Account: <strong>{resetTargetMasked}</strong></p>
              <div className="field-group">
                <label className="field-label" htmlFor="new-pw">New password</label>
                <input id="new-pw" className="text-input" type={showPw ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="confirm-pw">Confirm new password</label>
                <input id="confirm-pw" className="text-input" type={showPw ? 'text' : 'password'} value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} autoComplete="new-password" required />
              </div>
              <label className="checkbox-row">
                <input type="checkbox" checked={showPw} onChange={(e) => setShowPw(e.target.checked)} />
                <span>Show password</span>
              </label>
              <button type="submit" className="btn btn-primary btn-full" disabled={busy}>Save password</button>
            </form>
          )}
        </div>
      ) : route === '/password/request' ? (
        <form onSubmit={handleForgotRequest} className="surface-block stack-12">
          <p className="support-text">Enter your account email. If eligible, we will send a single-use password reset link.</p>
          <div className="field-group">
            <label className="field-label" htmlFor="reset-email">Account email</label>
            <input id="reset-email" className="text-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
          </div>
          <button type="submit" className="btn btn-primary btn-full" disabled={busy}>Send reset link</button>
          <div className="row-wrap">
            <button type="button" className="btn btn-quiet" onClick={() => onNavigate('/login')}>Back to sign in</button>
            <button type="button" className="btn btn-quiet" onClick={() => onNavigate('/recover')}>Lost college inbox?</button>
          </div>
        </form>
      ) : route === '/recover' ? (
        <div className="surface-block stack-12">
          <h2>When a college inbox closes</h2>
          <p className="support-text">
            A secondary certificate email stored in your profile cannot reset a login password. Only a previously linked sign-in provider or a verified campus recovery case can restore access.
          </p>
          <button type="button" className="btn btn-secondary" onClick={() => onNavigate('/support')}>Open tracked recovery support</button>
          <button type="button" className="btn btn-quiet" onClick={() => onNavigate('/login')}>Back to sign in</button>
        </div>
      ) : route === '/signup' ? (
        <form onSubmit={handleSignUp} className="surface-block stack-12">
          <div className="field-group">
            <label className="field-label" htmlFor="su-email">Email</label>
            <input id="su-email" className="text-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="su-pw">Password (6+ characters)</label>
            <input id="su-pw" className="text-input" type={showPw ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
          </div>
          <label className="checkbox-row">
            <input type="checkbox" checked={showPw} onChange={(e) => setShowPw(e.target.checked)} />
            <span>Show password</span>
          </label>
          <label className="checkbox-row">
            <input type="checkbox" checked={useOnce} onChange={(e) => setUseOnce(e.target.checked)} />
            <span>Use once on a borrowed phone (session clears when closed)</span>
          </label>
          <button type="submit" className="btn btn-primary btn-full" disabled={busy}>Create account</button>
          <button type="button" className="btn btn-quiet btn-full" onClick={() => onNavigate('/login')}>Already have an account? Sign in</button>
        </form>
      ) : (
        <div className="stack-16">
          {remembered.length > 0 && (
            <div className="surface-block stack-8">
              <div className="row-between">
                <h2>Remembered accounts</h2>
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={() => {
                    clearRememberedAccounts();
                    setRemembered([]);
                  }}
                >
                  Forget on this phone
                </button>
              </div>
              {remembered.map((acc) => (
                <button
                  key={acc.maskedEmail}
                  type="button"
                  className="list-row"
                  style={{ width: '100%', background: 'transparent', border: '1px solid var(--kwik-border)', borderRadius: 12, padding: 12, cursor: 'pointer', textAlign: 'left', color: 'var(--kwik-ink)' }}
                  onClick={() => setEmail(acc.emailHint)}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                    <span className="pill">{acc.initials}</span>
                    <span>{acc.maskedEmail}</span>
                  </span>
                  <span className="muted-text">Sign in</span>
                </button>
              ))}
            </div>
          )}

          <form onSubmit={handleSignIn} className="surface-block stack-12">
            <h2>Sign in</h2>
            <p className="support-text" style={{ margin: 0 }}>
              Choose what each club receives at check-in. No club gets permanent access to your profile.
            </p>
            <div className="field-group">
              <label className="field-label" htmlFor="si-email">Email</label>
              <input id="si-email" className="text-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="si-pw">Password</label>
              <input id="si-pw" className="text-input" type={showPw ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            </div>
            <label className="checkbox-row">
              <input type="checkbox" checked={showPw} onChange={(e) => setShowPw(e.target.checked)} />
              <span>Show password</span>
            </label>
            <label className="checkbox-row">
              <input type="checkbox" checked={useOnce} onChange={(e) => setUseOnce(e.target.checked)} />
              <span>Use once (borrowed phone — ephemeral session)</span>
            </label>
            <button type="submit" className="btn btn-primary btn-full" disabled={busy}>Sign in</button>
            <div className="row-wrap">
              <button type="button" className="btn btn-secondary" onClick={() => onNavigate('/signup')}>Continue with email (new)</button>
              <button type="button" className="btn btn-quiet" onClick={() => onNavigate('/password/request')}>Forgot password?</button>
            </div>
          </form>

          <div className="surface-block stack-8">
            <label className="field-label" htmlFor="lookup-code">Have a public event code?</label>
            <div className="row-wrap">
              <input id="lookup-code" className="text-input" placeholder="GITCLOUD or MGITWORK" value={eventCodeInput} onChange={(e) => setEventCodeInput(e.target.value)} style={{ flex: 1 }} />
              <button type="button" className="btn btn-secondary" onClick={() => eventCodeInput.trim() && onOpenEventLookup(eventCodeInput.trim())}>Preview event</button>
            </div>
            <p className="muted-text" style={{ margin: 0 }}>
              Demo accounts (password: <code>kwik-demo-pass-2026</code>): <code>asha.mgit@example.invalid</code>, <code>verifier.mgit@example.invalid</code>, <code>mgit.lead@example.invalid</code>, <code>asha.login@example.invalid</code>
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Verify email screen (06.4, K06). Refresh checks authoritative server + Auth state.
 */
export function VerifyEmailView({
  user,
  onVerified,
  onSignOut,
}: {
  user: User;
  onVerified: () => void;
  onSignOut: () => void;
}) {
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function checkAgain() {
    setBusy(true);
    setStatus(null);
    try {
      await user.reload();
      await user.getIdToken(true);
      const res = await apiCommand<{ emailVerified: boolean }>('syncEmailVerification', {});
      if (res.data?.emailVerified) {
        onVerified();
      } else {
        setStatus('Still waiting for verification. Open the link in your email inbox, then tap Check verification again.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setBusy(true);
    try {
      await sendEmailVerification(user);
      setStatus('A fresh verification link was requested.');
    } catch {
      setStatus('Wait a minute before requesting another link.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="narrow-col stack-16">
      <h1>Verify your email once</h1>
      <StatusBanner
        tone="waiting"
        icon="clock"
        heading={`Waiting for ${maskEmailAddress(user.email)}`}
        body="A verified email is required before kwik issues your first active pass. You will not be asked again on normal launches."
      />
      {status && <StatusBanner tone="neutral" icon="help" heading={status} />}
      <div className="stack-8">
        <button type="button" className="btn btn-primary btn-full" disabled={busy} onClick={() => void checkAgain()}>
          Check verification
        </button>
        <button type="button" className="btn btn-secondary btn-full" disabled={busy} onClick={() => void resend()}>
          Resend verification email
        </button>
        <button type="button" className="btn btn-quiet btn-full" onClick={onSignOut}>
          Change email / switch account
        </button>
      </div>
    </div>
  );
}

/**
 * Security & Email/Password change + Active sessions (05.3, 10.4–10.7, K08, K09).
 */
export function SecurityView({
  user,
  onSignedOutEverywhere,
}: {
  user: User;
  onSignedOutEverywhere: () => void;
}) {
  const [sessions, setSessions] = useState<SessionRegistryEntry[]>([]);
  const [currentPw, setCurrentPw] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [pendingOpId, setPendingOpId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    void apiGet<{ sessions: SessionRegistryEntry[] }>('/v1/security/sessions').then((r) => {
      if (r.ok && r.data?.sessions) setSessions(r.data.sessions);
    });
  }, []);

  async function handleStartEmailChange(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!user.email) return;
    try {
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, currentPw));
      const res = await apiCommand<{ changeOperationId: string }>('requestEmailChange', { newEmail });
      if (!res.ok) {
        setMsg(res.message);
        return;
      }
      setPendingOpId(res.data?.changeOperationId ?? null);
      try {
        await verifyBeforeUpdateEmail(user, newEmail.trim());
      } catch {
        // Emulator notice
      }
      setMsg(res.message);
      setCurrentPw('');
    } catch {
      setMsg('Recent password confirmation failed. Check your current password and try again.');
    }
  }

  async function handleFinalizeEmailChange() {
    await user.reload();
    await user.getIdToken(true);
    const res = await apiCommand('finalizeEmailChange', { changeOperationId: pendingOpId ?? '' });
    setMsg(res.message);
  }

  async function handlePasswordResetTrigger() {
    if (!user.email) return;
    await sendPasswordResetEmail(auth, user.email);
    setMsg(`Sent a single-use password change link to ${maskEmailAddress(user.email)}.`);
  }

  async function handleSignOutEverywhere() {
    const res = await apiCommand('revokeSessions', { scope: 'everywhere' });
    setMsg(res.message);
    onSignedOutEverywhere();
  }

  return (
    <div className="narrow-col stack-24">
      <h1>Security & sessions</h1>
      {msg && <StatusBanner tone="neutral" icon="shield" heading={msg} />}

      <div className="surface-block stack-8">
        <div className="row-between">
          <strong>Login email</strong>
          <span className={`pill ${user.emailVerified ? 'pill-green' : 'pill-amber'}`}>
            {user.emailVerified ? 'Email verified' : 'Unverified'}
          </span>
        </div>
        <div className="support-text">{maskEmailAddress(user.email)} (separate from academic verification badge)</div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handlePasswordResetTrigger()}>
          Send password change link
        </button>
      </div>

      <form onSubmit={handleStartEmailChange} className="surface-block stack-12">
        <h2>Change login email</h2>
        <p className="support-text" style={{ margin: 0 }}>
          Changing your login keeps your UID, memberships, receipts, and certificate contact email unchanged.
        </p>
        <div className="field-group">
          <label className="field-label" htmlFor="reauth-pw">Current password</label>
          <input id="reauth-pw" className="text-input" type="password" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} required />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="new-login-email">New login email</label>
          <input id="new-login-email" className="text-input" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} required />
        </div>
        <div className="row-wrap">
          <button type="submit" className="btn btn-primary" disabled={!newEmail.trim()}>Send verification</button>
          {pendingOpId && (
            <>
              <button type="button" className="btn btn-secondary" onClick={() => void handleFinalizeEmailChange()}>Check again & finalize</button>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={async () => {
                  const r = await apiCommand('requestEmailChange', { cancel: true, cancelOperationId: pendingOpId });
                  setMsg(r.message);
                  setPendingOpId(null);
                }}
              >
                Cancel request
              </button>
            </>
          )}
        </div>
      </form>

      <div className="surface-block stack-12">
        <div className="row-between">
          <h2>Active device sessions</h2>
          <button type="button" className="btn btn-danger btn-sm" onClick={() => void handleSignOutEverywhere()}>
            Sign out everywhere
          </button>
        </div>
        <p className="support-text" style={{ margin: 0 }}>
          A disconnected phone cannot learn about revocation until it reconnects.
        </p>
        {sessions.length === 0 ? (
          <p className="support-text">No tracked sessions yet.</p>
        ) : (
          sessions.map((s) => (
            <div key={s.sessionId} className="list-row">
              <div>
                <strong>{s.deviceLabel}</strong>
                <div className="support-text">{s.isEphemeral ? 'Use-once session' : 'Remembered'} · {s.status}</div>
              </div>
              {s.status === 'active' && (
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={async () => {
                    await apiCommand('revokeSessions', { scope: 'device', sessionId: s.sessionId });
                    setSessions((prev) => prev.map((x) => (x.sessionId === s.sessionId ? { ...x, status: 'revoked' } : x)));
                  }}
                >
                  Revoke
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/**
 * Delete account screen with dependency check & acknowledgement (05.8, K30).
 */
export function DeleteAccountView({ user, onBack }: { user: User; onBack: () => void }) {
  const [ack, setAck] = useState(false);
  const [pw, setPw] = useState('');
  const [result, setResult] = useState<{ heading: string; body: string; tone: 'success' | 'waiting' | 'blocked' } | null>(null);

  async function submitDeletion(e: React.FormEvent) {
    e.preventDefault();
    if (!ack || !user.email) return;
    try {
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, pw));
      const res = await apiCommand('requestAccountDeletion', { acknowledged: true });
      setResult({
        tone: res.ok ? 'success' : 'waiting',
        heading: res.ok ? 'Deletion request recorded' : 'Dependencies need attention first',
        body: res.message,
      });
    } catch {
      setResult({ tone: 'blocked', heading: 'Reauthentication failed', body: 'Confirm your password before requesting deletion.' });
    }
  }

  return (
    <div className="narrow-col stack-16">
      <h1>Delete account</h1>
      <StatusBanner
        tone="blocked"
        icon="warning"
        heading="Review consequences before closing your account"
        body="Active passes and future disclosures stop immediately. Permitted attendance evidence stays protected for retention rules. Copies already downloaded outside kwik cannot be recalled."
      />
      {result && <StatusBanner tone={result.tone} icon={result.tone === 'success' ? 'tick' : 'clock'} heading={result.heading} body={result.body} />}
      <form onSubmit={submitDeletion} className="surface-block stack-12">
        <div className="field-group">
          <label className="field-label" htmlFor="del-pw">Confirm password</label>
          <input id="del-pw" className="text-input" type="password" value={pw} onChange={(e) => setPw(e.target.value)} required />
        </div>
        <label className="checkbox-row">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
          <span>I understand my active roles, open corrections, and offline work will be checked before final closure.</span>
        </label>
        <div className="row-wrap">
          <button type="submit" className="btn btn-danger" disabled={!ack || !pw}>Request deletion</button>
          <button type="button" className="btn btn-secondary" onClick={onBack}>Keep my account</button>
        </div>
      </form>
    </div>
  );
}

/**
 * Shared-phone switch guard modal when operator has unsent offline scans (10.2, K14).
 */
export function PendingScansSwitchModal({
  open,
  pendingCount,
  onSyncFirst,
  onKeepSecuredSwitch,
  onClose,
}: {
  open: boolean;
  pendingCount: number;
  onSyncFirst: () => void;
  onKeepSecuredSwitch: () => void;
  onClose: () => void;
}) {
  return (
    <AccessibleSheet open={open} titleId="pending-switch-title" onClose={onClose}>
      <div className="stack-16">
        <h2 id="pending-switch-title">{pendingCount} scan{pendingCount === 1 ? '' : 's'} need this account</h2>
        <StatusBanner
          tone="waiting"
          icon="clock"
          heading="Protected queue isolated per operator"
          body="The next signed-in person cannot see your counts, event names, or upload controls. Your encrypted queue stays waiting until you sign back in."
        />
        <div className="stack-8">
          <button type="button" className="btn btn-primary btn-full" onClick={onSyncFirst}>Sync first</button>
          <button type="button" className="btn btn-secondary btn-full" onClick={onKeepSecuredSwitch}>Keep secured and switch</button>
          <button type="button" className="btn btn-quiet btn-full" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </AccessibleSheet>
  );
}
