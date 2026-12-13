import { AppleSession } from './apple.js';
import { GsxSession } from './gsx.js';
import { AppError, normaliseSerials, publicError } from './core.js';
import { openSession, sealSession } from './session-token.js';
export const securityHeaders={
  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
};
const MAX_BODY=1_100_000,MAX_RESPONSE=4_000_000;
function originFor(req){
  const allowed=[];
  // This app's production custom domain is not included in VERCEL_URL.
  if(process.env.VERCEL)allowed.push('https://diagmagic.sandwich.codes');
  if(process.env.APP_ORIGIN)allowed.push(process.env.APP_ORIGIN.replace(/\/$/,''));
  if(process.env.VERCEL_URL)allowed.push(`https://${process.env.VERCEL_URL}`);
  if(!process.env.VERCEL){const port=process.env.PORT||'4317';allowed.push(`http://127.0.0.1:${port}`,`http://localhost:${port}`);}
  const origin=req.headers.origin;
  if(!allowed.includes(origin)||new URL(origin).host!==req.headers.host||req.headers['x-diagnostics-request']!=='diagnostics-desk')
    throw new AppError('ORIGIN','Open the app at its configured address and try again.',403);
  return origin;
}
async function readBody(req){
  if(!req.headers['content-type']?.startsWith('application/json'))throw new AppError('CONTENT_TYPE','Send JSON data.',415);
  let data=req.body;
  if(data===undefined){
    const chunks=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>MAX_BODY)throw new AppError('INPUT_LIMIT','This request is too large.',413);chunks.push(chunk);}
    data=Buffer.concat(chunks).toString();
  }
  if(Buffer.isBuffer(data))data=data.toString();
  if(Buffer.byteLength(typeof data==='string'?data:JSON.stringify(data))>MAX_BODY)throw new AppError('INPUT_LIMIT','This request is too large.',413);
  try{if(typeof data==='string')data=JSON.parse(data);if(!data||Array.isArray(data)||typeof data!=='object')throw Error();return data;}
  catch{throw new AppError('JSON_INVALID','The request could not be read.');}
}
// Complete each device inside its request. Close its context on success,
// failure or timeout; no background job relies on a warm function instance.
export async function withSession(open,work,timeoutMs=240_000){
  let driver,timedOut=false,timer;
  const operation=(async()=>{
    try{driver=await open();if(timedOut)throw new AppError('REPORT_TIMEOUT','This device took too long. Try it again separately.',504);return await work(driver,()=>timedOut);}
    finally{if(driver)await driver.close().catch(()=>{});}
  })();
  const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{timedOut=true;if(driver)void driver.close().catch(()=>{});reject(new AppError('REPORT_TIMEOUT','This device took too long to process. Try it again separately.',504));},timeoutMs);});
  try{return await Promise.race([operation,timeout]);}finally{clearTimeout(timer);}
}
export function createHandler(Driver=AppleSession,GsxDriver=GsxSession){
  return async(req,res)=>{
    for(const [key,value] of Object.entries(securityHeaders))res.setHeader(key,value);
    try{
      if(req.method!=='POST')throw new AppError('METHOD','Use POST for this endpoint.',405);
      const origin=originFor(req),url=new URL(req.url,origin);
      const route=url.pathname==='/api/index'?url.searchParams.get('route'):url.pathname.replace(/^\/api\//,'');
      if(!['connect-all','connect','report','gsx-connect','find-my','mri-start'].includes(route))throw new AppError('NOT_FOUND','This endpoint was not found.',404);
      const body=await readBody(req);let result;
      const gsx=['gsx-connect','find-my'].includes(route),service=gsx?'gsx':'diagnostics';
      const SelectedDriver=gsx?GsxDriver:Driver;
      const seal=cookies=>sealSession(cookies,origin,Date.now(),service);
      if(route==='connect-all'){
        // Validate configuration before opening Apple. A failed Diagnostics
        // hand-off must not discard an otherwise usable GSX connection.
        seal([]);
        result=await withSession(()=>GsxDriver.connect(body.credential),async driver=>{
          let diagnostics;
          try{
            const launch=await driver.diagnosticsLaunchUrl();
            diagnostics=await withSession(()=>Driver.connect(launch),async session=>({connected:true,...sealSession(await session.cookies(),origin)}),120_000);
          }catch{
            diagnostics={connected:false,error:{code:'DIAGNOSTICS_HANDOFF',message:'GSX is connected for Find My, but Diagnostics could not connect automatically. Use a fresh Diagnostics request or launch link below.'}};
          }
          const gsx={connected:true,...sealSession(await driver.cookies(),origin,Date.now(),'gsx')};
          return {gsx,diagnostics};
        });
      }else if(route==='connect'||route==='gsx-connect'){
        seal([]);
        result=await withSession(()=>SelectedDriver.connect(body.credential),async driver=>({connected:true,...seal(await driver.cookies())}));
      }else{
        const cookies=openSession(body.sessionToken,origin,Date.now(),service);
        if(typeof body.serial!=='string')throw new AppError('INVALID_SERIAL','Provide one serial number.');
        const {serials}=normaliseSerials([body.serial]);
        result=await withSession(()=>SelectedDriver.restore(cookies),async(driver,cancelled)=>{
          if(gsx)return {result:await driver.lookup(serials[0]),...seal(await driver.cookies())};
          if(route==='mri-start')return {run:await driver.startMri(serials[0]),...seal(await driver.cookies())};
          const {pdf,...report}=await driver.latest(serials[0],cancelled);
          return {report:{...report,pdfBase64:pdf.toString('base64')},...seal(await driver.cookies())};
        }).catch(error=>{
          if(route==='mri-start' && (error.code==='REPORT_TIMEOUT' || !(error instanceof AppError)))
            throw new AppError('MRI_START_UNCONFIRMED','The MRI request could not finish. AST may have accepted it; check AST before starting another run.',502);
          throw error;
        });
      }
      const encoded=JSON.stringify(result);
      if(Buffer.byteLength(encoded)>MAX_RESPONSE)throw new AppError('PDF_TOO_LARGE','This report exceeds the download limit. Export it directly from Apple Diagnostics.',422);
      res.writeHead(200,{'Content-Type':'application/json'});res.end(encoded);
    }catch(error){res.writeHead(error instanceof AppError?error.status:500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:publicError(error)}));}
  };
}
