import * as Crypto from 'expo-crypto';
import { type AssignmentRecord, parsePresentationEnvelope, OUTCOME_CODES } from '@kwik/contracts';
import { OfflineQueueRepository } from '../offline/queue';
import { AccountDrainCoordinator, type BatchUploadOutcome } from '../offline/drain';
import { openProtectedNativeDatabase } from '../offline/sqlite-native';
import { request } from './api';
import { auth } from './firebase';

let database:Promise<OfflineQueueRepository>|undefined;
export function protectedQueue() {
  database ??= openProtectedNativeDatabase().then(db=>{
    if (!db.isEncrypted()) throw new Error('Encrypted storage unavailable');
    return new OfflineQueueRepository(db);
  }).catch(error=>{database=undefined;throw error;});
  return database;
}
const workers = new Map<string,AccountDrainCoordinator>();
export async function flush(uid:string) {
  const repo = await protectedQueue();
  if (auth.currentUser?.uid!==uid) return;
  let worker = workers.get(uid);
  if (!worker) {
    worker = new AccountDrainCoordinator(repo,async (assignmentId,items)=>{
      if (auth.currentUser?.uid!==uid) throw new Error();
      const r = await request<{outcomes:BatchUploadOutcome[]}>('uploadCapture',{assignmentId,items});
      if(!r.ok || !r.data) throw new Error();
      return r.data.outcomes.map(item=>({...item,retryable:item.retryable || item.code===OUTCOME_CODES.PROVIDER_ERROR || item.code===OUTCOME_CODES.SCANNING_PAUSED}));
    });
    workers.set(uid,worker);
  }
  await worker.drainOnce({accountUid:uid,workerId:Crypto.randomUUID(),nowMs:Date.now()});
}

export type Handshake = {assignment:AssignmentRecord;sessionId:string;localMs:number;serverMs:number;monotonic:number};
export async function readiness(h:Handshake) {
  const {assignment:a}=h;
  const nowMs=Date.now();
  const drift = Math.abs(nowMs-h.localMs-(performance.now()-h.monotonic));
  if (!a.offlineAllowed || a.rehearsal || a.status!=='active' || !a.sessionIds.includes(h.sessionId) ||
      auth.currentUser?.uid!==a.operatorUid || h.serverMs+nowMs-h.localMs<a.startsAtMs || h.serverMs+nowMs-h.localMs>=a.endsAtMs ||
      drift>60000 || nowMs-h.localMs>6*3600000) throw new Error('Check shift and clock online');
  const repo=await protectedQueue();
  const result = await repo.runGateReadinessCheck({
    accountUid:a.operatorUid,eventId:a.eventId,assignmentId:a.assignmentId,
    assignmentExpiresAtMs:a.endsAtMs,lastServerHandshakeMs:h.serverMs,policyVersion:a.policyVersion,
    offlineMode:a.offlineMode,estimatedClockDriftMs:drift,clockUncertain:drift>60000,nowMs,
  });
  if (!result.ready || result.warnings.length) throw new Error('Gate check failed');
  return repo;
}
export async function capture(h:Handshake,data:string,operationId:string) {
  const parsed=parsePresentationEnvelope(data);
  if (!parsed.ok || parsed.mode!=='offline') return {code:OUTCOME_CODES.INVALID_CODE,message:'Only prepared offline passes can be saved. Visit the desk.'};
  const a=h.assignment;
  const nowMs=Date.now();
  const offset=h.serverMs-h.localMs;
  const repo=await readiness(h);
  const localDedupTag=await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,[a.deviceId,h.sessionId,'entry',data].join('|'));
  if(auth.currentUser?.uid!==a.operatorUid) throw new Error('Operator changed');
  const result=await repo.enqueueCapture({
    operationId,accountUid:a.operatorUid,deviceId:a.deviceId,assignmentId:a.assignmentId,eventId:a.eventId,
    sessionId:h.sessionId,gateId:a.gateId,action:'entry',qrPayload:data,localDedupTag,claimedCapturedAtMs:nowMs+offset,
    monotonicSeq:Math.floor(performance.now()),lastServerOffsetMs:offset,clockUncertain:false,policyVersion:a.policyVersion,nowMs,
  });
  return result.saved ? {code:OUTCOME_CODES.SAVED_OFFLINE,message:'Saved on this phone. Final attendance needs server review.'}
    : {code:OUTCOME_CODES.CONFLICT,message:'This device already recorded the code. No second capture.'};
}
