import { chromium } from 'playwright-core';
let launching;
export async function getBrowser(){
  if(!launching){
    launching=(async()=>{
      if(process.env.VERCEL||process.env.CHROMIUM_MODE==='serverless'){
        const {default:serverless}=await import('@sparticuz/chromium');
        return chromium.launch({args:serverless.args,executablePath:await serverless.executablePath(),headless:true});
      }
      return chromium.launch({headless:true});
    })();
    launching.catch(()=>{launching=undefined;});
  }
  const browser=await launching;
  if(browser.isConnected&&!browser.isConnected()){launching=undefined;return getBrowser();}
  return browser;
}
export async function closeBrowser(){const pending=launching;launching=undefined;if(pending)await(await pending).close();}
