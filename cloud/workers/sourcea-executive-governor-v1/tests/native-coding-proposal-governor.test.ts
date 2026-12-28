import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {realpathSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {quotaFixture} from "./native-proposal-quota-fixture.ts";
import {NativeProposalGovernor,type NativeProposalGovernorPolicy,type NativeProposalGovernorTrust,type NativeProposalPermitRequest,type VerifiedProposalApproval,type VerifiedNativeQuota,type VerifiedProposalResult} from "../src/native-coding-proposal-governor.ts";
import {repositoryCodingDigest,type CanonicalGovernorStorage} from "../src/repository-coding-governor.ts";
class SQLiteGovernorStorage implements CanonicalGovernorStorage {
 db=new DatabaseSync(":memory:"); private tail=Promise.resolve();
 constructor(){this.db.exec("CREATE TABLE kv(key TEXT PRIMARY KEY,value TEXT NOT NULL)");}
 async get<T>(key:string):Promise<T|undefined>{const x=this.db.prepare("SELECT value FROM kv WHERE key=?").get(key) as {value:string}|undefined;return x?JSON.parse(x.value):undefined;}
 async put<T>(key:string,value:T){this.db.prepare("INSERT INTO kv VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key,JSON.stringify(value));}
 async transaction<T>(fn:(tx:{get<U>(key:string):Promise<U|undefined>;put<U>(key:string,value:U):Promise<void>})=>Promise<T>):Promise<T>{
   const prev=this.tail;let release=()=>{};this.tail=new Promise<void>(r=>{release=r;});await prev;
   this.db.exec("BEGIN IMMEDIATE");try{const result=await fn(this);this.db.exec("COMMIT");return result;}catch(e){this.db.exec("ROLLBACK");throw e;}finally{release();}
 }
}
const ACCOUNT="0d0b967b77e2e5535455d39ff3dae72c",ROUTE="cloudflare-primary-worker-ai-binding",MODEL="@cf/zai-org/glm-4.7-flash";
async function fixture(){
 let now=Date.now();const clock=()=>now,iso=(t:number)=>new Date(t).toISOString(),expiry=iso(now+60000),prompt="Only propose one exact owner code change";
 const policy:NativeProposalGovernorPolicy={enabled:true,tenantId:"tenant-a",projectId:"project-a",repository:"fixture/repo",allowedPaths:["src/owner.ts"],issuerRef:"fixture-governor",authorityHash:"sha256:"+"f".repeat(64),runnerId:"fixture-proposal-runner",maximumLeaseMs:60000,policyVersion:"fixture-v1"};
 const semantic={contract:"noetfield.hdir.native-coding-proposal.v1" as const,tenant_id:policy.tenantId,project_id:policy.projectId,work_packet_id:"packet-a",child_work_id:"child-a",correlation_id:"corr-a",idempotency_key:"idem-a",repository:policy.repository,base_sha:"a".repeat(40),in_scope_paths:["src/owner.ts"],task_class:"bug_repair",max_tokens:128,budget_ceiling_usd:0 as const};
 const digest=await repositoryCodingDigest(semantic),promptDigest=createHash("sha256").update(prompt).digest("hex"),frame={projectId:policy.projectId,goalId:"goal-a",canonicalHash:"sha256:"+"e".repeat(64)};
 const candidate={candidateId:"candidate-a",actionType:"native-coding-proposal" as const,description:"exact proposal-only fixture",riskClass:"R0" as const,reversible:true as const,requiredCapabilities:["repository-coding:proposal-only"],requiredPermitScopes:["repo:"+semantic.repository+":"+semantic.base_sha+":"+semantic.in_scope_paths[0]],estimatedCostUsd:0 as const,timeoutMs:60000,params:{requestDigest:digest,tenantId:policy.tenantId,ownerId:"owner-a",proposalOnly:true,workPacketRef:"packet-a",childWorkId:"child-a",repository:semantic.repository,baseSha:semantic.base_sha,promptDigest,routeId:ROUTE,model:MODEL,maxTokens:semantic.max_tokens}};
 const subjectHash="sha256:"+await repositoryCodingDigest({decisionFrameHash:frame.canonicalHash,candidate});
 const r:NativeProposalPermitRequest={proposal:semantic,proposalRequestDigest:digest,ownerId:"owner-a",goalId:frame.goalId,candidateId:candidate.candidateId,approvalRef:"approval-a",decisionRecordRef:"decision-a",workPacketRef:"packet-a",subjectHash,promptDigest,expiresAt:expiry,idempotencyKey:"idem-a"};
 const ownerDigest=await repositoryCodingDigest(r);
 const approval:VerifiedProposalApproval={verified:true,approvalRef:r.approvalRef,requestDigest:ownerDigest,authenticatedOwnerId:r.ownerId,issuerRef:policy.issuerRef,authorityHash:policy.authorityHash,subjectHash,verificationReceiptRef:"approval-receipt-a",expiresAt:expiry,prompt,decisionFrame:frame,candidate,decision:{schema:"noetfield.executive.decision_record.v0",decision_id:r.decisionRecordRef,goal_id:r.goalId,decision_class:"NATIVE_CODING_PROPOSAL",status:"APPROVED",founder_decision:true,zone:"GREEN",policy_version:policy.policyVersion},packet:{schema:"noetfield.executive.work_packet.v0",action_id:r.workPacketRef,decision_id:r.decisionRecordRef,goal_id:r.goalId,status:"OPEN",executor_class:"bounded_native_proposal",inputs:[{proposalRequestDigest:digest,tenantId:policy.tenantId,projectId:policy.projectId,repository:policy.repository,baseSha:semantic.base_sha,paths:semantic.in_scope_paths,childWorkId:semantic.child_work_id,promptDigest,routeId:ROUTE,model:MODEL,maxTokens:semantic.max_tokens}],allowed_capabilities:["repository-coding:proposal-only"],forbidden_capabilities:["protected_file_write","repo:write","deploy:production","spawn:subagents","tools:execute"],budget:{max_attempts:1,max_minutes:1,max_cost_usd:0,max_fanout:0}}};
 const q:VerifiedNativeQuota={verified:true,schema:"noetfield.workers-ai.account-quota-observation.v1",sourceRef:"fixture-quota-observation",runId:1,runAttempt:1,artifactId:2,artifactSha256:"sha256:"+"b".repeat(64),fileSha256:"c".repeat(64),centralSourceSha:"d".repeat(40),accountId:ACCOUNT,utcDay:iso(now).slice(0,10),observedAt:iso(now),observedUsedNeurons:16,allocationNeurons:10000,analyticsEstimateNotInvoice:true,sharedAllocationNotHardCap:true,authorizationForRuntime:false};
 const quotaRef={sourceRef:q.sourceRef,runId:q.runId,runAttempt:q.runAttempt,artifactId:q.artifactId,artifactSha256:q.artifactSha256,fileSha256:q.fileSha256,centralSourceSha:q.centralSourceSha};
 let result:VerifiedProposalResult|null=null;
 const trust:NativeProposalGovernorTrust={async resolveVerifiedProposalApproval(input){return input.approvalRef===r.approvalRef&&input.requestDigest===ownerDigest?approval:null;},async resolveVerifiedRunner(input){return input.requestDigest===ownerDigest?{verified:true,runnerId:policy.runnerId,claimId:"claim-a",permitId:input.permitId,requestDigest:input.requestDigest,expiresAt:expiry}:null;},async resolveVerifiedQuotaObservation(ref){return ref.sourceRef===q.sourceRef?q:null;},async resolveVerifiedProposalResult(){return result;}};
 return {policy,r,trust,q,quotaRef,approval,ownerDigest,clock,advance:(n:number)=>{now+=n;},setResult:(x:VerifiedProposalResult)=>{result=x;},now:()=>now};
}
test("existing canonical Governor store admits only proposal capability and exact quota/claim, no execution permit",async()=>{
 const f=await fixture(),store=new SQLiteGovernorStorage(),g=new NativeProposalGovernor(store,f.policy,f.trust,f.clock);
 try{
 const [a,b]=await Promise.all([g.admit(f.r),g.admit(f.r)]);assert.deepEqual(a,b);assert.equal(a.canonicalVersion,2);assert.deepEqual(a.permit.capabilities,["repository-coding:proposal-only"]);assert.equal(a.permit.maximumCostUsd,0);
 assert.equal(await store.get("canonical_version"),2);
 await assert.rejects(g.claim({permitId:a.permit.permitId,requestDigest:a.requestDigest,claimRef:"claim-ref",quotaRef:{...f.quotaRef,artifactId:9}}),/QUOTA_EVIDENCE_DENIED/);
 const c=await g.claim({permitId:a.permit.permitId,requestDigest:a.requestDigest,claimRef:"claim-ref",quotaRef:f.quotaRef});assert.equal(c.state,"CLAIMED");assert.equal(c.canonicalVersion,3);assert.ok(c.lease);
 const input={request:f.r,permitId:a.permit.permitId,leaseId:c.lease.leaseId};
 const binding=await g.resolveBinding(input);assert.equal(binding.leasePermitId,a.permit.permitId);assert.equal(binding.leaseRequestDigest,f.r.proposalRequestDigest);assert.equal(binding.candidate.actionType,"native-coding-proposal");assert.equal(binding.quota.sourceRef,f.q.sourceRef);assert.equal(binding.quota.reservedNeurons,84);
 const permit=await g.resolvePermit({...input,subjectHash:f.r.subjectHash});assert.deepEqual(permit,a.permit);
 assert.equal(await g.resolvePermit({...input,subjectHash:"sha256:"+"0".repeat(64)}),null);
 await assert.rejects(g.resolveBinding({...input,leaseId:"foreign"}),/READBACK_DENIED/);
 const receipt:VerifiedProposalResult={verified:true,receiptRef:"proposal-receipt-a",ownerRequestDigest:a.requestDigest,requestDigest:f.r.proposalRequestDigest,permitId:a.permit.permitId,leaseId:c.lease.leaseId,reservationId:"res-a",tenantId:f.r.proposal.tenant_id,projectId:f.r.proposal.project_id,workPacketRef:f.r.workPacketRef,childWorkId:f.r.proposal.child_work_id,status:"PROPOSAL_ONLY",proposalDigest:"1".repeat(64),persistedAt:new Date(f.now()).toISOString(),executionStarted:false,actualCostUsd:null,costStatus:"unreconciled"};
 f.setResult({...receipt,executionStarted:true as false});await assert.rejects(g.recordProposalResult({...input,receiptRef:receipt.receiptRef}),/RESULT_DENIED/);
 f.setResult(receipt);const terminal=await g.recordProposalResult({...input,receiptRef:receipt.receiptRef});assert.equal(terminal.state,"PROPOSAL_RECORDED");assert.equal(terminal.canonicalVersion,4);
 assert.deepEqual(await g.recordProposalResult({...input,receiptRef:receipt.receiptRef}),terminal);
 assert.equal(await g.resolvePermit({...input,subjectHash:f.r.subjectHash}),null);
 f.advance(120000);assert.equal((await g.resolveBinding(input)).requestDigest,f.r.proposalRequestDigest);assert.equal(await g.resolvePermit({...input,subjectHash:f.r.subjectHash}),null);
 assert.doesNotMatch(String((store.db.prepare("SELECT value FROM kv WHERE key=?").get("governor:native-proposal:permit:"+a.permit.permitId) as {value:string}).value),/Only propose one exact/);
 }finally{store.db.close();}
});
test("default disabled, no legacy approval, wrong source, cross scope, stale quota and already-used execution approval fail closed",async()=>{
 const f=await fixture(),store=new SQLiteGovernorStorage();
 try{
 await assert.rejects(new NativeProposalGovernor(store,{...f.policy,enabled:false},f.trust,f.clock).admit(f.r),/DISABLED/);
 await assert.rejects(new NativeProposalGovernor(store,f.policy,undefined,f.clock).admit(f.r),/DISABLED/);
 const legacy={...f.trust,resolveVerifiedProposalApproval:async()=>({...f.approval,decision:{...f.approval.decision,decision_class:"REPOSITORY_CODING" as "NATIVE_CODING_PROPOSAL"}})};
 await assert.rejects(new NativeProposalGovernor(store,f.policy,legacy,f.clock).admit(f.r),/OWNER_APPROVAL_DENIED/);
 const g=new NativeProposalGovernor(store,f.policy,f.trust,f.clock);
 await assert.rejects(g.admit({...f.r,proposal:{...f.r.proposal,tenant_id:"foreign"}}),/SCOPE_DENIED/);
 await store.put("governor:repository-coding:approval:"+f.r.approvalRef,"execution-permit-a");await assert.rejects(g.admit(f.r),/ALREADY_USED_FOR_EXECUTION/);
 store.db.prepare("DELETE FROM kv WHERE key=?").run("governor:repository-coding:approval:"+f.r.approvalRef);
 const a=await g.admit(f.r);const badQuota={...f.trust,resolveVerifiedQuotaObservation:async()=>({...f.q,authorizationForRuntime:true as false})};
 await assert.rejects(new NativeProposalGovernor(store,f.policy,badQuota,f.clock).claim({permitId:a.permit.permitId,requestDigest:a.requestDigest,claimRef:"claim",quotaRef:f.quotaRef}),/QUOTA_EVIDENCE_DENIED/);
 f.advance(91000);await assert.rejects(g.claim({permitId:a.permit.permitId,requestDigest:a.requestDigest,claimRef:"claim",quotaRef:f.quotaRef}),/CLAIM_DENIED|QUOTA_EVIDENCE_DENIED/);
 assert.equal(await store.get("canonical_version"),2);
 }finally{store.db.close();}
});

test("actual SourceA Governor -> exact central ZIP proof -> Runway SQLite owner -> HDIR actual proposal -> terminal owner readback (synthetic model only)",{skip:!process.env.RUNWAY_NATIVE_FIXTURE_ROOT||!process.env.HDIR_NATIVE_FIXTURE_ROOT},async()=>{
 // Manual: use exact clean authorized Runtime + HDIR checkouts, Node transform types and Runtime tests/register-workspace-loader.mjs. No network/model calls.
 const runtimeRoot=realpathSync(process.env.RUNWAY_NATIVE_FIXTURE_ROOT!),hdirRoot=realpathSync(process.env.HDIR_NATIVE_FIXTURE_ROOT!);
 const git=(root:string,...args:string[])=>execFileSync("git",["-C",root,...args],{encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
 assert.equal(git(runtimeRoot,"rev-parse","HEAD"),"fdc93d644f5d4b536d4bef167ea01a34b58b3a3b");assert.equal(git(runtimeRoot,"status","--porcelain"),"");
 assert.equal(git(hdirRoot,"rev-parse","HEAD"),"5649619ee886f62e70fa5e0f76a0c6246a5a772c");assert.equal(git(hdirRoot,"status","--porcelain"),"");
 const runtime=(p:string)=>pathToFileURL(join(runtimeRoot,p)).href,hdir=(p:string)=>pathToFileURL(join(hdirRoot,p)).href;
 const {verifyExistingCentralQuotaArtifact}=await import("../src/native-proposal-central-quota-proof.ts");
 const {GoalRuntimeRegistry}=await import(runtime("apps/project-runtime-control-plane/src/goal-runtime-registry.ts"));
 const {requestNativeCodingProposal}=await import(runtime("apps/project-runtime-control-plane/src/runway-hdir-client.ts"));
 const {actionPermitSubjectHash}=await import(runtime("packages/sinaos/src/runtime/permit.ts"));
 const {createNativeCodingProposal}=await import(hdir("packages/providers/src/nativeCodingProposal.ts"));
 const f=await fixture(),q=quotaFixture(),canonicalStore=new SQLiteGovernorStorage(),db=new DatabaseSync(":memory:");
 try{
  const storage={sql:{exec(query:string,...bindings:(string|number|null)[]){if(!bindings.length&&!/^\s*SELECT/i.test(query)){db.exec(query);return {toArray:()=>[]};}const stmt=db.prepare(query);if(/^\s*SELECT/i.test(query))return {toArray:()=>stmt.all(...bindings)};stmt.run(...bindings);return {toArray:()=>[]};}},transactionSync<T>(fn:()=>T){db.exec("BEGIN IMMEDIATE");try{const r=fn();db.exec("COMMIT");return r;}catch(e){db.exec("ROLLBACK");throw e;}}};
  const reg=new GoalRuntimeRegistry({storage} as never,{});await reg.upsert({goal_id:f.r.goalId,tenant_id:f.r.proposal.tenant_id,project_id:f.r.proposal.project_id,title:"fixture approved goal",status:"RUNNING",approved_for_runtime:true,budget_max_usd:0});
  let result:VerifiedProposalResult|null=null;
  const trust={...f.trust,resolveVerifiedQuotaObservation:(ref:any)=>verifyExistingCentralQuotaArtifact(ref,q.port),resolveVerifiedProposalResult:async()=>result};
  const g=new NativeProposalGovernor(canonicalStore,f.policy,trust,Date.now);
  const admission=await g.admit(f.r),claimed=await g.claim({permitId:admission.permit.permitId,requestDigest:admission.requestDigest,claimRef:"claim-a",quotaRef:q.ref});assert.ok(claimed.lease);
  const input={request:f.r,permitId:admission.permit.permitId,leaseId:claimed.lease.leaseId};
  const owner={route:{routeId:ROUTE,model:MODEL,accountId:ACCOUNT},policy:{trustedIssuerRef:f.policy.issuerRef,authorityHash:f.policy.authorityHash,selectionPolicy:{allowedScopes:admission.permit.scopes,allowedCapabilities:admission.permit.capabilities,maximumCostUsd:0,maximumTimeoutMs:60000}},permit:{async resolve(i:any){return g.resolvePermit({...input,subjectHash:actionPermitSubjectHash(i.decisionFrame,i.candidate)});}},resolve:async(i:any)=>i.requestDigest===f.r.proposalRequestDigest?g.resolveBinding(input):null};
  let calls=0;const service={async nativeCodingProposal(req:any,callback:any){return createNativeCodingProposal(req,callback,{},async()=>{throw Error("unexpected network")},{async run(model:any,prompt:any){calls++;assert.equal(model,MODEL);assert.equal(prompt.tool_choice,"none");return {model,choices:[{finish_reason:"stop",message:{content:JSON.stringify({summary:"proposal only",edits:[{path:"src/owner.ts",content:"export const approved=true;" }]})}}],usage:{prompt_tokens:70,completion_tokens:20}};}});}};
  const [one,two]=await Promise.allSettled([requestNativeCodingProposal(f.r.proposal,reg,service,owner),requestNativeCodingProposal(f.r.proposal,reg,service,owner)]);
  const ok=[one,two].find(x=>x.status==="fulfilled");assert.ok(ok&&ok.status==="fulfilled",String([one,two].map(x=>x.status==="rejected"?String(x.reason):"success")));const receipt=ok.value;
  assert.equal(receipt.status,"PROPOSAL_ONLY");assert.equal(receipt.execution_started,false);assert.equal(receipt.actual_cost_usd,null);assert.equal(calls,1);
  const persisted=JSON.parse(String((db.prepare("SELECT receipt_json FROM goal_native_coding_proposals WHERE request_digest=?").get(receipt.request_digest) as {receipt_json:string}).receipt_json));
  assert.deepEqual(persisted,receipt);
  result={verified:true,receiptRef:"fixture-independent-owner-readback",ownerRequestDigest:admission.requestDigest,requestDigest:persisted.request_digest,permitId:admission.permit.permitId,leaseId:claimed.lease.leaseId,reservationId:persisted.reservation_id,tenantId:persisted.tenant_id,projectId:persisted.project_id,workPacketRef:persisted.work_packet_id,childWorkId:persisted.child_work_id,status:persisted.status,proposalDigest:persisted.proposal_digest,persistedAt:new Date().toISOString(),executionStarted:false,actualCostUsd:null,costStatus:"unreconciled"};
  assert.equal((await g.recordProposalResult({...input,receiptRef:result.receiptRef})).state,"PROPOSAL_RECORDED");
  assert.equal(await g.resolvePermit({...input,subjectHash:f.r.subjectHash}),null);
  assert.deepEqual(await requestNativeCodingProposal(f.r.proposal,reg,service,owner),receipt);assert.equal(calls,1);
 }finally{db.close();canonicalStore.db.close();}
});
