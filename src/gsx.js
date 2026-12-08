import { getBrowser } from './browser.js';
import { AppError, launchUrl } from './core.js';
import { sessionInput } from './session-input.js';
import { findMyFromEligibility } from './find-my.js';

const ORIGIN='https://gsx2.apple.com';
const expired=()=>new AppError('SESSION_EXPIRED','Your GSX session could not be verified. Sign in to GSX and copy a fresh launch request.',401);

export class GsxSession {
  static async connect(value){return this.restore(sessionInput(value,'gsx').cookies);}
  static async restore(cookies){
    const browser=await getBrowser();
    const context=await browser.newContext({locale:'en-US',timezoneId:'Australia/Melbourne'});
    const session=new GsxSession(context);
    try{await context.addCookies(cookies);await session.identity();return session;}
    catch(error){await context.close();throw error;}
  }
  constructor(context){this.context=context;this.headers={Accept:'application/json'};}
  async cookies(){return this.context.cookies(ORIGIN+'/');}
  async close(){await this.context.close();}
  async request(path,body){
    // Only observed read operations and the Diagnostics session hand-off are
    // allowed. Never replay the pasted body or submit a repair mutation.
    if(!['/api/launch','/api/repair/product/details','/api/product/eligibility','/api/diagnostics/console-url'].includes(path))
      throw new AppError('GSX_ENDPOINT','Unsupported GSX lookup.',400);
    let response;
    try{
      response=await this.context.request.fetch(ORIGIN+path,{
        method:body===undefined?'GET':'POST',headers:this.headers,
        ...(body===undefined?{}:{data:body}),timeout:30_000,maxRedirects:0
      });
      const status=response.status();
      if([301,302,303,307,308,401].includes(status))throw expired();
      if(status===403)throw new AppError('GSX_ACCESS','GSX denied this lookup. Check your account access or reconnect with a fresh GSX request.',403);
      if(status===429)throw new AppError('RATE_LIMIT','GSX is limiting requests. Wait before checking the remaining devices.',429);
      if(!response.headers()['content-type']?.includes('json'))throw expired();
      if(status!==200)throw new AppError('GSX_RESPONSE','GSX could not complete this device lookup. Try it again later.',502);
      const data=await response.json();
      if(!data || typeof data!=='object' || Array.isArray(data) || data.errors)
        throw new AppError('GSX_RESPONSE','GSX declined this device lookup. Check the serial number and your account access.',502);
      return data;
    }catch(error){
      if(error instanceof AppError)throw error;
      throw new AppError('GSX_CONNECTION','The GSX request could not finish. Check your connection and try again.',502);
    }finally{if(response)await response.dispose();}
  }
  async identity(){
    const user=await this.request('/api/launch');
    if(!user.dsPersonId || !user.soldTo?.id || !user.soldTo?.shipTo?.id || !user.serviceVersion)throw expired();
    this.headers={Accept:'application/json','Content-Type':'application/json',
      'X-Apple-Client-Locale':'en-US','X-Apple-Client-Timezone':'Australia/Melbourne',
      'X-Apple-Service-Version':String(user.serviceVersion),
      'X-Apple-SoldTo':String(user.soldTo.id),'X-Apple-ShipTo':String(user.soldTo.shipTo.id)};
  }
  async diagnosticsLaunchUrl(){
    // Matches GSX's getBaseDiagnosticsUrl flow. This creates a console session,
    // without a serial number, repair or device diagnostic test request.
    const data=await this.request('/api/diagnostics/console-url',{diagnosticAction:'initiate'});
    // Validate before navigating: never follow an arbitrary upstream URL.
    try{return launchUrl(data.astAuthURL);}
    catch{throw new AppError('DIAGNOSTICS_HANDOFF','GSX did not return a usable Diagnostics launch link.',502);}
  }
  async lookup(serial){
    const payload={device:{id:serial}};
    const details=await this.request('/api/repair/product/details',payload);
    if(details.device?.identifiers?.serial?.toUpperCase()!==serial)
      throw new AppError('GSX_DEVICE_MISMATCH','GSX did not return this serial number. No Find My status was inferred.',502);
    const eligibility=await this.request('/api/product/eligibility',payload);
    return {serial,...findMyFromEligibility(eligibility),checkedAt:new Date().toISOString(),source:'GSX eligibility'};
  }
}
