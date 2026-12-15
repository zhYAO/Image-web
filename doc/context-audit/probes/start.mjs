import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import {readDevRuntime,devProxyOptions} from './module.mjs';
const url='http://127.0.0.1:7788', sha='a'.repeat(40);
const conf={schemaVersion:1,dataMode:'http',formalAuth:true,registrationEnabled:false,captchaSiteKey:null,approvedLegalVersion:null};
const meta={schemaVersion:1,backendRelease:sha,api:{major:1,minor:2},capabilities:['runtime.public-config.v1','runtime.meta.v1']};
const good=u=>Response.json(u.endsWith('/meta')?meta:conf);
const never=()=>new Promise(()=>{});
const faults=[];
process.on('unhandledRejection',err=>faults.push(String(err)));
function watch(op,limit=600){
  let timer;
  return Promise.race([
    Promise.resolve(op).then(value=>({value}),error=>({error})),
    new Promise(resolve=>{timer=setTimeout(()=>resolve({expired:true}),limit);}),
  ]).finally(()=>clearTimeout(timer));
}
const run=(request,o={})=>readDevRuntime(url,sha,{request,timeoutMs:65,pollMs:2,...o});
async function bounded(request) {
  const r=await watch(run(request));assert.ok(r.error && /未就绪|超时|timeout|timed out/i.test(r.error.message));
}
async function abort(request,opts={}) {
  const c=new AbortController(), start=Date.now();
  const op=run(request,{signal:c.signal,timeoutMs:1600,...opts});
  setTimeout(()=>c.abort(),15);
  const r=await watch(op);
  assert.equal(r.error?.name,'AbortError');assert.ok(Date.now()-start<600);
}
function stub(code,overrides={}) {
  return {status:code,ok:code===200,headers:new Headers({'content-type':'application/json'}),body:{cancel:async()=>{}},...overrides};
}
const tests=[
  async()=>{
    const seen=[];
    const descriptor=await run(async (u,o)=>{
      seen.push([u,o]);
      if(seen.length<=2)return new Response(null,{status:503});
      if(seen.length<=4)throw Error('booting');
      return good(u);
    },{timeoutMs:2000});
    assert.equal(seen.length,6);
    for(const [u,o] of seen){
      assert.ok([url+'/api/meta',url+'/api/public-config'].includes(u));
      assert.equal(o.method,'GET');assert.equal(o.redirect,'error');assert.equal(o.cache,'no-store');
      assert.deepEqual(o.headers,{accept:'application/json'});
      assert.ok(o.signal instanceof AbortSignal);
    }
    assert.deepEqual(descriptor,{allowedBackendReleases:[sha],apiRequirements:{major:1,minMinor:2,capabilities:meta.capabilities}});
    assert.equal(devProxyOptions(url)['^/api(?:/|$)'].proxyTimeout,0);
  },
  async()=>{
    await bounded(never);
    await bounded(async u=>u.endsWith('/meta')?good(u):never());
    const late=await watch(run(async u=>{await sleep(220);return good(u);}));
    assert.ok(late.error);await sleep(225);
  },
  async()=>{
    const json=u=>u.endsWith('/meta')?stub(200,{json:never}):good(u);
    await bounded(async u=>json(u));
    await abort(async u=>json(u));
  },
  async()=>{
    let cancels=0;
    const request=async()=>stub(503,{body:{cancel:()=>{cancels++;return never();}}});
    await bounded(request);assert.ok(cancels>0);
    await abort(request);
    await abort(async()=>stub(503),{pollMs:1300});
  },
  async()=>{
    const signals=[];
    await abort(async(u,o)=>{signals.push(o.signal);return never();});
    assert.ok(signals.length===2&&signals.every(s=>s.aborted));
    let n=0;const c=new AbortController();c.abort();
    const r=await watch(run(async u=>{n++;return good(u);},{signal:c.signal}));
    assert.equal(n,0);assert.equal(r.error?.name,'AbortError');
  },
  async()=>{
    for (const bad of ['/meta','/public-config']){
      let requests=0;
      const r=await watch(run(async u=>{requests++;return u.endsWith(bad)?stub(404):never();},{timeoutMs:1600}));
      assert.ok(r.error && /接口不可用|404/.test(r.error.message));
      assert.ok(requests<=2);
    }
  },
  async()=>{
    for(const request of [
      async u=>u.endsWith('/meta')?Response.json({...meta,backendRelease:'b'.repeat(40)}):good(u),
      async u=>u.endsWith('/meta')?good(u):Response.json({...conf,formalAuth:false}),
      async u=>u.endsWith('/meta')?good(u):new Response('html'),
      async u=>u.endsWith('/meta')?new Response('{',{headers:{'content-type':'application/json'}}):good(u),
      async u=>u.endsWith('/meta')?stub(503):stub(400),
    ]){
      let n=0;
      const r=await watch(run(async(u,o)=>{n++;return request(u,o);},{timeoutMs:1000}));
      assert.ok(r.error && n<=2 && !/未就绪/.test(r.error.message));
    }
  },
  async()=>{
    const before=faults.length;
    const jobs=Array.from({length:24},(_,i)=>{
      if(i%2===0)return abort(async u=>{await sleep(70);throw Error('late offline');});
      return abort(async u=>u.endsWith('/meta')?stub(200,{json:async()=>{await sleep(90);throw Error('late read');}}):good(u));
    });
    const outcomes=await Promise.allSettled(jobs);
    await sleep(120);
    assert.ok(outcomes.every(x=>x.status==='fulfilled'));
    assert.equal(faults.length,before);
  },
];
const results=[];
for (const test of tests) {
  try {await test();results.push(1);} catch {results.push(0);}
}
if(faults.length)results[7]=0;
console.log(JSON.stringify(results));
