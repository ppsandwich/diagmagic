import { AppError } from './core.js';

const schemaError=()=>new AppError('NOTES_SCHEMA','Apple’s individual diagnostic results or test names could not be read. No issue-free result was assumed.',502);
const severity=state=>({FAIL:'errors',FAILED:'errors',ERROR:'errors',ERRORED:'errors',WARN:'warnings',WARNING:'warnings'})[String(state).toUpperCase()];

// Apple localises names by product, with grouped products and {default}
// fallbacks. Match names case-insensitively, as the Diagnostics UI does.
function nameLookup(strings,productId){
  const labels=new Map(),priorities=new Map();
  for(const [key,value] of Object.entries(strings||{})){
    const match=key.match(/^(test\.prod|diagnostic-details-page\.(?:input|output)\.audio-test-name\.prod)([^.]+)\.(.+)$/i);
    if(!match || typeof value!=='string')continue;
    const products=match[2].replace(/^\{|\}$/g,'').split('|');
    const priority=products.includes(String(productId))?2:products.includes('default')?1:0;
    const name=(match[1]+'.'+match[3]).toLowerCase();
    if(priority && priority>(priorities.get(name)||0)){labels.set(name,value.trim());priorities.set(name,priority);}
  }
  return key=>labels.get(key.toLowerCase());
}

export function diagnosticNotesFromDetails(details,serial,strings){
  if(!Array.isArray(details?.sessionSuiteDetailsCategories))throw schemaError();
  const product=details.sessionSummary?.uutDevices?.find(device=>device.serialNumber===serial)?.device?.id;
  const lookup=nameLookup(strings,product);
  const issues={errors:new Set(),warnings:new Set()};
  const add=(state,name)=>{
    const group=severity(state);
    if(!group)return;
    if(!name)throw schemaError();
    issues[group].add(name.replace(/\s+/g,' ').trim());
  };
  for(const category of details.sessionSuiteDetailsCategories){
    const categoryName=String(category?.name).replace(/[\s._-]/g,'').toLowerCase();
    if(['categorysoftware','categorypowerport','software','powerport'].includes(categoryName))continue;
    if(!Array.isArray(category?.data))throw schemaError();
    for(const datum of category.data){
      if(!datum || typeof datum!=='object')throw schemaError();
      if(datum.hidden)continue;
      let hasComponentIssues=false;
      for(const direction of ['input','output']){
        const components=datum[`${direction}ComponentStatus`];
        if(components==null)continue;
        if(!Array.isArray(components))throw schemaError();
        for(const component of components){
          const raw=component.value;
          const numeric=raw!==null && raw!=='' && Number.isFinite(Number(raw));
          const state=numeric?(Number(raw)>0?'FAILED':Number(raw)<0?'WARNING':'PASSED'):raw;
          hasComponentIssues ||= !!severity(state);
          add(state,lookup(`diagnostic-details-page.${direction}.audio-test-name.prod.${component.key}`));
        }
      }
      if(hasComponentIssues || !severity(datum.state))continue;
      const base=`test.prod.${datum.name}`;
      const label=(datum.datumIdentifier && lookup(`${base}.${datum.datumIdentifier}.name`)) || lookup(`${base}.name`);
      add(datum.state,label);
    }
  }
  if(!issues.errors.size && !issues.warnings.size)return 'None';
  return `Error: ${[...issues.errors].join(', ') || 'None'} - Warning: ${[...issues.warnings].join(', ') || 'None'}`;
}
