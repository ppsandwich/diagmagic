import { AppError } from './core.js';

// These operations and fields match the AST console's device/suite selection
// flow. The suite ID comes from this device's catalogue, never a fixed model ID.
export const MRI_SUITES_QUERY = `query GetTestSuitesForDevice($sessionId: String, $serialNumber: String) {
  ListTestSuites13(sessionId: $sessionId, serialNumber: $serialNumber) {
    TestSuite { id enabled category groups type }
    Status
  }
}`;
export const MRI_CAN_START_QUERY = `query CanStartTestSuite($sessionId: String) {
  CanStartTestSuite32(sessionId: $sessionId) { CanUpdate }
}`;
export const MRI_START_QUERY = `query StartTestSuite($subscriber: String, $sessionId: String, $serialNumber: String, $type: String, $testQueue: [TestQueueInput], $isQueuingEnabled: Boolean!, $config: ConfigInput) {
  SelectTestSuite17(subscriber: $subscriber, sessionId: $sessionId, serialNumber: $serialNumber, type: $type, testQueue: $testQueue, config: $config) @skip(if: $isQueuingEnabled) {
    SUITE_RESULT_KEY RETRY initCheckStatus
  }
  AddToQueue82(subscriber: $subscriber, sessionId: $sessionId, serialNumber: $serialNumber, type: $type, testQueue: $testQueue, config: $config) @include(if: $isQueuingEnabled) {
    QUEUE_DETAILS { DC }
    dcSuiteSelectionMap
  }
}`;

const activeStates = new Set(['PENDING','QUEUED','RUNNING','REBOOTING']);
const terminalStates = new Set(['NONE','PASSED','PASS','FAILED','FAIL','WARNING','COMPLETE','COMPLETED','ARCHIVED','CANCELED','CANCELLED','SKIPPED','ERRORED','EXPIRED']);
const identifier=value=>typeof value==='string' && /^[A-Za-z0-9-]{1,100}$/.test(value);
const resultKey=value=>typeof value==='string' && /^\d{1,20}$/.test(value);
const schemaError=()=>new AppError('MRI_SCHEMA','Apple’s MRI session or test list could not be verified. No test was started.',502);
const unconfirmed=()=>new AppError('MRI_START_UNCONFIRMED','AST did not confirm the MRI launch. It may have accepted the request; check AST before starting another run.',502);

export function selectMriSuite(suites,strings) {
  if(!Array.isArray(suites) || !strings || typeof strings!=='object')throw schemaError();
  const names=new Set(['mac resource inspector','mobile resource inspector']);
  const matches=suites.filter(suite=>{
    const name=strings[`test-suite.${suite?.id}.name`];
    return typeof name==='string' && names.has(name.trim().replace(/\s+/g,' ').toLowerCase());
  });
  if(!matches.length)throw new AppError('MRI_UNAVAILABLE','AST does not offer MRI for this device and account.',422);
  if(matches.length!==1 || !/^\d+$/.test(matches[0].id) || !Number.isSafeInteger(Number(matches[0].id)))throw schemaError();
  return matches[0];
}

export function mriLaunchKey(data,serial,queuing) {
  if(queuing){
    const queue=data?.AddToQueue82;
    if(!queue?.dcSuiteSelectionMap || !Array.isArray(queue.QUEUE_DETAILS?.DC))throw unconfirmed();
    const keys=Object.entries(queue.dcSuiteSelectionMap).filter(([,value])=>value===serial).map(([key])=>key);
    if(keys.length!==1 || !resultKey(keys[0]) || !queue.QUEUE_DETAILS.DC.some(item=>item?.suiteResultsKey===keys[0]&&item.command==='SUITE_QUEUED'))throw unconfirmed();
    return keys[0];
  }
  const launch=data?.SelectTestSuite17;
  if(launch?.initCheckStatus==='FAIL')throw new AppError('MRI_REJECTED','AST declined MRI during its initial checks. Open the device in AST for details.',422);
  if(!launch || launch.RETRY===true || !resultKey(launch.SUITE_RESULT_KEY))throw unconfirmed();
  return launch.SUITE_RESULT_KEY;
}

function validateSession(session,serial) {
  if(session?.serialNumber!==serial || !identifier(session.sessionId) || session.sessionState!=='ACTIVE' ||
      typeof session.isQueuingEnabled!=='boolean' || !Array.isArray(session.uutDevices) ||
      !session.uutDevices.some(device=>device.serialNumber===serial))throw schemaError();
  return session;
}

export async function startMri(driver,serial) {
  // Enrolling in the console is allowed while the device is disconnected.
  // Neither this request, session takeover, nor the actual launch is retried automatically.
  let session;
  try {
    session=await driver.post('start-session-for-device',{serialNumber:serial,otherObject:{symptom:''}},true,false);
  } catch(error) {
    if(['SESSION_EXPIRED','RATE_LIMIT'].includes(error.code))throw error;
    throw new AppError('MRI_SESSION','The device session could not be opened in AST. No MRI was submitted.',502);
  }
  session=validateSession(session,serial);
  const owner=session.ownerPersonId==null?'':String(session.ownerPersonId);
  if(owner!==String(driver.auth.accessToken)){
    let taken;
    try {
      taken=await driver.post('take-ownership-of-session',{serialNumber:serial,sessionId:session.sessionId},true,false);
    } catch(error) {
      if(['SESSION_EXPIRED','RATE_LIMIT'].includes(error.code))throw error;
      throw new AppError('MRI_OWNERSHIP','Could not take over AST session owned by another technician.',409);
    }
    session=validateSession(taken,serial);
    const newOwner=session.ownerPersonId==null?'':String(session.ownerPersonId);
    if(newOwner!==String(driver.auth.accessToken))
      throw new AppError('MRI_OWNERSHIP','AST did not transfer session ownership to this technician.',409);
  }
  const {sessionId}=session;
  const catalogue=await driver.mriGraphql('get-testSuites-for-device','GetTestSuitesForDevice',MRI_SUITES_QUERY,{sessionId,serialNumber:serial});
  const strings=await driver.page.evaluate(()=>window.getLocalizedStringData || {});
  const suite=selectMriSuite(catalogue?.ListTestSuites13?.TestSuite,strings);
  const ready=(suiteId,alreadyQueued=false)=>({serial,status:'ready',sessionId,suiteId,alreadyQueued,
    requestedAt:new Date().toISOString(),message:alreadyQueued?'MRI is already queued or running in AST. No duplicate was started.':'AST accepted MRI. The device can connect to diagnostics when ready.'});
  const current=session.mostRecentSessionSuiteState;
  if(activeStates.has(current)){
    if(session.mostRecentSessionSuiteInCurrentSession===true && String(session.mostRecentTestSuite?.id)===suite.id && resultKey(session.mostRecentSessionSuiteId))
      return ready(session.mostRecentSessionSuiteId,true);
    throw new AppError('MRI_BUSY','Another diagnostic test is queued or running for this device. Check AST before starting MRI.',409);
  }
  if(current!=null && !terminalStates.has(current))throw schemaError();
  if(suite.enabled!==true)throw new AppError('MRI_UNAVAILABLE','MRI is currently disabled for this device in AST.',422);
  const permission=await driver.mriGraphql('can-start-test-suite','CanStartTestSuite',MRI_CAN_START_QUERY,{sessionId});
  if(permission?.CanStartTestSuite32?.CanUpdate!==true)
    throw new AppError('MRI_BUSY','AST is not accepting a new test for this session. Check the device in AST.',409);
  let data;
  try {
    data=await driver.mriGraphql('start-test-suite','StartTestSuite',MRI_START_QUERY,{
      sessionId,serialNumber:serial,subscriber:driver.auth.accessToken,type:'ASU',
      testQueue:[{serialNumber:serial,suiteId:Number(suite.id),timestamp:Date.now()}],
      isQueuingEnabled:session.isQueuingEnabled,config:{repair:'',stationId:'',siteId:'',scanConfiguration:''}
    },false);
  } catch(error) {
    if(['SESSION_EXPIRED','RATE_LIMIT'].includes(error.code))throw error;
    throw unconfirmed();
  }
  const suiteId=mriLaunchKey(data,serial,session.isQueuingEnabled);
  if(suiteId===session.mostRecentSessionSuiteId)throw unconfirmed();
  return ready(suiteId);
}
