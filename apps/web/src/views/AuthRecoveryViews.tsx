import React, { useEffect, useState } from 'react';
import type { PublicEventPreview, SessionRegistryEntry } from '@kwik/contracts';
import { maskEmailAddress } from '@kwik/domain';
import {
  apiCommand,
  apiGet,
  signOut,
  auth,
  browserLocalPersistence,
  browserSessionPersistence,
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  getActiveSessionId,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  verifyBeforeUpdateEmail,
  verifyPasswordResetCode,
  type User,
} from '../lib/client.js';
import { checkActionCode, updateProfile } from 'firebase/auth';
import { emailAction, sendVerification, isDemo, settings } from './EmailAction.js';
import { Icon, KwikMark } from '../components/Icons.js';
import { AccessibleSheet, StatusBanner } from '../components/UiPrimitives.js';

export interface RememberedAccount {
  maskedEmail: string;
  initials: string;

}

const REMEMBERED_KEY = 'kwik_remembered_accounts_v1';

export function loadRememberedAccounts(): RememberedAccount[] {
  try {
    const raw = localStorage.getItem(REMEMBERED_KEY);
    if (raw?.includes('"emailHint"')) { clearRememberedAccounts(); return []; }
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
    list.unshift({ maskedEmail: masked, initials,  });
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
  const [name, setName] = useState('');
  const [remember, setRemember] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [useOnce, setUseOnce] = useState(false);
  const [eventCodeInput, setEventCodeInput] = useState('');
  const [remembered, setRemembered] = useState<RememberedAccount[]>(() => loadRememberedAccounts());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'waiting' | 'blocked' | 'neutral'; heading: string; body?: string } | null>(null);

  // One-time Firebase email action validation (06.6, 10.8, K07)
  const actionMode = emailAction?.action;
  const oobCode = emailAction?.code;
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
    checkActionCode(auth, oobCode).then(info => {
      if (info.operation !== "PASSWORD_RESET") throw new Error("Invalid action");
      return verifyPasswordResetCode(auth, oobCode);
    })
      .then((verifiedEmail) => {
        if (cancelled) return;
        if (auth.currentUser && auth.currentUser.email?.toLowerCase() !== verifiedEmail.toLowerCase()) {
          setResetCodeStatus('invalid');
          return;
        }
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

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      sessionStorage.setItem('kwik.once', String(useOnce));
      await setPersistence(auth, useOnce ? browserSessionPersistence : browserLocalPersistence);
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      if (remember && !useOnce && cred.user.email) {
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
      sessionStorage.setItem('kwik.once', String(useOnce));
      await setPersistence(auth, useOnce ? browserSessionPersistence : browserLocalPersistence);
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      const user = cred.user;
      const result = await sendVerification(user);
      if (auth.currentUser?.uid !== user.uid) return;
      if (name.trim()) await updateProfile(user, { displayName: name.trim() }).catch(() => {});
      sessionStorage.setItem('kwik.send.' + user.uid, JSON.stringify({result, time: Date.now()}));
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
      if (resetSent) return;
      await sendPasswordResetEmail(auth, email.trim(), settings());
    } catch (e) {
      if ((e as {code?:string}).code !== 'auth/user-not-found') {
        setNotice({tone:'waiting', heading:'Could not request a reset link', body:'Check your connection and try again later.'});
        return;
      }
    } finally { setBusy(false); }
    setEmail('');
    setResetSent(true);
    window.setTimeout(() => setResetSent(false), 60000);
    setNotice({ tone: 'neutral', heading: 'If the account is eligible, check your inbox and spam folder.' });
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
      if (auth.currentUser) await signOut(auth);
      window.history.replaceState({resetComplete:true}, '', '/password/done');
      onNavigate('/password/done');
    } catch {
      setResetCodeStatus('invalid');
      setNotice({ tone: 'blocked', heading: 'Link expired or already consumed', body: 'Start a new password reset request.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="narrow-col stack-24 access-panel">
      <div className="row-wrap" style={{ alignItems: 'center', gap: 10 }}>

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
                      : 'Welcome back'}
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
          <StatusBanner tone="success" icon="tick" heading="Your password is updated" body="Sign in again with your new password." />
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
          <button type="submit" className="btn btn-primary btn-full" disabled={busy || resetSent}>{resetSent ? 'Link requested' : 'Send reset link'}</button>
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
            <label className="field-label" htmlFor="su-name">Name for attendance</label>
              <input id="su-name" className="text-input" value={name} onChange={e => setName(e.target.value)} autoComplete="name" maxLength={100} required />
            </div>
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
                  onClick={() => { setEmail(''); document.getElementById('si-email')?.focus(); setNotice({tone:'neutral',heading:'Enter your full email and password to sign in.'}); }}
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
              <span>Use once on a borrowed phone</span>
            </label>
            {!useOnce && <label className="checkbox-row">
              <input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)} />
              Remember my masked email
            </label>}
            <button type="submit" className="btn btn-primary btn-full" disabled={busy}>Sign in</button>
            <div className="row-wrap">
              <button type="button" className="btn btn-secondary" onClick={() => onNavigate('/signup')}>Create account</button>
              <button type="button" className="btn btn-quiet" onClick={() => onNavigate('/password/request')}>Forgot password?</button>
            </div>
          </form>

          <div className="surface-block stack-8">
            <label className="field-label" htmlFor="lookup-code">Have a public event code?</label>
            <div className="row-wrap">
              <input id="lookup-code" className="text-input" placeholder="GITCLOUD or MGITWORK" value={eventCodeInput} onChange={(e) => setEventCodeInput(e.target.value)} style={{ flex: 1 }} />
              <button type="button" className="btn btn-secondary" onClick={() => eventCodeInput.trim() && onOpenEventLookup(eventCodeInput.trim())}>Preview event</button>
            </div>
            {isDemo && <details className="demo-accounts"><summary>Local demo accounts</summary>
              <p>Only for the Firebase emulator. Use the demo password from README.</p>
              {['asha.mgit','verifier.mgit','mgit.lead','asha.login'].map(id => <button className="btn btn-quiet" key={id} onClick={() => {setEmail(id+'@example.invalid'); document.getElementById('si-pw')?.focus();}}>{id}</button>)}
            </details>}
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
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const checking = React.useRef(false);
  const key = 'kwik.send.' + user.uid;
  useEffect(() => {
    let observed = 0;
    const tick = () => {
      const raw = sessionStorage.getItem(key);
      if (!raw) return;
      const send = JSON.parse(raw) as { time:number; result:string };
      if (send.time !== observed && Date.now() - send.time < 60000) setStatus(send.result);
      observed = send.time;
      setSeconds(Math.max(0, Math.ceil((observed + 60000 - Date.now()) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    const resume = () => { if (!document.hidden) void checkAgain(); };
    document.addEventListener('visibilitychange', resume);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', resume); };
  }, [user.uid]);

  async function checkAgain() {
    if (checking.current || auth.currentUser !== user) return;
    checking.current = true;
    setBusy(true);
    try {
      await user.reload();
      await user.getIdToken(true);
      if (auth.currentUser !== user) return;
      const res = await apiCommand<{emailVerified:boolean}>('syncEmailVerification', {});
      if (res.ok && res.data?.emailVerified && user.emailVerified && auth.currentUser === user) {
        sessionStorage.removeItem(key);
        onVerified();
      } else setStatus(res.ok ? 'Still waiting. Open your email link, then check again.' : res.message);
    } catch { setStatus('Could not refresh your account. Reconnect or sign in again.'); }
    finally { checking.current = false; setBusy(false); }
  }

  async function resend() {
    if (busy || seconds) return;
    setBusy(true);
    const result = await sendVerification(user);
    sessionStorage.setItem(key, JSON.stringify({result, time:Date.now()}));
    setStatus(result);
    setSeconds(60);
    setBusy(false);
  }

  return (
    <div className="narrow-col stack-16">
      <h1>Verify your email once</h1>
      <StatusBanner
        tone="waiting"
        icon="clock"
        heading={`Waiting for ${user.email}`}
        body="A verified email is required before kwik issues your first active pass. You will not be asked again on normal launches."
      />
      {status && <StatusBanner tone="neutral" icon="help" heading={status} />}
      <div className="stack-8">
        <button type="button" className="btn btn-primary btn-full" disabled={busy} onClick={() => void checkAgain()}>
          Check verification
        </button>
        <button type="button" className="btn btn-secondary btn-full" disabled={busy || seconds > 0} onClick={() => void resend()}>
          {seconds > 0 ? `Resend in ${seconds}s` : 'Resend verification email'}
        </button>
        <button type="button" className="btn btn-quiet btn-full" onClick={onSignOut}>
          Switch account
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
      try {
        await verifyBeforeUpdateEmail(user, newEmail.trim(), settings());
      } catch {
        setMsg('Could not request the email change. Your current login still works. Check your connection and retry.');
        return;
      }
      setPendingOpId(res.data?.changeOperationId ?? null);
      setMsg(res.message);
      setCurrentPw('');
    } catch {
      setMsg('Recent password confirmation failed. Check your current password and try again.');
    }
  }

  async function handleFinalizeEmailChange() {
    try {
      await user.reload();
      await user.getIdToken(true);
    } catch { setMsg('Sign in with your verified address to refresh this session.'); return; }
    const res = await apiCommand('finalizeEmailChange', { changeOperationId: pendingOpId ?? '' });
    setMsg(res.message);
  }

  async function handlePasswordResetTrigger() {
    if (!user.email) return;
    try {
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, currentPw));
      await sendPasswordResetEmail(auth, user.email, settings());
      setMsg('Password link requested. Check your inbox.');
    } catch { setMsg('Check your current password and connection. The request could not be completed.'); }
    finally { setCurrentPw(''); }
  }

  async function handleSignOutEverywhere() {
    if (!user.email || !window.confirm('End all sessions including this one?')) return;
    try {
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, currentPw));
      const res = await apiCommand('revokeSessions', { scope: 'everywhere' });
      if (!res.ok) { setMsg(res.message); return; }
      await signOut(auth);
      onSignedOutEverywhere();
    } catch { setMsg('Check your current password and connection before signing out everywhere.'); }
    finally { setCurrentPw(''); }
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
        <label className="field-label" htmlFor="reauth-pw">Current password</label>
        <input id="reauth-pw" className="text-input" type="password" autoComplete="current-password" value={currentPw} onChange={e=>setCurrentPw(e.target.value)} />
        <button type="button" className="btn btn-secondary btn-sm" disabled={!currentPw} onClick={() => void handlePasswordResetTrigger()}>
          Send password change link
        </button>
      </div>

      <form onSubmit={handleStartEmailChange} className="surface-block stack-12">
        <h2>Change login email</h2>
        <p className="support-text" style={{ margin: 0 }}>
          Changing your login keeps your UID, memberships, receipts, and certificate contact email unchanged.
        </p>
        <div className="field-group">
          <p className="support-text">Confirm your current password above before sending a link.</p>
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="new-login-email">New login email</label>
          <input id="new-login-email" className="text-input" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} required />
        </div>
        <div className="row-wrap">
          <button type="submit" className="btn btn-primary" disabled={!currentPw || !newEmail.trim() || newEmail.trim().toLowerCase()===user.email?.toLowerCase()}>Send verification</button>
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
          <h2>Recent sign-ins</h2>
          <button type="button" className="btn btn-danger btn-sm" disabled={!currentPw} onClick={() => void handleSignOutEverywhere()}>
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
              {s.sessionId === getActiveSessionId() && <span>This browser</span>}
              <time>{new Date(s.lastSeenAtMs).toLocaleString()}</time>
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
