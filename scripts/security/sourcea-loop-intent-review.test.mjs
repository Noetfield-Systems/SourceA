import {test} from 'node:test';import assert from 'node:assert/strict';
import {ownerIntentRequired,scheduledEventTime,scheduleEvidence} from "../../cloud/workers/loop-specialist-tick-v1/src/intent-review.mjs";
import {runDueDispatch,runDispatchJobs,smokeAllJobs} from "../../cloud/workers/loop-specialist-tick-v1/src/dispatch.js";
import worker from "../../cloud/workers/loop-specialist-tick-v1/src/index.js";
import legacy from "../../cloud/workers/signal-factory-tick-v1/src/index.js";
test("owner-intent unknown fails closed with stable bounded cron evidence",()=>{
 const now=scheduledEventTime({scheduledTime:Date.parse("2026-12-27T12:15:00Z")});
 const event=scheduleEvidence({now,triggerId:"SA-T-loop-specialist",jobId:"loop-tick"});
 const replay=scheduleEvidence({now,triggerId:"SA-T-loop-specialist",jobId:"loop-tick"});
 assert.deepEqual(event,replay);assert.equal(ownerIntentRequired(event).model_calls,0);
 assert.equal(ownerIntentRequired(event).execution_attempted,false);assert.equal(ownerIntentRequired(event).state,"BLOCKED");
 assert.throws(()=>scheduledEventTime({scheduledTime:null}));
 assert.throws(()=>scheduleEvidence({now,triggerId:"foreign/tenant",jobId:"loop-tick"}));
});
test("public manual execution denied, static smoke never dispatches, deprecated worker inactive",async()=>{
 const prev=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error("unexpected network")};
 try{
  for(const route of ['/dispatch/run','/nerve/run','/tick']){
   const r=await worker.fetch(new Request('https://fixture.invalid'+route,{method:"POST",body:"{}"}),{FBE_INTERNAL_SECRET:"fixture"});
   assert.equal(r.status,403);
  }
  const smoke=await worker.fetch(new Request('https://fixture.invalid/dispatch/smoke',{method:"POST"}),{});const row=await smoke.json();
  assert.equal(row.verification,"STATIC_CONFIGURATION_ONLY");assert.equal(row.runtime_verified,false);assert.equal(row.execution_attempted,false);
  await legacy.scheduled({}, {}, {waitUntil(){throw Error("unexpected job")}});
  const r=await legacy.fetch(new Request("https://fixture.invalid/tick",{method:"POST"}),{});
  assert.equal(r.status,409);assert.equal(calls,0);
 }finally{globalThis.fetch=prev}
});
test("unknown schedule denies; non-due no work; same slot carries same idempotency key without pretending dedupe",async()=>{
 const unknown=await runDispatchJobs({},"invalid",{});assert.equal(unknown.ok,false);
 const idle=await runDueDispatch({}, {}, {now:new Date("2026-12-27T12:01:00Z")});assert.equal(idle.state,"NO_DUE_EVENT");
 const calls=[],prev=globalThis.fetch;globalThis.fetch=async(_url,opts)=>{calls.push(JSON.parse(opts.body));return new Response(JSON.stringify({ok:true}))};
 try{
  const handlers=Object.fromEntries(["loop_specialist_tick","signal_factory_tick","nerve_probe","gateway_watchdog","n8n_pulse"].map(h=>[h,(_env,event)=>h==="loop_specialist_tick"?ownerIntentRequired(event):{ok:true}]));
  const opts={now:new Date("2026-12-27T12:15:00Z")};
  const env={FBE_CLOUD_WORKER_URL:"https://fixture.invalid",FBE_INTERNAL_SECRET:"fixture"};
  const one=await runDueDispatch(env,handlers,opts),two=await runDueDispatch(env,handlers,opts);
  assert.equal(one.ok,false);assert.equal(one.runs[0].results[0].result.state,"BLOCKED");
  assert.deepEqual(one.runs.map(r=>r.results.map(x=>x.event_key)),two.runs.map(r=>r.results.map(x=>x.event_key)));
  assert.equal(calls[0].idempotency_key,calls[2].idempotency_key);
  const count=calls.length;await runDueDispatch({FBE_CLOUD_WORKER_URL:env.FBE_CLOUD_WORKER_URL},handlers,opts);assert.equal(calls.length,count);
 }finally{globalThis.fetch=prev}
});
