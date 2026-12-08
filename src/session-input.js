import { AppError, launchUrl } from './core.js';

const invalid = message => new AppError('INVALID_SESSION', message);
// Tokenise a browser's Copy as cURL (bash) text as data. No shell is invoked,
// no expansions are evaluated, and only a fixed-origin Cookie value is used.
export function curlWords(text) {
  const words=[];let word='',quote=null,started=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quote==="'"){if(c==="'")quote=null;else word+=c;continue;}
    if(c==='\\' && quote!=="'"){
      if(i+1===text.length)throw invalid('The copied request is incomplete. Copy it again as cURL (bash).');
      const next=text[++i];
      if(next==='\n')continue;
      if(next==='\r'&&text[i+1]==='\n'){i++;continue;}
      if(quote==='"'&&!['"','\\','$','`'].includes(next))word+='\\';
      word+=next;started=true;continue;
    }
    if(quote==='"'){if(c==='"')quote=null;else word+=c;continue;}
    if(c==="'"||c==='"'){quote=c;started=true;continue;}
    if(/\s/.test(c)){if(started){words.push(word);word='';started=false;}continue;}
    if(/[;|&<>`]/.test(c))throw invalid('Copy one request as cURL (bash), without additional commands.');
    word+=c;started=true;
  }
  if(quote)throw invalid('The copied request is incomplete. Copy it again as cURL (bash).');
  if(started)words.push(word);
  return words;
}

export function sessionInput(value, service='diagnostics'){
  const gsx=service==='gsx';
  const label=gsx?'GSX':'Diagnostics';
  const origin=gsx?'https://gsx2.apple.com':'https://diagnostics.apple.com';
  if(typeof value!=='string'||value.length>131_072)throw invalid(`Paste one ${label} request smaller than 128 KB.`);
  const text=value.trim();
  if(!/^curl(?:\s|$)/.test(text)){
    if(gsx)throw invalid('Copy a signed-in GSX launch or product eligibility request as cURL (bash). A Diagnostics token cannot connect to GSX.');
    return {url:launchUrl(text),cookies:[]};
  }
  const words=curlWords(text);const urls=[],cookieHeaders=[];
  const argumentOptions=new Set(['-H','--header','-b','--cookie','--url','-X','--request','-d','--data','--data-raw','--data-binary','--data-ascii','-A','--user-agent','-e','--referer']);
  const flags=new Set(['--compressed','--insecure','-k','--http1.1','--http2','--globoff','-g']);
  for(let i=1;i<words.length;i++){
    const word=words[i];
    if(argumentOptions.has(word)){
      const argument=words[++i];if(argument==null)throw invalid('The copied request is incomplete.');
      if(word==='--url')urls.push(argument);
      if(word==='-b'||word==='--cookie')cookieHeaders.push(argument);
      if((word==='-H'||word==='--header')&&/^cookie\s*:/i.test(argument))cookieHeaders.push(argument.replace(/^cookie\s*:\s*/i,''));
    }else if(flags.has(word))continue;
    else if(/^https?:\/\//.test(word))urls.push(word);
    else throw invalid(`Use Copy as cURL (bash) on the ${label} request. This request format is not supported.`);
  }
  let url;try{url=new URL(urls[0]);}catch{}
  const validPath=gsx?['/api/launch','/api/product/eligibility','/api/repair/product/details'].includes(url?.pathname):url?.pathname.startsWith('/dc/data/');
  if(urls.length!==1||!url||url.origin!==origin||url.username||url.password||!validPath)
    throw invalid(gsx?'Copy the launch or product eligibility request from gsx2.apple.com. Diagnostics and Apple sign-in requests are not accepted.':'Copy a request from diagnostics.apple.com, such as whoami. GSX and Apple sign-in requests are not accepted.');
  if(cookieHeaders.length!==1)throw invalid(`The copied request has no single Cookie header. Reload ${label} and copy the request as cURL (bash), including cookies.`);
  const cookies=[],names=new Set();
  for(const pair of cookieHeaders[0].split(';')){
    const match=pair.trim().match(/^([!#$%&'*+.^_`|~0-9A-Za-z-]+)=(.*)$/);
    if(!match||/[\x00-\x20\x7f]/.test(match[2]))throw invalid('The copied request contains an unsupported cookie. Copy a fresh session request.');
    const [,name,value]=match;
    if(names.has(name))throw invalid('The request contains duplicate cookie names. Copy a fresh session request.');
    names.add(name);cookies.push({name,value,url:origin+'/',secure:true,httpOnly:true});
  }
  if(!cookies.length||cookies.length>100)throw invalid('The copied request does not contain a usable session.');
  return {url:origin+'/',cookies};
}
