import React, { useEffect, useRef, useState } from 'react';
import { applyActionCode, checkActionCode, signOut, type User } from 'firebase/auth';
import { apiCommand, auth, CLIENT_ENV, sendEmailVerification } from '../lib/client.js';
import { maskEmailAddress } from '@kwik/domain';

const params = new URLSearchParams(location.search);
const action = params.get('mode');
const key = params.get('apiKey');
const code = params.get('oobCode');
const localAction = auth.emulatorConfig !== null && CLIENT_ENV.projectId?.startsWith('demo-') && key === 'fake-api-key';
export const emailAction = code && (key === auth.app.options.apiKey || localAction) ? { code, action } : null;
if (params.has('oobCode') || params.has('mode')) {
  history.replaceState(null, '', action === 'resetPassword' ? '/password/reset' : '/auth/action');
}
export const isDemo = CLIENT_ENV.projectId?.startsWith('demo-') && CLIENT_ENV.isNonProduction;
export const settings = () => ({ url: location.origin + '/verify', handleCodeInApp: false });

function reason(error: unknown) {
  switch ((error as {code?:string})?.code) {
    case 'auth/network-request-failed': return 'Check your internet connection, then resend.';
    case 'auth/too-many-requests': return 'Firebase has paused requests. Wait before retrying.';
    case 'auth/unauthorized-continue-uri':
    case 'auth/invalid-continue-uri':
    case 'auth/operation-not-allowed': return 'Email delivery is not configured for this site. Contact the organiser.';
    default: return 'We could not request the email. Your account is saved. Try again when connected.';
  }
}
export async function sendVerification(user: User) {
  try {
    const gate = await apiCommand('reserveVerificationSend', {});
    if (!gate.ok) return gate.message;
    if (auth.currentUser?.uid !== user.uid) return 'Account changed. Sign in again.';
    await sendEmailVerification(user, settings());
    return isDemo ? 'Local test link requested. This emulator does not send Gmail messages.'
      : 'Firebase accepted the request. Check your inbox and spam folder.';
  } catch (error) { return reason(error); }
}

export function EmailAction({ user, onDone }: {user: User | null; onDone: () => void}) {
  const [status, setStatus] = useState<'checking'|'ready'|'wrong'|'failed'|'sending'|'done'>('checking');
  const [hint, setHint] = useState('');
  const busy = useRef(false);
  useEffect(() => {
    if (busy.current || status === 'done') return;
    let active = true;
    const action = emailAction;
    if (!action || !['verifyEmail','verifyAndChangeEmail','recoverEmail'].includes(action.action ?? '')) {
      setStatus('failed');
      return;
    }
    void checkActionCode(auth, action.code).then(info => {
      if (!active) return;
      const expected = action.action === 'verifyEmail' ? 'VERIFY_EMAIL'
        : action.action === 'verifyAndChangeEmail' ? 'VERIFY_AND_CHANGE_EMAIL' : 'RECOVER_EMAIL';
      const owner = info.operation === 'VERIFY_EMAIL' ? info.data.email : info.data.previousEmail;
      if (info.operation !== expected || !info.data.email) return setStatus('failed');
      if (user && (!owner || user.email?.toLowerCase() !== owner.toLowerCase())) return setStatus('wrong');
      setHint(maskEmailAddress(info.data.email));
      setStatus('ready');
    }).catch(() => { if (active) setStatus('failed'); });
    return () => { active = false; };
  }, [user]);
  const change = emailAction?.action !== 'verifyEmail';
  async function finish() {
    if (status !== 'ready' || busy.current || !emailAction || user?.uid !== auth.currentUser?.uid) return;
    busy.current = true;
    setStatus('sending');
    try {
      await applyActionCode(auth, emailAction.code);
      setStatus('done');
      if (change && user && auth.currentUser?.uid === user.uid) await signOut(auth);
    } catch { setStatus('failed'); }
    finally { busy.current = false; }
  }
  return <div className="narrow-col stack-16" aria-live="polite">
    <h1>{change ? 'Confirm login email' : 'Verify email'}</h1>
    {status === 'checking' && <p>Checking the link…</p>}
    {status === 'wrong' && <p>This link belongs to another account. Open it in a private window or switch accounts first.</p>}
    {status === 'failed' && <p>We couldn’t validate this link. Check your connection or request a new link from the correct account.</p>}
    {status === 'ready' && <button className="btn btn-primary" onClick={() => void finish()}>Confirm {hint}</button>}
    {status === 'sending' && <p>Confirming…</p>}
    {status === 'done' && <p>Firebase confirmed the address. Return to your original device and check verification, or sign in here.</p>}
    <button className="btn btn-secondary" disabled={status === 'sending'} onClick={onDone}>{user ? 'Return to kwik' : 'Sign in'}</button>
  </div>;
}
