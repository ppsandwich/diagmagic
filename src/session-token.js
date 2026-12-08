import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { AppError } from './core.js';
const TTL=30*60_000;
let localKey;
function key(){
  const value=process.env.SESSION_ENCRYPTION_KEY;
  if(value&&/^[a-f0-9]{64}$/i.test(value))return Buffer.from(value,'hex');
  if(value||process.env.VERCEL)throw new AppError('CONFIGURATION','Set SESSION_ENCRYPTION_KEY to a random 64-character hexadecimal value in the deployment environment.',503);
  return localKey ||= randomBytes(32);
}
export function sealSession(cookies,audience,now=Date.now(),service='diagnostics'){
  const expiresAt=now+TTL;
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv);
  cipher.setAAD(Buffer.from(`${service}-session-v1`));
  const encrypted=Buffer.concat([cipher.update(JSON.stringify({cookies,audience,expiresAt}),'utf8'),cipher.final()]);
  const token=Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url');
  if(token.length>128_000)throw new AppError('SESSION_SIZE','This Apple session is too large to transfer. Sign in again and copy a fresh request.',422);
  return {sessionToken:token,expiresAt};
}
export function openSession(token,audience,now=Date.now(),service='diagnostics'){
  const encryptionKey=key();
  try{
    if(typeof token!=='string'||token.length>128_000||!/^[A-Za-z0-9_-]+$/.test(token))throw Error();
    const bytes=Buffer.from(token,'base64url');if(bytes.length<29||bytes.toString('base64url')!==token)throw Error();
    const decipher=createDecipheriv('aes-256-gcm',encryptionKey,bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(`${service}-session-v1`));decipher.setAuthTag(bytes.subarray(12,28));
    const payload=JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString());
    if(payload.audience!==audience||!Number.isFinite(payload.expiresAt)||payload.expiresAt<=now||!Array.isArray(payload.cookies))throw Error();
    return payload.cookies;
  }catch{throw new AppError('SESSION_EXPIRED',`Your session has expired or is no longer valid. Reconnect with a fresh ${service==='gsx'?'GSX':'Diagnostics'} request.`,401);}
}
