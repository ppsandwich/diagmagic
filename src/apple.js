import { getBrowser } from './browser.js';
export { closeBrowser } from './browser.js';
import { AppError, validateReport, reportDate, filename } from './core.js';
import { sessionInput } from './session-input.js';
import { batteryFromDetails } from './battery.js';
import { diagnosticNotesFromDetails } from './diagnostic-notes.js';
import { EXTERNAL_HISTORY_QUERY, externalHistoryPage } from './external-history.js';
import { startMri } from './mri.js';

export class AppleSession {
  static async connect(value) {
    return this.open(sessionInput(value));
  }
  static async restore(cookies){
    return this.open({url:'https://diagnostics.apple.com/',cookies});
  }
  static async open({url,cookies}) {
    const browser=await getBrowser();
    const context = await browser.newContext({ locale:'en-AU', timezoneId:'Australia/Melbourne', colorScheme:'light', viewport:{width:1280,height:1000} });
    const session = new AppleSession(context);
    try {
      if(cookies.length)await context.addCookies(cookies);
      session.page = await context.newPage();
      session.page.setDefaultTimeout(45_000);
      await session.page.goto(url, { waitUntil:'domcontentloaded', timeout:45_000 });
      await session.page.waitForURL(u => u.origin === 'https://diagnostics.apple.com' && !u.pathname.includes('clientlogin'), {timeout:30_000});
      await session.identity();
      return session;
    } catch (error) {
      await context.close();
      if (error instanceof AppError) throw error;
      throw new AppError('SESSION_EXPIRED', 'The Diagnostics session could not be established. Sign in again and copy a fresh Diagnostics request.', 401);
    }
  }
  constructor(context) { this.context = context; }
  async startMri(serial) { return startMri(this,serial); }
  async mriGraphql(endpoint,operationName,query,variables,retry=true) {
    const response=await this.page.evaluate(async({endpoint,operationName,query,variables,auth})=>{
      if(location.origin!=='https://diagnostics.apple.com')return {status:401};
      const r=await fetch('/dc/data/graphql?OpName='+endpoint,{
        method:'POST',signal:AbortSignal.timeout(30_000),
        headers:{'Content-Type':'application/json','X-CSRF-Token':auth.csrf},
        body:JSON.stringify({operationName,query,variables})
      });
      if(!r.headers.get('content-type')?.includes('json'))return {status:r.ok?401:r.status};
      return {status:r.status,data:await r.json()};
    },{endpoint,operationName,query,variables,auth:this.auth});
    if(response.status===406 && retry){await this.identity();return this.mriGraphql(endpoint,operationName,query,variables,false);}
    if([401,403,406].includes(response.status))throw new AppError('SESSION_EXPIRED','Your Diagnostics session expired. Reconnect before submitting more MRI requests.',401);
    if(response.status===429)throw new AppError('RATE_LIMIT','Apple is limiting requests. Wait before submitting more MRI requests.',429);
    if(response.status!==200 || !response.data?.data || response.data.errors?.length)
      throw new AppError('APPLE_RESPONSE','AST could not process the MRI request.',502);
    return response.data.data;
  }
  async cookies(){return this.context.cookies('https://diagnostics.apple.com/');}
  async close() { await this.context.close(); }
  async identity() {
    const identity = await this.post('whoami', {}, false);
    if (!identity?.user?.personId || !identity.csrfToken) throw new AppError('SESSION_EXPIRED', 'Reconnect using a fresh authenticated Diagnostics request or GSX launch link.', 401);
    this.auth = { accessToken:identity.user.personId, csrf:identity.csrfToken };
  }
  async post(endpoint, body, authenticated = true, retry = true) {
    const response = await this.page.evaluate(async ({endpoint,body,auth}) => {
      if (location.origin !== 'https://diagnostics.apple.com') return {status:401};
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30_000);
      try {
        const r = await fetch('/dc/data/' + endpoint, { method:'POST', signal:controller.signal,
          headers:{'Content-Type':'application/json', ...(auth ? {'X-CSRF-Token':auth.csrf} : {})},
          body:JSON.stringify({accessToken:auth?.accessToken,userAgent:navigator.userAgent,body}) });
        const contentType = r.headers.get('content-type') || '';
        if (!contentType.includes('json')) return {status:r.ok ? 401 : r.status};
        return {status:r.status, data:await r.json()};
      } finally { clearTimeout(timeout); }
    }, {endpoint,body,auth:authenticated ? this.auth : null});
    if (response.status === 406 && authenticated && retry) { await this.identity(); return this.post(endpoint,body,true,false); }
    if ([401,403,406].includes(response.status)) throw new AppError('SESSION_EXPIRED','Your Diagnostics session has expired. Sign in again and copy a fresh Diagnostics request.',401);
    if (response.status === 429) throw new AppError('RATE_LIMIT','Apple is limiting requests. Wait before trying the batch again.',429);
    if (response.status !== 200 || !response.data || typeof response.data.success !== 'boolean')
      throw new AppError('APPLE_RESPONSE','Apple could not return the requested data. Try again later.',502);
    // A failed request is not evidence that a report does not exist.
    if (!response.data.success) throw new AppError('APPLE_RESPONSE','Apple declined the report request. No older report was substituted.',502);
    if (response.data.csrfToken && this.auth) this.auth.csrf = String(response.data.csrfToken);
    return response.data.body;
  }
  async history(serial) {
    const summaries=new Map((await this.serviceHistory(serial)).map(row=>[String(row.sessionSuiteId),row]));
    for(const row of await this.externalHistory(serial))summaries.set(String(row.sessionSuiteId),row);
    if(summaries.size>1000)throw new AppError('HISTORY_LIMIT','This device has more than 1,000 diagnostic sessions. The latest Customer report could not be safely confirmed.',422);
    return [...summaries.values()];
  }
  async externalHistory(serial) {
    // Use Apple's configured external channels, including on-device diagnostics
    // (odd), with the same fallback as the Diagnostics interface.
    const configured=await this.page.evaluate(()=>window.getClientConfiguration?.externalChannelIDs ?? 'wbd,odd');
    if(typeof configured!=='string' || !configured.trim())
      throw new AppError('HISTORY_SCHEMA','Apple’s external diagnostic channels could not be read.',502);
    const channels=[...new Set(configured.split(',').map(value=>value.trim().toLowerCase()).filter(Boolean))];
    const summaries=new Map();
    let timestamp=Date.now()+1000;
    for(let page=0;page<20;page++){
      const {rows,canLoadMore}=externalHistoryPage(await this.externalHistoryRequest(serial,timestamp,channels),serial);
      for(const row of rows)summaries.set(row.sessionSuiteId,row);
      if(!canLoadMore)return [...summaries.values()];
      const oldest=Math.min(...rows.map(row=>row.timeCreated));
      if(!rows.length || oldest>=timestamp)
        throw new AppError('HISTORY_INCOMPLETE','Apple’s external history could not be fully read. The latest report was not assumed.',502);
      timestamp=oldest-1;
    }
    throw new AppError('HISTORY_LIMIT','This device has more than 1,000 external diagnostic sessions. The latest Customer report could not be safely confirmed.',422);
  }
  async externalHistoryRequest(serial,timestamp,channels,retry=true) {
    const response=await this.page.evaluate(async({auth,query,variables})=>{
      if(location.origin!=='https://diagnostics.apple.com')return {status:401};
      const r=await fetch('/dc/data/graphql?OpName=get-session-suite-status-summaries-for-device',{
        method:'POST',signal:AbortSignal.timeout(30_000),
        headers:{'Content-Type':'application/json','X-CSRF-Token':auth.csrf},
        body:JSON.stringify({operationName:'GetSessionSuiteStatusSummariesForDevice',query,variables})
      });
      if(!r.headers.get('content-type')?.includes('json'))return {status:r.ok?401:r.status};
      return {status:r.status,data:await r.json()};
    },{auth:this.auth,query:EXTERNAL_HISTORY_QUERY,variables:{serialNumber:serial,startTime:String(timestamp),pageSize:51,filterValues:channels}});
    if(response.status===406 && retry){await this.identity();return this.externalHistoryRequest(serial,timestamp,channels,false);}
    if([401,403,406].includes(response.status))throw new AppError('SESSION_EXPIRED','Your Diagnostics session has expired. Reconnect to GSX and try again.',401);
    if(response.status===429)throw new AppError('RATE_LIMIT','Apple is limiting requests. Wait before trying the batch again.',429);
    if(response.status!==200 || !response.data?.data || response.data.errors?.length)
      throw new AppError('APPLE_RESPONSE','Apple could not return external diagnostic history. No older report was substituted.',502);
    return response.data.data;
  }
  async serviceHistory(serial) {
    let timestamp = Date.now() + 1000;
    const summaries = new Map();
    for (let page = 0; page < 20; page++) {
      const body = await this.post('get-session-suite-status-summaries-for-device', {serialNumber:serial,otherObject:{timestamp,resultSize:50}});
      if (!Array.isArray(body?.sessionSuiteStatusSummaries) || typeof body.canLoadMore !== 'boolean')
        throw new AppError('HISTORY_SCHEMA','Apple’s diagnostic history format has changed. The latest report could not be confirmed.',502);
      const rows = body.sessionSuiteStatusSummaries;
      for (const row of rows) {
        if (!row.sessionSuiteId || !Number.isFinite(row.timeCreated)) throw new AppError('HISTORY_SCHEMA','A diagnostic session has no usable identifier or date.',502);
        summaries.set(String(row.sessionSuiteId),row);
      }
      if (!body.canLoadMore) return [...summaries.values()];
      const oldest = Math.min(...rows.map(r => r.timeCreated));
      if (!rows.length || oldest >= timestamp) throw new AppError('HISTORY_INCOMPLETE','Apple’s history could not be fully read. The latest report was not assumed.',502);
      timestamp = oldest - 1;
    }
    throw new AppError('HISTORY_LIMIT','This device has more than 1,000 diagnostic sessions. The latest Customer report could not be safely confirmed.',422);
  }
  async latest(serial, cancelled = () => false) {
    await this.identity();
    const history = await this.history(serial);
    // A Customer report can aggregate categories. Compare the actual report dates,
    // not just the suite ID or modification time, across the complete history.
    const eligibleStates = ['PASSED','PASS','FAILED','FAIL','WARNING','COMPLETE','COMPLETED','ARCHIVED'];
    const unfinishedStates = ['NONE','ACTIVE','RUNNING','PENDING','CANCELED','CANCELLED','QUEUED','REBOOTING','SKIPPED','ERRORED','EXPIRED'];
    const eligible = history.filter(s => eligibleStates.includes(s.sessionSuiteState))
      .sort((a,b) => b.timeCreated-a.timeCreated);
    const unknown = history.find(s => ![...eligibleStates,...unfinishedStates].includes(s.sessionSuiteState));
    if (unknown) throw new AppError('HISTORY_SCHEMA','Apple returned an unrecognised session state. The latest report could not be confirmed.',502);
    let latest;
    for (const suite of eligible) {
      if (cancelled()) throw new AppError('CANCELLED','Cancelled before this report was exported.');
      const body = await this.post('get-customer-friendly-report-data',{serialNumber:serial,sessionSuiteId:String(suite.sessionSuiteId)});
      if (body == null) continue; // Successful empty response: no Customer report for this suite.
      validateReport(body,serial);
      if (!latest || body.results.date > latest.body.results.date) latest = {body,suite};
    }
    if (!latest) throw new AppError('NO_REPORT','No completed Customer diagnostic report was found for this device.',404);
    if (cancelled()) throw new AppError('CANCELLED','Cancelled before this report was exported.');
    const {suite} = latest;
    const details = await this.post('get-session-suite-details',{
      serialNumber:serial,sessionId:suite.sessionId,sessionSuiteId:String(suite.sessionSuiteId),otherObject:{}
    });
    const battery = batteryFromDetails(details,serial,suite);
    const strings = await this.page.evaluate(() => window.getLocalizedStringData || {});
    const diagnosticNotes = diagnosticNotesFromDetails(details,serial,strings);
    return {...await this.render(serial,latest),...battery,diagnosticNotes};
  }
  async render(serial,{body,suite}) {
    const page = await this.context.newPage();
    page.setDefaultTimeout(45_000);
    try {
      const url = new URL('https://diagnostics.apple.com/');
      url.search = new URLSearchParams({serialNumber:serial,sessionSuiteId:String(suite.sessionSuiteId),page:'report'}).toString();
      const reportResponse = page.waitForResponse(r => r.url().includes('/dc/data/get-customer-friendly-report-data'),{timeout:45_000}).catch(()=>null);
      await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:45_000});
      const response = await reportResponse;
      if (!response || response.status() !== 200) throw new AppError('RENDER_FAILED','Apple’s Customer report did not load for PDF export.',502);
      const payload = await response.json();
      if (!payload.success) throw new AppError('RENDER_FAILED','Apple’s Customer report did not load for PDF export.',502);
      validateReport(payload.body,serial);
      if (payload.body.results.date !== body.results.date) throw new AppError('REPORT_CHANGED','The report changed while exporting. Run this serial number again.',409);
      await page.locator('.device-info').waitFor();
      await page.locator('.results').waitFor();
      const extracted = await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.querySelectorAll('.device-info img, .results img')].map(img => img.decode().catch(() => {})));
        return {
          serial:document.querySelector('.device-info h2')?.textContent.trim(),
          parts:[...document.querySelectorAll('.results .no-issues .categories > li')].map(li => ({name:li.textContent.trim(),outcome:'PASS',sourceStatus:'NO_ISSUES',details:''})).concat(
            [...document.querySelectorAll('.results .issues .categories > li')].map(li => ({name:li.querySelector('h2')?.textContent.trim(),outcome:'FAIL',sourceStatus:'ISSUES_FOUND',details:li.querySelector('p')?.textContent.trim() || ''})))
        };
      });
      if (extracted.serial !== serial || extracted.parts.length !== body.results.categoryListWithNoIssues.length + body.results.categoryAndIssues.length || extracted.parts.some(p => !p.name))
        throw new AppError('RENDER_SCHEMA','The displayed report could not be matched to its source data. No PDF was exported.',502);
      // Print Apple's rendered Customer report; only remove the surrounding console.
      await page.emulateMedia({media:'screen'});
      await page.addStyleTag({content:'#bottom-toolbar, [id^="bottom-toolbar-"], nav, [role="toolbar"] {display:none!important} @page {size:A4; margin:12mm} .results li {break-inside:avoid}'});
      const pdf = await page.pdf({format:'A4',printBackground:true,preferCSSPageSize:true,displayHeaderFooter:false});
      return {serial,status:'complete',date:reportDate(body.results.date),timestamp:new Date(body.results.date).toISOString(),suiteId:String(suite.sessionSuiteId),
        parts:extracted.parts,filename:filename(serial,body.results.date),pdf};
    } finally { await page.close(); }
  }
}
