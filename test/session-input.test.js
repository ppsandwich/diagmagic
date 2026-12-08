import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionInput } from '../src/session-input.js';
import { chromium } from 'playwright-core';
import { AppleSession, closeBrowser } from '../src/apple.js';

const endpoint='https://diagnostics.apple.com/dc/data/whoami';
test('Chrome multiline cURL imports cookies without replaying request headers or body',()=>{
  const input=`curl '${endpoint}' \\\n -H 'accept: application/json' \\\n -b 'session=abc==; another=xyz' \\\n -H 'X-CSRF-Token: ignored' \\\n --data-raw '{"body":{},"accessToken":"ignored"}'`;
  const parsed=sessionInput(input);
  assert.equal(parsed.url,'https://diagnostics.apple.com/');
  assert.deepEqual(parsed.cookies.map(({name,value})=>({name,value})),[{name:'session',value:'abc=='},{name:'another',value:'xyz'}]);
  assert.ok(parsed.cookies.every(c=>c.url==='https://diagnostics.apple.com/'&&c.httpOnly&&c.secure));
  assert.equal(JSON.stringify(parsed).includes('ignored'),false);
});
test('Cookie header form, double quotes and Windows CRLF continuations are supported',()=>{
  assert.equal(sessionInput(`curl "${endpoint}" -H "Cookie: session=abc"`).cookies[0].value,'abc');
  assert.equal(sessionInput(`curl '${endpoint}' \\\r\n -b 'session=abc'`).cookies[0].value,'abc');
});
test('rejects unrelated origins, credential requests, missing cookies and appended commands',()=>{
  for(const input of [
    `curl 'https://evil.example/dc/data/whoami' -b 'session=abc'`,
    `curl 'https://idmsa.apple.com/appleauth/auth/signin' -b 'session=abc'`,
    `curl 'https://user:pass@diagnostics.apple.com/dc/data/whoami' -b 'session=abc'`,
    `curl '${endpoint}'`,
    `curl '${endpoint}' -b 'session=abc' -b 'session=def'`,
    `curl '${endpoint}' -b 'session=abc' ; touch /tmp/not-executed`,
    `curl '${endpoint}' -b '/tmp/cookies'`,
    `curl '${endpoint}' --url 'https://evil.example/' -b 'session=abc'`,
    `curl '${endpoint}' -b 'session=abc; session=def'`,
    `curl '${endpoint}' -b 'session=abc`,
  ])assert.throws(()=>sessionInput(input));
  assert.throws(()=>sessionInput('https://diagnostics.apple.com/'),/contains no session token/);
});
test('connection seeds only Diagnostics cookies and verifies identity before accepting',async()=>{
  const original=chromium.launch;const calls=[];
  const page={setDefaultTimeout(){},async goto(url){calls.push(['goto',url]);},async waitForURL(){},async evaluate(fn,args){calls.push(['verify',args.endpoint]);return {status:200,data:{success:true,body:{user:{personId:'test-user'},csrfToken:'test-csrf'}}};}};
  chromium.launch=async()=>({async newContext(){return {async addCookies(cookies){calls.push(['cookies',cookies]);},async newPage(){return page;},async close(){}};},async close(){}});
  try{
    const session=await AppleSession.connect(`curl '${endpoint}' -b 'session=example'`);
    assert.equal(calls[0][0],'cookies');assert.equal(calls[1][1],'https://diagnostics.apple.com/');assert.deepEqual(calls[2],['verify','whoami']);
    assert.equal(session.auth.csrf,'test-csrf');await session.close();
  }finally{await closeBrowser();chromium.launch=original;}
});
