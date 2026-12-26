import { randomUUID } from 'expo-crypto';
import type { CommandResponse } from '@kwik/contracts';
import { auth, KWIK_API_BASE } from './firebase';

let active: { uid: string; session: string } | null = null;
export function setSession(uid: string, session: string) {
  active = session ? {uid, session} : null;
}

export async function request<T = unknown>(path: string, payload?: Record<string, unknown>, operationId: string = randomUUID(), deviceId = 'kwik-mobile') {
  const account = auth.currentUser;
  if (!account) throw new Error('Sign in first');
  const token = await account.getIdToken();
  if (auth.currentUser !== account) throw new Error('Account changed');
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(),15000);
  try {
    const result = await fetch(KWIK_API_BASE + (payload ? '/v1/commands/'+path : path), {
      method: payload ? 'POST' : 'GET',
      signal:controller.signal,
      headers: {Authorization:'Bearer '+token,'Content-Type':'application/json','X-Kwik-Device-Id':deviceId,
        ...(active?.uid===account.uid ? {'X-Kwik-Session-Id':active.session} : {})},
      body:payload ? JSON.stringify({operationId,schemaVersion:1,deviceId,payload}) : undefined,
    });
    const json = await result.json() as CommandResponse<T>;
    if (auth.currentUser !== account || !json.code) throw new Error('Response unavailable');
    return json;
  } finally {clearTimeout(timer);}
}
