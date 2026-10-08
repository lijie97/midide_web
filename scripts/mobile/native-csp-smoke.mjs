import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {chromium} from 'playwright-core';

const root=resolve(import.meta.dirname,'../..');
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json'};
let allowWasm=false;
const server=createServer(async(req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname==='/favicon.ico') {res.writeHead(204);res.end();return;}
  if(pathname.includes('..')) {res.writeHead(403);res.end();return;}
  try {
    const data=await readFile(resolve(root,'apps/play-web/dist','.'+(pathname==='/'?'/index.html':pathname)));
    res.writeHead(200,{'Content-Type':mime[extname(pathname==='/'?'index.html':pathname)]??'application/octet-stream','Content-Security-Policy':`default-src 'self'; script-src 'self'${allowWasm?" 'wasm-unsafe-eval'":''}; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self'`});res.end(data);
  } catch {res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url=`http://127.0.0.1:${server.address().port}/?audit=1`;
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const report={checkedAt:new Date().toISOString(),checks:[]};
try {
  for(const allowed of [false,true]) {
    allowWasm=allowed;
    const context=await browser.newContext();
    const page=await context.newPage();const errors=[];
    page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);await page.locator('.prepare-button').click();
    if(!allowed) {
      await page.waitForFunction(()=>document.querySelector('[role="alert"]')?.textContent?.includes('synth-ready'),undefined,{timeout:35000});
      assert.ok(errors.some(e=>/WebAssembly|wasm|unsafe-eval/i.test(e)),JSON.stringify(errors));
      report.checks.push({name:'original native CSP reproduces running-context synth-ready timeout',errors,alert:await page.locator('[role="alert"]').textContent()});
    } else {
      await page.waitForFunction(()=>window.__midideAudit.snapshot().status==='ready',undefined,{timeout:30000});
      await page.locator('.piano-key.white').first().press('Space');
      await page.waitForFunction(()=>window.__midideAudit.snapshot().diagnostics.outputPeak>0.001);
      report.checks.push({name:'WASM-specific CSP permits bundled decoder and nonzero audio',snapshot:await page.evaluate(()=>window.__midideAudit.snapshot()),errors});
      assert.equal(errors.length,0,JSON.stringify(errors));
    }
    await context.close();
  }
  await writeFile(resolve(root,'artifacts/browser/native-csp-evidence.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report));
} finally {await browser.close();server.close();}
