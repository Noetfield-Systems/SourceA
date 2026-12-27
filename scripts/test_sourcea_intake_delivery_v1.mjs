#!/usr/bin/env node
/* SourceA lead-intake truth test — simulated KV/Resend only; no external sends. */
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {webcrypto} from "node:crypto";
if (!globalThis.crypto) globalThis.crypto=webcrypto;
const load=async file=>import("data:text/javascript;base64,"+Buffer.from(readFileSync(file,"utf8")).toString("base64"));
const pages=await load("cloud/pages-functions/_middleware.js");
const worker=(await load("cloud/workers/sourcea-mvp-intake-v1/src/index.js")).default;
const url="https://sourcea.app/api/commercial/mvp-intake/v1";
function request(){return new Request(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({building:"Consumer app prototype",deadline:"Next quarter",budget:"Discuss",email:"lead@example.org"})});}
const posts=[
 ["pages",(env)=>pages.onRequest({request:request(),env,next:async()=>new Response("404",{status:404})})],
 ["worker",(env)=>worker.fetch(request(),env)]
];
const savedFetch=globalThis.fetch;
let assertions=0;
try {
 for (const [name,post] of posts) {
  let response=await post({});
  assert.equal(response.status,503,name+" must fail without a durable delivery path");assert.equal((await response.json()).ok,false);assertions+=2;
  let entries=[];
  response=await post({INTAKE_KV:{put:async(k,v)=>{entries.push({k,v});}}});
  let data=await response.json();
  assert.equal(response.status,200);assert.equal(data.storage.ok,true);assert.equal(entries.length,1);assert.ok(entries[0].k.startsWith("intake:mvp-"));assert.ok(JSON.parse(entries[0].v).intake.email==="lead@example.org");assertions+=5;
  response=await post({INTAKE_KV:{put:async()=>{throw Error("simulated KV failure");}}});
  assert.equal(response.status,503,name+" must not claim persisted after write failure");assertions++;
  globalThis.fetch=async endpoint=>{assert.equal(endpoint,"https://api.resend.com/emails");return new Response(JSON.stringify({id:"test-email-id"}),{status:200,headers:{"Content-Type":"application/json"}});};
  response=await post({RESEND_API_KEY:"test-only"});
  data=await response.json();
  assert.equal(response.status,200);assert.equal(data.notify.ok,true);assertions+=2;
  globalThis.fetch=async()=>new Response(JSON.stringify({error:"down"}),{status:503});
  response=await post({RESEND_API_KEY:"test-only"});
  assert.equal(response.status,503,name+" must reject when delivery provider fails");assertions++;
  globalThis.fetch=async()=>{throw Error("simulated network outage");};
  response=await post({RESEND_API_KEY:"test-only"});
  assert.equal(response.status,503,name+" must handle provider network exceptions");assertions++;
  globalThis.fetch=savedFetch;
 }
 // Pages static files and similarly prefixed paths must not hit any upstream.
 const assets=[
  "/unify/api-station-tab.css","/unify/api-station-tab.js",
  "/unify-demo/api-station-tab.css","/unify-demo/api-station-tab.js",
  "/api/chat-unify-cloud/v10/health","/api/chat-unify-demo-cloud/v1-static.js"
 ];
 const env={CHAT_UNIFY_UPSTREAM_URL:"https://offline.synthetic.invalid"};
 let upstreamCalls=0;
 globalThis.fetch=async()=>{upstreamCalls++;throw Error("static route must not fetch upstream");};
 for(const path of assets) {
  let nextCalls=0;
  const result=await pages.onRequest({request:new Request("https://sourcea.app"+path+"?v=1.0.0"),env,
    next:async()=>{nextCalls++;return new Response("static-bytes");}});
  assert.equal(result.status,200);assert.equal(await result.text(),"static-bytes");assert.equal(nextCalls,1);assertions+=3;
 }
 assert.equal(upstreamCalls,0);assertions++;
 // Preserve the four real API namespaces, health endpoint and query/body behavior.
 globalThis.fetch=async(endpoint,init)=>{upstreamCalls++;assert.equal(endpoint,"https://offline.synthetic.invalid/health?probe=1");
  assert.equal(init.method,"GET");return new Response("mock-upstream",{status:202});};
 for(const prefix of ["/unify/api","/unify-demo/api","/api/chat-unify-cloud/v1","/api/chat-unify-demo-cloud/v1"]){
  for (const suffix of ["","/health"]) {
   const result=await pages.onRequest({request:new Request("https://sourcea.app"+prefix+suffix+"?probe=1"),env,
      next:async()=>{throw Error("real API must not fall through to static");}});
   assert.equal(result.status,202);assert.equal(await result.text(),"mock-upstream");assertions+=4;
  }
  const preflight=await pages.onRequest({request:new Request("https://sourcea.app"+prefix+"/health",{method:"OPTIONS"}),env,
     next:async()=>{throw Error("real API preflight must not fall through");}});
  assert.equal(preflight.status,204);assertions++;
 }
 assert.equal(upstreamCalls,8);assertions++;
 globalThis.fetch=async(endpoint,init)=>{assert.equal(endpoint,"https://offline.synthetic.invalid/api/message?mode=test");
  assert.equal(init.method,"POST");assert.equal(new TextDecoder().decode(init.body),'{"q":"synthetic"}');
  return new Response("mocked-only");};
 const postResult=await pages.onRequest({request:new Request("https://sourcea.app/unify/api/message?mode=test",{method:"POST",body:'{"q":"synthetic"}'}),env,
    next:async()=>{throw Error("real API must not fall through");}});
 assert.equal(await postResult.text(),"mocked-only");assertions+=4;
}finally{globalThis.fetch=savedFetch;}
console.log("SOURCEA_INTAKE_TRUTH_QA_PASS "+JSON.stringify({cases:posts.length,assertions}));
