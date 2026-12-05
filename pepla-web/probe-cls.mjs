import { chromium } from 'playwright';
import http from 'http'; import fs from 'fs'; import path from 'path';
const root = path.resolve('dist/pepla-web/browser');
const srv = http.createServer((q,r)=>{ let p=path.join(root, decodeURIComponent(q.url.split('?')[0])); if(fs.existsSync(p)&&fs.statSync(p).isDirectory()) p=path.join(p,'index.html'); if(!fs.existsSync(p)){r.statusCode=404;return r.end();} const ext=path.extname(p); r.setHeader('content-type',{'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.woff2':'font/woff2'}[ext]||'application/octet-stream'); fs.createReadStream(p).pipe(r);}).listen(4555);
const b = await chromium.launch();
console.log('chromium', b.version());
const OBS = () => { window.__v={lcp:0,shifts:[]}; new PerformanceObserver(l=>{for(const e of l.getEntries()) window.__v.lcp=e.startTime}).observe({type:'largest-contentful-paint',buffered:true});
 new PerformanceObserver(l=>{for(const e of l.getEntries()) if(!e.hadRecentInput) window.__v.shifts.push({t:Math.round(e.startTime),v:+e.value.toFixed(4),src:(e.sources||[]).map(s=>{const n=s.node; const d=n&&n.nodeType===1?n.tagName.toLowerCase()+'.'+String(n.className).split(' ')[0]:(n?'#text':'?'); return `${d} ${s.previousRect.y}/${s.previousRect.height}->${s.currentRect.y}/${s.currentRect.height}`})})}).observe({type:'layout-shift',buffered:true}); };
const median = a => { const s=[...a].sort((x,y)=>x-y); return s[Math.floor(s.length/2)]; };
const RUNS=3, LOADS=5; const runMedians=[], runLcpMedians=[]; let maxShift=0, biggest='';
for (let r=0;r<RUNS;r++){
 const cl=[], lc=[];
 for (let i=0;i<LOADS;i++){
  const ctx = await b.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2}); await ctx.addInitScript(OBS);
  const p = await ctx.newPage(); const cdp = await ctx.newCDPSession(p);
  await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});
  await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:1.6*1024*1024/8,uploadThroughput:750*1024/8});
  await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
  await p.goto('http://127.0.0.1:4555/',{waitUntil:'load',timeout:60000}); await p.waitForLoadState('networkidle',{timeout:60000}).catch(()=>{}); await p.waitForTimeout(3000);
  const v = await p.evaluate(()=>window.__v);
  let cls=0,win=0,first=0,prev=-1e9; for(const s of v.shifts){ if(s.t-prev>1000||s.t-first>5000){win=0;first=s.t;} win+=s.v; prev=s.t; cls=Math.max(cls,win); if(s.v>maxShift){maxShift=s.v;biggest=`run ${r} load ${i} t=${s.t} ${s.src.join(' | ')}`;} }
  cl.push(cls); lc.push(Math.round(v.lcp));
  console.log(`run ${r} load ${i}: LCP ${Math.round(v.lcp)} CLS(windowed) ${cls.toFixed(4)}`); for(const s of v.shifts) console.log('   shift',s.t,s.v,s.src.join(' | '));
  await ctx.close();
 }
 runMedians.push(median(cl)); runLcpMedians.push(median(lc));
 console.log(`RUN ${r} MEDIAN CLS ${median(cl).toFixed(4)} LCP ${median(lc)} (CLS per load: ${cl.map(x=>x.toFixed(4)).join(', ')})`);
}
console.log(`SUMMARY run medians CLS: ${runMedians.map(x=>x.toFixed(4)).join(', ')}; LCP: ${runLcpMedians.join(', ')}`);
console.log(`LARGEST SINGLE SHIFT ${maxShift} at ${biggest}`);
await b.close(); srv.close();
