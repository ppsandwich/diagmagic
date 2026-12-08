import test from 'node:test';
import assert from 'node:assert/strict';
import { sealSession, openSession } from '../src/session-token.js';
const origin='https://diagnostics.example',cookies=[{name:'session',value:'private-value'}];
test('encrypted session tokens survive instances but reject expiry, tampering and other origins',()=>{
  process.env.SESSION_ENCRYPTION_KEY='ab'.repeat(32);
  const sealed=sealSession(cookies,origin,1000);
  assert.deepEqual(openSession(sealed.sessionToken,origin,1001),cookies);
  assert.equal(Buffer.from(sealed.sessionToken,'base64url').includes(Buffer.from('private-value')),false);
  assert.throws(()=>openSession(sealed.sessionToken,origin,sealed.expiresAt),e=>e.status===401);
  assert.throws(()=>openSession(sealed.sessionToken,'https://other.example',1001));
  const bytes=Buffer.from(sealed.sessionToken,'base64url');bytes[30]^=1;
  assert.throws(()=>openSession(bytes.toString('base64url'),origin,1001));
  process.env.SESSION_ENCRYPTION_KEY='cd'.repeat(32);
  assert.throws(()=>openSession(sealed.sessionToken,origin,1001));
});
test('hosted configuration fails closed without an encryption key',()=>{
  process.env.VERCEL='1';delete process.env.SESSION_ENCRYPTION_KEY;
  try{assert.throws(()=>sealSession(cookies,origin),e=>e.code==='CONFIGURATION');}
  finally{delete process.env.VERCEL;}
});
