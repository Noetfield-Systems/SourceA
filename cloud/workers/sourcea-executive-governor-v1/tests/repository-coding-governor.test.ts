import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign,verify} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {RepositoryCodingGovernor,repositoryCodingDigest,type CanonicalGovernorStorage,type RepositoryCodingRequest,type RepositoryCodingPolicy,type RepositoryCodingTrust} from "../src/repository-coding-governor.ts";
class SqliteCanonicalStore implements CanonicalGovernorStorage{
 private db:DatabaseSync; private tail=Promise.resolve();
 constructor(path:string){this.db=new DatabaseSync(path);this.db.exec("CREATE TABLE IF NOT EXISTS canonical_storage (k TEXT PRIMARY KEY,v TEXT NOT NULL)");}
 async get<T>(key:string):Promise<T|undefined>{const x=this.db.prepare("SELECT v FROM canonical_storage WHERE k=?").get(key) as {v:string}|undefined;return x?JSON.parse(x.v):undefined}
 async put<T>(key:string,value:T){this.db.prepare("INSERT INTO canonical_storage VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(key,JSON.stringify(value))}
 async transaction<T>(f:(tx:{get<T>(key:string):Promise<T|undefined>;put<T>(key:string,value:T):Promise<void>})=>Promise<T>):Promise<T>{let done!:()=>void;const next=new Promise<void>(r=>done=r),prior=this.tail;this.tail=next;await prior;this.db.exec("BEGIN IMMEDIATE");try{const v=await f(this);this.db.exec("COMMIT");return v}catch(e){this.db.exec("ROLLBACK");throw e}finally{done()}}
 close(){this.db.close()}
}
test("canonical existing Governor storage: exact owner decision/packet, atomic budget and lease, restart and independent receipt",async()=>{
 const root=mkdtempSync(join(tmpdir(),"sourcea-governor-sqlite-")),path=join(root,"canonical.db");let store=new SqliteCanonicalStore(path);
 let now=Date.parse("2026-07-01T00:00:00Z"),approvalCalls=0;
 const iso=(ms:number)=>new Date(ms).toISOString(),expiry=iso(now+120000);
 const policy:RepositoryCodingPolicy={enabled:true,tenantId:"sourcea",projectId:"project-a",repository:"fixture/product",allowedPaths:["src/value.ts"],issuerRef:"fixture-canonical-governor",authorityHash:"sha256:"+"a".repeat(64),runnerId:"runner-a",maximumBudgetMicroUsd:0,maximumLeaseMs:60000,policyVersion:"repository-coding.fixture.v1"};
 const req:RepositoryCodingRequest={tenantId:"sourcea",projectId:"project-a",repository:"fixture/product",baseSha:"b".repeat(40),paths:["src/value.ts"],ownerId:"founder-a",goalId:"goal-a",candidateId:"candidate-a",approvalRef:"approval-a",decisionRecordRef:"decision-a",workPacketRef:"packet-a",subjectHash:"sha256:"+"c".repeat(64),runtimeRequestDigest:"2".repeat(64),manifestDigest:"d".repeat(64),patchDigest:"e".repeat(64),operations:["apply-reviewed-files-and-local-commit","npm ci","npm test","npm run build"],budgetMicroUsd:0,expiresAt:expiry,idempotencyKey:"idem-a"};
 const digest=await repositoryCodingDigest(req);
 const approved={verified:true as const,approvalRef:req.approvalRef,requestDigest:digest,authenticatedOwnerId:req.ownerId,decision:{schema:"noetfield.executive.decision_record.v0" as const,decision_id:req.decisionRecordRef,decision_class:"REPOSITORY_CODING" as const,goal_id:req.goalId,status:"APPROVED" as const,founder_decision:true as const,zone:"GREEN" as const,policy_version:policy.policyVersion},
 packet:{schema:"noetfield.executive.work_packet.v0" as const,action_id:req.workPacketRef,decision_id:req.decisionRecordRef,goal_id:req.goalId,status:"OPEN" as const,executor_class:"bounded_repository_executor" as const,inputs:[{tenantId:req.tenantId,projectId:req.projectId,repository:req.repository,baseSha:req.baseSha,paths:req.paths,runtimeRequestDigest:req.runtimeRequestDigest,manifestDigest:req.manifestDigest,patchDigest:req.patchDigest,operations:req.operations}] as const,allowed_capabilities:req.operations.map(x=>"repository-coding:"+x),forbidden_capabilities:["protected_file_write","deploy:production","spawn:subagents"],budget:{max_attempts:1,max_minutes:2,max_cost_usd:0,max_fanout:0}},
 subjectHash:req.subjectHash,candidateId:req.candidateId,issuerRef:policy.issuerRef,authorityHash:policy.authorityHash,candidateBinding:{runtimeRequestDigest:req.runtimeRequestDigest,manifestDigest:req.manifestDigest,workPacketRef:req.workPacketRef},reservationId:"reserve-a",reservedMicroUsd:0,expiresAt:expiry,verificationReceiptRef:"fixture-owner-verified"};
 let independent:any=null,progress:any=null;
 // Distinct fixture keys only. The production trust port must call the actual
 // owner/runner/verifier identity boundary; service ingress is not authority.
 const ownerKey=generateKeyPairSync("ed25519"),runnerKey=generateKeyPairSync("ed25519"),verifierKey=generateKeyPairSync("ed25519");
 const signed=(value:unknown,key:ReturnType<typeof generateKeyPairSync>)=>({value,signature:sign(null,Buffer.from(JSON.stringify(value)),key.privateKey)});
 const checked=<T>(envelope:{value:unknown;signature:Buffer},key:ReturnType<typeof generateKeyPairSync>):T|null=>verify(null,Buffer.from(JSON.stringify(envelope.value)),key.publicKey,envelope.signature)?envelope.value as T:null;
 let ownerEnvelope=signed(approved,ownerKey);
 const trust:RepositoryCodingTrust={async resolveVerifiedApproval(){approvalCalls++;return checked(ownerEnvelope,ownerKey)},async resolveVerifiedRunner(input){const runner={verified:true,runnerId:policy.runnerId,claimId:input.claimRef,permitId:input.permitId,requestDigest:input.requestDigest,expiresAt:expiry};return checked(signed(runner,runnerKey),runnerKey)},async resolveVerifiedProgress(){return progress?checked(signed(progress,runnerKey),runnerKey):null},async resolveIndependentReceipt(){return independent?checked(signed(independent,verifierKey),verifierKey):null}};
 try{
  await store.put("canonical_version",11);
  let runtime=new RepositoryCodingGovernor(store,policy,trust,()=>now);
  await assert.rejects(new RepositoryCodingGovernor(store,{...policy,enabled:false},trust,()=>now).admit(req),/DISABLED/);
  await assert.rejects(new RepositoryCodingGovernor(store,policy,undefined,()=>now).admit(req),/DISABLED/);
  for(const patch of [{tenantId:"other"},{projectId:"other"},{repository:"other/repo"},{paths:["src/*"]},{paths:["../secret"]},{paths:["governance/rules"]},{operations:["bash -c id"]},{budgetMicroUsd:1},{budgetMicroUsd:NaN}])await assert.rejects(runtime.admit({...req,...patch}),/SCOPE_DENIED/);
  assert.equal(approvalCalls,0);
  ownerEnvelope=signed(approved,runnerKey);await assert.rejects(runtime.admit(req),/OWNER_APPROVAL_DENIED/);ownerEnvelope=signed(approved,ownerKey);
  for(const patch of [{authenticatedOwnerId:"foreign"},{reservationId:""},{reservedMicroUsd:1},{subjectHash:"sha256:"+"f".repeat(64)},{packet:{...approved.packet,inputs:[{...approved.packet.inputs[0],baseSha:"f".repeat(40)}]}},{packet:{...approved.packet,allowed_capabilities:["protected_file_write"]}}])await assert.rejects(new RepositoryCodingGovernor(store,policy,{...trust,async resolveVerifiedApproval(){return {...approved,...patch} as any}},()=>now).admit(req),/OWNER_APPROVAL_DENIED/);
  const [a,b]=await Promise.all([runtime.admit(req),runtime.admit(req)]);assert.equal(a.permit.permitId,b.permit.permitId);assert.equal(a.canonicalVersion,12);assert.equal(await store.get("canonical_version"),12);
  assert.equal(await runtime.resolvePermit({request:req,permitId:a.permit.permitId,leaseId:"none",subjectHash:req.subjectHash}),null);
  assert.equal(a.permit.maximumCostUsd,0);assert.deepEqual(a.permit.scopes,["repo:fixture/product:"+req.baseSha+":src/value.ts"]);
  await assert.rejects(runtime.admit({...req,manifestDigest:"f".repeat(64)}),/OWNER_APPROVAL_DENIED/);
  const changed={...req,idempotencyKey:"idem-b"};const changedDigest=await repositoryCodingDigest(changed);
  await assert.rejects(new RepositoryCodingGovernor(store,policy,{...trust,async resolveVerifiedApproval(){return {...approved,requestDigest:changedDigest}}},()=>now).admit(changed),/RESERVATION_REPLAY/);
  const claim={permitId:a.permit.permitId,claimRef:"claim-a",requestDigest:digest};
  await assert.rejects(new RepositoryCodingGovernor(store,policy,{...trust,async resolveVerifiedRunner(){return {verified:true,runnerId:"foreign",claimId:"claim-a",permitId:a.permit.permitId,requestDigest:digest,expiresAt:expiry}}},()=>now).claim(claim),/RUNNER_DENIED/);
  const leased=await runtime.claim(claim);assert.equal(leased.state,"CLAIMED");assert.equal(leased.canonicalVersion,13);assert.equal((await runtime.claim(claim)).lease?.leaseId,leased.lease?.leaseId);
  await assert.rejects(runtime.claim({...claim,claimRef:"other-claim"}),/LEASE_REPLAY_CONFLICT/);
  assert.equal((await runtime.resolvePermit({request:req,permitId:a.permit.permitId,leaseId:leased.lease!.leaseId,subjectHash:req.subjectHash}))?.permitId,a.permit.permitId);
  assert.equal(await runtime.resolvePermit({request:req,permitId:a.permit.permitId,leaseId:leased.lease!.leaseId,subjectHash:"sha256:"+"f".repeat(64)}),null);
  store.close();store=new SqliteCanonicalStore(path);runtime=new RepositoryCodingGovernor(store,policy,trust,()=>now);
  const durable=await runtime.readback(req);assert.equal(durable?.lease?.leaseId,leased.lease?.leaseId);
  // Resume the same work/lease after transport disconnect and fresh runtime
  // construction, with a signed monotonic checkpoint and bounded renewal.
  const progressInput={permitId:a.permit.permitId,leaseId:leased.lease!.leaseId,requestDigest:digest,progressRef:"progress-a"};
  now+=10000;
  progress={verified:true,progressRef:"progress-a",tenantId:req.tenantId,projectId:req.projectId,runnerId:policy.runnerId,claimId:"claim-a",permitId:a.permit.permitId,leaseId:leased.lease!.leaseId,requestDigest:digest,sequence:1,checkpointDigest:"3".repeat(64),observedAt:iso(now),expiresAt:expiry,consumedMicroUsd:0,elapsedMs:10000};
  const validProgress={...progress};
  for(const patch of [{tenantId:"foreign"},{runnerId:"foreign"},{leaseId:"other"},{requestDigest:"f".repeat(64)},{consumedMicroUsd:1},{elapsedMs:10001},{sequence:2},{checkpointDigest:"invalid"},{rawToken:"must-not-store"}]){
    progress={...validProgress,...patch};await assert.rejects(runtime.checkpoint(progressInput),/PROGRESS_(DENIED|ORDER_DENIED)/);
  }
  progress=validProgress;
  const checkpointed=await runtime.checkpoint(progressInput);
  assert.equal(checkpointed.progress?.sequence,1);
  assert.equal(checkpointed.lease?.leaseId,leased.lease?.leaseId);
  assert.ok(Date.parse(checkpointed.lease!.expiresAt)>Date.parse(leased.lease!.expiresAt));
  assert.equal((await runtime.checkpoint(progressInput)).canonicalVersion,checkpointed.canonicalVersion);
  progress={...validProgress,checkpointDigest:"4".repeat(64)};
  await assert.rejects(runtime.checkpoint(progressInput),/REPLAY_CONFLICT/);
  progress=validProgress;
  store.close();store=new SqliteCanonicalStore(path);runtime=new RepositoryCodingGovernor(store,policy,trust,()=>now);
  assert.equal((await runtime.readback(req))?.progress?.checkpointDigest,validProgress.checkpointDigest);
  assert.equal((await runtime.claim(claim)).lease?.leaseId,leased.lease?.leaseId);
  const receiptInput={permitId:a.permit.permitId,leaseId:leased.lease!.leaseId,receiptRef:"receipt-a",requestDigest:digest};
  const valid={verified:true,receiptRef:"receipt-a",verifierId:"verifier-a",permitId:a.permit.permitId,leaseId:leased.lease!.leaseId,requestDigest:digest,runtimeRequestDigest:req.runtimeRequestDigest,manifestDigest:req.manifestDigest,patchDigest:req.patchDigest,tenantId:req.tenantId,projectId:req.projectId,repository:req.repository,baseSha:req.baseSha,headSha:"f".repeat(40),paths:req.paths,diffSha:"1".repeat(64),durationMs:10000,measuredCostMicroUsd:0,costBasis:"actual",testsPassed:true,buildPassed:true};
  for(const patch of [{verifierId:policy.runnerId},{tenantId:"foreign"},{paths:["other.ts"]},{headSha:req.baseSha},{manifestDigest:"f".repeat(64)},{runtimeRequestDigest:"f".repeat(64)},{durationMs:NaN},{durationMs:120001},{durationMs:9999},{measuredCostMicroUsd:1},{costBasis:"unknown"},{testsPassed:false}]){independent={...valid,...patch};await assert.rejects(runtime.recordVerified(receiptInput),/RECEIPT_DENIED/)}
  independent=valid;
  await assert.rejects(new RepositoryCodingGovernor(store,policy,{...trust,async resolveIndependentReceipt(){return checked(signed(valid,ownerKey),verifierKey)}},()=>now).recordVerified(receiptInput),/RECEIPT_DENIED/);
  const complete=await runtime.recordVerified(receiptInput);assert.equal(complete.state,"VERIFIED");assert.equal(complete.canonicalVersion,15);assert.equal(await store.get("canonical_version"),15);
  store.close();store=new SqliteCanonicalStore(path);runtime=new RepositoryCodingGovernor(store,policy,trust,()=>now);
  assert.equal((await runtime.recordVerified(receiptInput)).receipt?.receiptRef,"receipt-a");assert.equal(await runtime.resolvePermit({request:req,permitId:a.permit.permitId,leaseId:leased.lease!.leaseId,subjectHash:req.subjectHash}),null);assert.equal(await store.get("canonical_version"),15);
  independent={...valid,diffSha:"2".repeat(64)};await assert.rejects(runtime.recordVerified(receiptInput),/RECEIPT_REPLAY_CONFLICT/);
  const second={...req,approvalRef:"approval-b",decisionRecordRef:"decision-b",workPacketRef:"packet-b",idempotencyKey:"idem-b"};
  const secondDigest=await repositoryCodingDigest(second);
  const secondTrust={...trust,async resolveVerifiedApproval(){return {...approved,approvalRef:second.approvalRef,requestDigest:secondDigest,reservationId:"reserve-b",candidateBinding:{...approved.candidateBinding,workPacketRef:second.workPacketRef},decision:{...approved.decision,decision_id:second.decisionRecordRef},packet:{...approved.packet,decision_id:second.decisionRecordRef,action_id:second.workPacketRef}}}};
  const secondRuntime=new RepositoryCodingGovernor(store,policy,secondTrust,()=>now);
  const x=await secondRuntime.admit(second);const y=await secondRuntime.claim({permitId:x.permit.permitId,claimRef:"claim-b",requestDigest:secondDigest});
  now+=61000;assert.equal((await secondRuntime.readback(second))?.state,"EXPIRED");
  independent={...valid,permitId:x.permit.permitId,leaseId:y.lease!.leaseId,requestDigest:secondDigest};
  await assert.rejects(secondRuntime.recordVerified({permitId:x.permit.permitId,leaseId:y.lease!.leaseId,receiptRef:"receipt-a",requestDigest:secondDigest}),/RECEIPT_DENIED/);
  store.close();store=new SqliteCanonicalStore(path);const reopened=new RepositoryCodingGovernor(store,policy,secondTrust,()=>now);
  assert.equal((await reopened.readback(second))?.state,"EXPIRED");
  assert.equal((await new RepositoryCodingGovernor(store,policy,trust,()=>now).readback(req))?.state,"VERIFIED");
  // Nonzero fixture budget is exclusively local. The exact owner reservation
  // must bind it; signed cumulative accounting cannot decrease, exceed, or
  // claim an independent final cost smaller than the checkpoint.
  const paid={...req,approvalRef:"approval-c",decisionRecordRef:"decision-c",workPacketRef:"packet-c",idempotencyKey:"idem-c",budgetMicroUsd:100,expiresAt:iso(now+120000)};
  const paidDigest=await repositoryCodingDigest(paid), paidPolicy={...policy,maximumBudgetMicroUsd:100};
  const paidApproved={...approved,approvalRef:paid.approvalRef,requestDigest:paidDigest,reservationId:"reserve-c",reservedMicroUsd:100,expiresAt:paid.expiresAt,candidateBinding:{...approved.candidateBinding,workPacketRef:paid.workPacketRef},decision:{...approved.decision,decision_id:paid.decisionRecordRef},packet:{...approved.packet,decision_id:paid.decisionRecordRef,action_id:paid.workPacketRef,budget:{...approved.packet.budget,max_cost_usd:0.0001}}};
  const paidTrust:RepositoryCodingTrust={...trust,async resolveVerifiedApproval(){return checked(signed(paidApproved,ownerKey),ownerKey)},async resolveVerifiedRunner(input){return checked(signed({verified:true,runnerId:policy.runnerId,claimId:input.claimRef,permitId:input.permitId,requestDigest:paidDigest,expiresAt:paid.expiresAt},runnerKey),runnerKey)}};
  const paidRuntime=new RepositoryCodingGovernor(store,paidPolicy,paidTrust,()=>now),pa=await paidRuntime.admit(paid);
  const pl=await paidRuntime.claim({permitId:pa.permit.permitId,claimRef:"claim-c",requestDigest:paidDigest});
  const pi={permitId:pa.permit.permitId,leaseId:pl.lease!.leaseId,requestDigest:paidDigest,progressRef:"progress-c"};
  now+=1000;progress={...validProgress,progressRef:"progress-c",claimId:"claim-c",permitId:pi.permitId,leaseId:pi.leaseId,requestDigest:paidDigest,sequence:1,observedAt:iso(now),expiresAt:paid.expiresAt,consumedMicroUsd:50,elapsedMs:1000};
  await paidRuntime.checkpoint(pi);
  const p2={...pi,progressRef:"progress-c2"};now+=1000;
  progress={...progress,progressRef:p2.progressRef,sequence:2,observedAt:iso(now),consumedMicroUsd:49,elapsedMs:2000};
  await assert.rejects(paidRuntime.checkpoint(p2),/ORDER_DENIED/);
  progress={...progress,consumedMicroUsd:101};await assert.rejects(paidRuntime.checkpoint(p2),/PROGRESS_DENIED/);
  progress={...progress,consumedMicroUsd:100};await paidRuntime.checkpoint(p2);
  assert.equal(await paidRuntime.resolvePermit({request:paid,permitId:pa.permit.permitId,leaseId:pl.lease!.leaseId,subjectHash:paid.subjectHash}),null);
  const ri={permitId:pi.permitId,leaseId:pi.leaseId,requestDigest:paidDigest,receiptRef:"receipt-paid"};
  independent={...valid,permitId:ri.permitId,leaseId:ri.leaseId,requestDigest:paidDigest,receiptRef:ri.receiptRef,durationMs:2000,measuredCostMicroUsd:99};
  await assert.rejects(paidRuntime.recordVerified(ri),/RECEIPT_DENIED/);
  independent={...independent,measuredCostMicroUsd:100};assert.equal((await paidRuntime.recordVerified(ri)).state,"VERIFIED");
  // Real canonical admission for 100 owner-approved stages; fanout/join,
  // duplicate source receipts and verifier failure without a second queue.
  const stages=Array.from({length:100},(_,i)=>({...req,approvalRef:"dag-approval-"+i,decisionRecordRef:"dag-decision-"+i,workPacketRef:"dag-packet-"+i,idempotencyKey:"dag-idem-"+i,goalId:"dag-goal-"+i,candidateId:"dag-candidate-"+i,expiresAt:iso(now+120000)}));
  const stageDigests=await Promise.all(stages.map(repositoryCodingDigest));
  const planBody={planRef:"dag-plan",tenantId:req.tenantId,projectId:req.projectId,ownerId:req.ownerId,budgetMicroUsd:0,expiresAt:iso(now+120000),stages:stages.map((r,i)=>({stageId:"s"+i,requestDigest:stageDigests[i],maximumBudgetMicroUsd:0,predecessors:i===0?[]:i<3?["s0"]:i===3?["s1","s2"]:["s"+(i-1)]}))};
  let workflowPlan={...planBody,verified:true as const,planDigest:await repositoryCodingDigest(planBody)};
  const dagPolicy={...policy,workflowRequired:true};
  const dagTrust:RepositoryCodingTrust={...trust,async resolveVerifiedWorkflowPlan(){return checked(signed(workflowPlan,ownerKey),ownerKey)},async resolveVerifiedApproval(input){
     const i=stageDigests.indexOf(input.requestDigest);if(i<0)return null;const x=stages[i];return checked(signed({...approved,approvalRef:x.approvalRef,requestDigest:stageDigests[i],reservationId:"dag-reserve-"+i,expiresAt:x.expiresAt,candidateId:x.candidateId,candidateBinding:{...approved.candidateBinding,workPacketRef:x.workPacketRef},decision:{...approved.decision,decision_id:x.decisionRecordRef,goal_id:x.goalId},packet:{...approved.packet,decision_id:x.decisionRecordRef,action_id:x.workPacketRef,goal_id:x.goalId}},ownerKey),ownerKey);
  },async resolveVerifiedRunner(input){return checked(signed({verified:true,runnerId:policy.runnerId,claimId:input.claimRef,permitId:input.permitId,requestDigest:input.requestDigest,expiresAt:planBody.expiresAt},runnerKey),runnerKey)}};
  let dagRuntime=new RepositoryCodingGovernor(store,dagPolicy,dagTrust,()=>now);
  const wr=(i:number,trigger?:string)=>({planRef:workflowPlan.planRef,planDigest:workflowPlan.planDigest,stageId:"s"+i,...(trigger?{triggerReceiptRef:trigger}:{})});
  await assert.rejects(dagRuntime.admit(stages[0]),/WORKFLOW_REQUIRED/);
  const goodPlan=workflowPlan;
  let badBody={...planBody,stages:planBody.stages.map((s,i)=>i===0?{...s,predecessors:["s99"]}:s)};
  workflowPlan={...badBody,verified:true,planDigest:await repositoryCodingDigest(badBody)};
  await assert.rejects(dagRuntime.admitSuccessor(stages[0],wr(0)),/CYCLE_OR_EDGE_DENIED/);
  badBody={...planBody,stages:planBody.stages.map((s,i)=>i===0?{...s,maximumBudgetMicroUsd:1}:s)};
  workflowPlan={...badBody,verified:true,planDigest:await repositoryCodingDigest(badBody)};
  await assert.rejects(dagRuntime.admitSuccessor(stages[0],wr(0)),/WORKFLOW_BUDGET_DENIED/);
  workflowPlan=goodPlan;
  await assert.rejects(dagRuntime.admitSuccessor(stages[1],wr(1,"dag-receipt-0")),/PREDECESSOR_NOT_VERIFIED/);
  const before=await store.get<number>("canonical_version");
  const finish=async(i:number,trigger?:string,breakVerifier=false)=>{
   const [stage,replay]=await Promise.all([dagRuntime.admitSuccessor(stages[i],wr(i,trigger)),dagRuntime.admitSuccessor(stages[i],wr(i,trigger))]);
   assert.equal(stage.permit.permitId,replay.permit.permitId);
   assert.equal(stage.workflowBinding?.stageId,"s"+i);
   assert.equal(stage.workflowBinding?.predecessorReceiptRefs.length,planBody.stages[i].predecessors.length);
   const claim=await dagRuntime.claim({permitId:stage.permit.permitId,claimRef:"dag-claim-"+i,requestDigest:stageDigests[i]});
   const ri={permitId:stage.permit.permitId,leaseId:claim.lease!.leaseId,receiptRef:"dag-receipt-"+i,requestDigest:stageDigests[i]};
   independent={...valid,permitId:ri.permitId,leaseId:ri.leaseId,requestDigest:ri.requestDigest,receiptRef:ri.receiptRef,durationMs:0,measuredCostMicroUsd:0,testsPassed:!breakVerifier};
   if(breakVerifier){await assert.rejects(dagRuntime.recordVerified(ri),/RECEIPT_DENIED/);return {stage,ri};}
   const result=await dagRuntime.recordVerified(ri);assert.equal(result.state,"VERIFIED");return {stage,ri};
  };
  await finish(0);await finish(1,"dag-receipt-0");
  await assert.rejects(dagRuntime.admitSuccessor(stages[3],wr(3,"dag-receipt-1")),/PREDECESSOR_NOT_VERIFIED/);
  const broken=await finish(2,"dag-receipt-0",true);
  await assert.rejects(dagRuntime.admitSuccessor(stages[3],wr(3,"dag-receipt-1")),/PREDECESSOR_NOT_VERIFIED/);
  independent={...independent,testsPassed:true};await dagRuntime.recordVerified(broken.ri);
  await assert.rejects(dagRuntime.admitSuccessor(stages[3],wr(3,"forged-receipt")),/TRIGGER_DENIED/);
  store.close();store=new SqliteCanonicalStore(path);dagRuntime=new RepositoryCodingGovernor(store,dagPolicy,dagTrust,()=>now);
  await finish(3,"dag-receipt-2");
  for(let i=4;i<100;i++)await finish(i,"dag-receipt-"+(i-1));
  assert.equal(await store.get("canonical_version"),before!+300);
  assert.equal((await dagRuntime.readback(stages[99]))?.state,"VERIFIED");
 }finally{store.close();rmSync(root,{recursive:true,force:true})}
});
