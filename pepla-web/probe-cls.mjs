import { chromium } from 'playwright';
import http from 'http'; import fs from 'fs'; import path from 'path';
const root = path.resolve('dist/pepla-web/browser');
const srv = http.createServer((q,r)=>{ let p=path.join(root, decodeURIComponent(q.url.split('?')[0])); if(fs.existsSync(p)&&fs.statSync(p).isDirectory()) p=path.join(p,'index.html'); if(!fs.existsSync(p)){r.statusCode=404;return r.end();} const ext=path.extname(p); r.setHeader('content-type',{'.html':'text/html','.js':'text/javascript','.css':'text/css'}[ext]||'application/octet-stream'); fs.createReadStream(p).pipe(r);}).listen(4555);
const b = await chromium.launch();
console.log('chromium', b.version());
for (let i=0;i<1;i++) {
const ctx = await b.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
await ctx.addInitScript(()=>{ window.__s=[]; new PerformanceObserver(l=>{for(const e of l.getEntries()){ window.__s.push({t:Math.round(e.startTime),v:+e.value.toFixed(4),src:(e.sources||[]).map(s=>{const n=s.node;return (n? (n.nodeType==1? n.tagName+'.'+n.className : n.nodeName+':'+(n.textContent||'').slice(0,30)):'?')+' '+[s.previousRect,s.currentRect].map(r=>[r.x,r.y,r.width,r.height].map(Math.round).join('/')).join('->')})});}}).observe({type:'layout-shift',buffered:true}); });
await ctx.addInitScript(()=>{ window.__log=[]; let last=''; const tick=()=>{ const q=(s)=>document.querySelector(s); const h=q('.pp-site-hero'), t=q('.pp-site-hero__title'), a=q('.pp-site-hero__actions'), r=q('app-root'); if(t && !t.__pre) t.__pre=Math.round(performance.now()); const f=(e)=>e?Math.round(e.getBoundingClientRect().y)+'/'+Math.round(e.getBoundingClientRect().height):'-'; const line=['hero '+f(h),'title '+f(t),'actions '+f(a),'preAt '+(t&&t.__pre),'fonts '+[...document.fonts].filter(x=>x.status=='loaded').map(x=>x.family).join(','),'sheets '+document.styleSheets.length, 'children '+(r?r.childElementCount:'-')].join(' | '); if(line!==last){ window.__log.push(Math.round(performance.now())+' '+line); last=line;} requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
await ctx.addInitScript(()=>{ window.__lcp=[]; new PerformanceObserver(l=>{for(const e of l.getEntries()) window.__lcp.push(Math.round(e.startTime));}).observe({type:'largest-contentful-paint',buffered:true}); });
const p = await ctx.newPage(); const cdp = await ctx.newCDPSession(p);
await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});
await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:1.6*1024*1024/8,uploadThroughput:750*1024/8});
await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
p.on('requestfinished', r=>{ if(/font|css/.test(r.url())) console.log('REQ', Math.round(performance.now()), r.url().slice(0,90)); });
await p.goto('http://127.0.0.1:4555/',{waitUntil:'load'}); await p.waitForLoadState('networkidle').catch(()=>{}); await p.waitForTimeout(3000);
const s = await p.evaluate(()=>window.__s); console.log('run',i,'total',s.reduce((a,x)=>a+x.v,0).toFixed(3)); console.log(JSON.stringify(s,null,1));
console.log((await p.evaluate(()=>window.__log)).join('\n'));
console.log('TITLE', JSON.stringify(await p.evaluate(()=>{ const t=document.querySelector('.pp-site-hero__title'); const cs=getComputedStyle(t); const c=document.createElement('canvas').getContext('2d'); const T='Every employee, from offer to exit hired, onboarded and compliant.'; const w=(f)=>{c.font=f; return Math.round(c.measureText(T).width*10)/10;}; return {family:cs.fontFamily, weight:cs.fontWeight, size:cs.fontSize, check:document.fonts.check('700 40px "Manrope Fallback"'), faces:[...document.fonts].filter(f=>/Manrope/.test(f.family)).map(f=>f.family+' '+f.weight+' '+f.status), w:{fallback:w('700 100px "Manrope Fallback"'), arialBold:w('700 100px Arial'), liberationBold:w('700 100px "Liberation Sans"'), dejavuBold:w('700 100px "DejaVu Sans"'), manrope:w('700 100px Manrope'), inter:w('700 100px Inter'), systemui:w('700 100px system-ui'), sans:w('700 100px sans-serif'), nothing:w('700 100px NoSuchFont')}}; }))); console.log(await p.evaluate(()=>[...document.fonts].map(f=>f.family+' '+f.status).join(' | ')));
console.log('LCP', JSON.stringify(await p.evaluate(()=>window.__lcp)));
await ctx.close();}
await b.close(); srv.close();
