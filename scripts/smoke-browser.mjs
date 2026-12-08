// Offline runtime check: no Apple credentials or network navigation.
import assert from 'node:assert/strict';
import { getBrowser, closeBrowser } from '../src/browser.js';
process.env.CHROMIUM_MODE='serverless';
try {
  const browser=await getBrowser();
  const first=await browser.newContext(),second=await browser.newContext();
  await first.addCookies([{name:'isolation-check',value:'private',url:'https://diagnostics.apple.com/'}]);
  assert.equal((await second.cookies()).length,0);
  const page=await second.newPage();
  await page.setContent('<html><body><h1>Diagnostics runtime test</h1><p>Offline PDF generation.</p></body></html>');
  const pdf=await page.pdf({format:'A4'});
  assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
  console.log(`Serverless Chromium ${browser.version()}: isolated contexts and PDF generation passed (${pdf.length} bytes).`);
  await first.close();await second.close();
} finally {await closeBrowser();}
