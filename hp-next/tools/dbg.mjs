import http from 'node:http'; import fs from 'node:fs/promises'; import path from 'node:path';
import puppeteer from 'puppeteer-core';
const ROOT='/Users/baojun/WorkBuddy/2026-12-07-10-31-44/hp-next';
const LEGACY='/Users/baojun/WorkBuddy/2026-12-07-10-31-44/hiprint-src/src/hiprint';
const srv=http.createServer(async(req,res)=>{
  const p=decodeURIComponent(new URL(req.url,'http://x').pathname);
  let f=null;
  if(p==='/') f=path.join(ROOT,'tools/golden/harness.html');
  else if(p==='/vendor/jquery.min.js') f=path.join(ROOT,'node_modules/jquery/dist/jquery.min.js');
  else if(p.startsWith('/vendor/')) f=path.join(LEGACY,p.slice(8));
  if(!f){res.writeHead(404).end('nf');return;}
  try{const b=await fs.readFile(f);res.writeHead(200,{'Content-Type':f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':'text/html'});res.end(b);}catch(e){console.log('404',p);res.writeHead(404).end('nf');}
});
await new Promise(r=>srv.listen(0,'127.0.0.1',r));
const port=srv.address().port;
const b=await puppeteer.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--no-sandbox']});
const pg=await b.newPage();
pg.on('console',m=>console.log('[c]',m.type(),m.text().slice(0,300)));
pg.on('pageerror',e=>console.log('[E]',e.message.slice(0,500)));
pg.on('requestfailed',r=>console.log('[reqfail]',r.url().slice(0,120)));
await pg.goto(`http://127.0.0.1:${port}/`,{waitUntil:'networkidle0'});
await new Promise(r=>setTimeout(r,1500));
console.log('ready?',await pg.evaluate(()=>!!window.__hp), 'hiprint?', await pg.evaluate(()=>typeof window.hiprint));
await b.close(); srv.close();
