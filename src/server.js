import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHandler, securityHeaders } from './handler.js';
import { closeBrowser } from './browser.js';

const directory=fileURLToPath(new URL('../dist/',import.meta.url));
const files=new Map([['/',['index.html','text/html']],['/app.js',['app.js','text/javascript']],['/style.css',['style.css','text/css']]]);
export function createServer(handler=createHandler()){
  return http.createServer(async(req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname;
    if(path.startsWith('/api/'))return handler(req,res);
    for(const [key,value] of Object.entries(securityHeaders))res.setHeader(key,value);
    if(req.method==='GET'&&files.has(path)){
      const [name,type]=files.get(path);
      try{const data=await readFile(directory+name);res.writeHead(200,{'Content-Type':type+'; charset=utf-8'});res.end(data);return;}
      catch{res.writeHead(503);res.end('Run npm run build before starting the app.');return;}
    }
    res.writeHead(404);res.end('Not found');
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const port=Number(process.env.PORT||4317),server=createServer();
  server.listen(port,'127.0.0.1',()=>console.log(`Diagnostics desk: http://127.0.0.1:${port}`));
  async function stop(){server.close();await closeBrowser();process.exit(0);}
  process.on('SIGTERM',stop);process.on('SIGINT',stop);
}
