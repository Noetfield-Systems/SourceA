/** Repository-coding class of the existing ExecutiveGovernor DO authority.
 * Default disabled, no route. Uses the same canonical storage transaction.
 * The existing authenticated owner/approval, signer and verifier ports must be
 * commissioned by their actual owners. Ingress HMAC and model proposals are
 * not execution authority. No scheduler, independent registry, resource or key. */
type StoreTransaction={get<T>(key:string):Promise<T|undefined>;put<T>(key:string,value:T):Promise<void>};
export interface CanonicalGovernorStorage extends StoreTransaction {transaction<T>(fn:(tx:StoreTransaction)=>Promise<T>):Promise<T>}
type Scope={tenantId:string;projectId:string;repository:string;baseSha:string;paths:readonly string[]};
export type RepositoryCodingRequest=Scope&Readonly<{
 ownerId:string;goalId:string;candidateId:string;approvalRef:string;decisionRecordRef:string;workPacketRef:string;
 subjectHash:string;runtimeRequestDigest:string;manifestDigest:string;patchDigest:string;operations:readonly string[];
 budgetMicroUsd:number;expiresAt:string;idempotencyKey:string;
}>;
type VerifiedApproval=Readonly<{
 verified:true;approvalRef:string;requestDigest:string;authenticatedOwnerId:string;
 decision:{schema:"noetfield.executive.decision_record.v0";decision_id:string;decision_class:"REPOSITORY_CODING";goal_id:string;status:"APPROVED";founder_decision:true;zone:"GREEN";policy_version:string};
 packet:{schema:"noetfield.executive.work_packet.v0";action_id:string;decision_id:string;goal_id:string;status:"OPEN";executor_class:"bounded_repository_executor";inputs:readonly [Scope&{runtimeRequestDigest:string;manifestDigest:string;patchDigest:string;operations:readonly string[]}];allowed_capabilities:readonly string[];forbidden_capabilities:readonly string[];budget:{max_attempts:number;max_minutes:number;max_cost_usd:number;max_fanout:number}};
 subjectHash:string;candidateId:string;issuerRef:string;authorityHash:string;candidateBinding:{runtimeRequestDigest:string;manifestDigest:string;workPacketRef:string};
 reservationId:string;reservedMicroUsd:number;expiresAt:string;verificationReceiptRef:string;
}>;
type Lease=Readonly<{leaseId:string;runnerId:string;claimId:string;expiresAt:string;startedAt:string}>;
export type CodingProgress=Readonly<{verified:true;progressRef:string;tenantId:string;projectId:string;runnerId:string;claimId:string;permitId:string;leaseId:string;requestDigest:string;sequence:number;checkpointDigest:string;observedAt:string;expiresAt:string;consumedMicroUsd:number;elapsedMs:number}>;
export type VerifiedWorkflowPlan=Readonly<{verified:true;planRef:string;planDigest:string;tenantId:string;projectId:string;ownerId:string;budgetMicroUsd:number;expiresAt:string;stages:readonly Readonly<{stageId:string;requestDigest:string;predecessors:readonly string[];maximumBudgetMicroUsd:number}>[]}>;
export type WorkflowSuccessor=Readonly<{planRef:string;planDigest:string;stageId:string;triggerReceiptRef?:string}>;
type VerifiedCodingReceipt=Readonly<{
 verified:true;receiptRef:string;verifierId:string;permitId:string;leaseId:string;requestDigest:string;runtimeRequestDigest:string;manifestDigest:string;patchDigest:string;
 tenantId:string;projectId:string;repository:string;baseSha:string;headSha:string;paths:readonly string[];diffSha:string;durationMs:number;
 measuredCostMicroUsd:number;costBasis:"actual";testsPassed:true;buildPassed:true;
}>;
export interface RepositoryCodingTrust {
 resolveVerifiedApproval(input:{approvalRef:string;requestDigest:string}):Promise<VerifiedApproval|null>;
 resolveVerifiedRunner(input:{permitId:string;claimRef:string;requestDigest:string}):Promise<{verified:true;runnerId:string;claimId:string;permitId:string;requestDigest:string;expiresAt:string}|null>;
 resolveVerifiedWorkflowPlan?(input:{planRef:string;planDigest:string}):Promise<VerifiedWorkflowPlan|null>;
 resolveVerifiedProgress?(input:{permitId:string;leaseId:string;progressRef:string;requestDigest:string}):Promise<CodingProgress|null>;
 resolveIndependentReceipt(input:{permitId:string;leaseId:string;receiptRef:string;requestDigest:string}):Promise<VerifiedCodingReceipt|null>;
}
export interface RepositoryCodingPolicy {
 enabled:boolean;workflowRequired?:boolean;tenantId:string;projectId:string;repository:string;allowedPaths:readonly string[];
 issuerRef:string;authorityHash:string;runnerId:string;maximumBudgetMicroUsd:number;maximumLeaseMs:number;policyVersion:string;
}
type PermitRecord=Readonly<{
 schemaVersion:"sinaos.action-permit-ref.v1";permitId:string;issuerRef:string;subjectHash:string;candidateId:string;projectId:string;goalId:string;
 scopes:readonly string[];capabilities:readonly string[];maximumCostUsd:number;issuedAt:string;expiresAt:string;authorityHash:string;
}>;
export type RepositoryCodingRecord=Readonly<{request:RepositoryCodingRequest;requestDigest:string;permit:PermitRecord;approvalReceiptRef:string;reservationId:string;canonicalVersion:number;
 state:"ADMITTED"|"CLAIMED"|"VERIFIED"|"EXPIRED";lease?:Lease;receipt?:VerifiedCodingReceipt;progress?:CodingProgress;maximumRuntimeMs?:number;workflowBinding?:Readonly<{planRef:string;planDigest:string;stageId:string;predecessorReceiptRefs:readonly string[]}>}>;
const HEX64=/^[a-f0-9]{64}$/;const SHA40=/^[a-f0-9]{40}$/;const ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const REPO=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
const safePath=(p:unknown):p is string=>typeof p==="string"&&p.length<=300&&/^[A-Za-z0-9_-][A-Za-z0-9._/-]*$/.test(p)&&p.split("/").every(x=>x&&!x.startsWith("."))&&!p.startsWith("governance/")&&!p.startsWith("secrets/");
const allowedOps=new Set(["apply-reviewed-files-and-local-commit","npm ci","npm test","npm run build","npx vitest run"]);
const same=(a:readonly string[],b:readonly string[])=>a.length===b.length&&[...a].sort().every((x,i)=>x===[...b].sort()[i]);
const finiteMicro=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const future=(s:string,now:number)=>Number.isFinite(Date.parse(s))&&Date.parse(s)>now;
const iso=(n:number)=>new Date(n).toISOString();
function reject(reason:string):never{throw Error(reason);}
const canonical=(v:unknown):string=>{if(v===null||typeof v!=="object")return JSON.stringify(v);if(Array.isArray(v))return "["+v.map(canonical).join(",")+"]";const o=v as Record<string,unknown>;return "{"+Object.keys(o).sort().map(k=>JSON.stringify(k)+":"+canonical(o[k])).join(",")+"}";};
export const repositoryCodingDigest=async(v:unknown)=>[...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(canonical(v))))].map(x=>x.toString(16).padStart(2,"0")).join("");
const key=(id:string)=>"governor:repository-coding:permit:"+id;
const approvalKey=(id:string)=>"governor:repository-coding:approval:"+id;
const reservationKey=(id:string)=>"governor:repository-coding:reservation:"+id;
const idemKey=(r:RepositoryCodingRequest)=>"governor:repository-coding:idem:"+r.tenantId+":"+r.projectId+":"+r.idempotencyKey;
const stageKey=(tenantId:string,projectId:string,planDigest:string,stageId:string)=>"governor:repository-coding:workflow:"+tenantId+":"+projectId+":"+planDigest+":"+stageId;
function workflowPlanBody(p:VerifiedWorkflowPlan){return {planRef:p.planRef,tenantId:p.tenantId,projectId:p.projectId,ownerId:p.ownerId,budgetMicroUsd:p.budgetMicroUsd,expiresAt:p.expiresAt,stages:p.stages};}
export async function validateVerifiedWorkflowPlan(p:VerifiedWorkflowPlan,expected:WorkflowSuccessor,r:RepositoryCodingRequest,policy:RepositoryCodingPolicy,digest:string,now:number){
 if(!p||p.verified!==true||p.planRef!==expected.planRef||p.planDigest!==expected.planDigest||!ID.test(p.planRef)||!HEX64.test(p.planDigest)||p.tenantId!==r.tenantId||p.tenantId!==policy.tenantId||p.projectId!==r.projectId||p.ownerId!==r.ownerId||!finiteMicro(p.budgetMicroUsd)||!future(p.expiresAt,now)||Date.parse(p.expiresAt)<Date.parse(r.expiresAt)||!Array.isArray(p.stages)||p.stages.length<1||p.stages.length>100)reject("REPOSITORY_CODING_WORKFLOW_PLAN_DENIED");
 if(await repositoryCodingDigest(workflowPlanBody(p))!==p.planDigest)reject("REPOSITORY_CODING_WORKFLOW_PLAN_DENIED");
 const byId=new Map<string,VerifiedWorkflowPlan["stages"][number]>(),digests=new Set<string>();let total=0;
 for(const s of p.stages){
  if(!s||!ID.test(s.stageId)||byId.has(s.stageId)||!HEX64.test(s.requestDigest)||digests.has(s.requestDigest)||!Array.isArray(s.predecessors)||s.predecessors.length>99||new Set(s.predecessors).size!==s.predecessors.length||!s.predecessors.every((x:unknown)=>typeof x==="string"&&ID.test(x))||!finiteMicro(s.maximumBudgetMicroUsd))reject("REPOSITORY_CODING_WORKFLOW_PLAN_DENIED");
  byId.set(s.stageId,s);digests.add(s.requestDigest);total+=s.maximumBudgetMicroUsd;if(!finiteMicro(total)||total>p.budgetMicroUsd)reject("REPOSITORY_CODING_WORKFLOW_BUDGET_DENIED");
 }
 const visiting=new Set<string>(),finished=new Set<string>();
 function visit(id:string){if(finished.has(id))return;if(visiting.has(id)||!byId.has(id))reject("REPOSITORY_CODING_WORKFLOW_CYCLE_OR_EDGE_DENIED");visiting.add(id);for(const predecessor of byId.get(id)!.predecessors)visit(predecessor);visiting.delete(id);finished.add(id);}
 for(const id of byId.keys())visit(id);
 const stage=byId.get(expected.stageId);
 if(!stage||stage.requestDigest!==digest||r.budgetMicroUsd>stage.maximumBudgetMicroUsd||(!stage.predecessors.length&&expected.triggerReceiptRef)|| (stage.predecessors.length>0&&(!expected.triggerReceiptRef||!ID.test(expected.triggerReceiptRef))))reject("REPOSITORY_CODING_WORKFLOW_STAGE_DENIED");
 return {stage,byId};
}
const scopeNames=(r:RepositoryCodingRequest)=>r.paths.map(x=>"repo:"+r.repository+":"+r.baseSha+":"+x).sort();
const capabilityNames=(r:RepositoryCodingRequest)=>r.operations.map(x=>"repository-coding:"+x).sort();
function validateRequest(r:RepositoryCodingRequest,p:RepositoryCodingPolicy,now:number){
 if(!p.enabled)reject("REPOSITORY_CODING_DISABLED");
 if(!r||typeof r!=="object"||Object.keys(r).sort().join(",")!==["tenantId","projectId","repository","baseSha","paths","ownerId","goalId","candidateId","approvalRef","decisionRecordRef","workPacketRef","subjectHash","runtimeRequestDigest","manifestDigest","patchDigest","operations","budgetMicroUsd","expiresAt","idempotencyKey"].sort().join(",")||
   ![r.tenantId,r.projectId,r.ownerId,r.goalId,r.candidateId,r.approvalRef,r.decisionRecordRef,r.workPacketRef,r.idempotencyKey,p.runnerId].every(x=>typeof x==="string"&&ID.test(x))||
   r.tenantId!==p.tenantId||r.projectId!==p.projectId||r.repository!==p.repository||!REPO.test(r.repository)||r.repository.includes("..")||
   !SHA40.test(r.baseSha)||!Array.isArray(r.paths)||r.paths.length<1||r.paths.length>20||!r.paths.every(safePath)||new Set(r.paths).size!==r.paths.length||!r.paths.every(x=>p.allowedPaths.includes(x))||
   !Array.isArray(r.operations)||r.operations.length<3||r.operations.length>8||new Set(r.operations).size!==r.operations.length||!r.operations.every(x=>allowedOps.has(x))||
   r.operations[0]!=="apply-reviewed-files-and-local-commit"||r.operations[1]!=="npm ci"||!r.operations.includes("npm run build")||!r.operations.some(x=>x==="npm test"||x==="npx vitest run")||
   !HEX64.test(r.runtimeRequestDigest)||!HEX64.test(r.manifestDigest)||!HEX64.test(r.patchDigest)||!/^sha256:[a-f0-9]{64}$/.test(r.subjectHash)||!/^sha256:[a-f0-9]{64}$/.test(p.authorityHash)||
   !finiteMicro(r.budgetMicroUsd)||!finiteMicro(p.maximumBudgetMicroUsd)||r.budgetMicroUsd>p.maximumBudgetMicroUsd||
   !finiteMicro(p.maximumLeaseMs)||p.maximumLeaseMs<1000||p.maximumLeaseMs>900000||!p.issuerRef||!p.policyVersion||!future(r.expiresAt,now)||Date.parse(r.expiresAt)-now>900000)reject("REPOSITORY_CODING_SCOPE_DENIED");
}
function sameApproval(a:VerifiedApproval,r:RepositoryCodingRequest,p:RepositoryCodingPolicy,digest:string,now:number){
 const w=a.packet,d=a.decision,input=w.inputs?.[0];
 if(a.verified!==true||a.approvalRef!==r.approvalRef||a.authenticatedOwnerId!==r.ownerId||a.requestDigest!==digest||a.subjectHash!==r.subjectHash||a.candidateId!==r.candidateId||a.issuerRef!==p.issuerRef||a.authorityHash!==p.authorityHash||a.candidateBinding.runtimeRequestDigest!==r.runtimeRequestDigest||a.candidateBinding.manifestDigest!==r.manifestDigest||a.candidateBinding.workPacketRef!==r.workPacketRef||
    !ID.test(a.reservationId)||!finiteMicro(a.reservedMicroUsd)||a.reservedMicroUsd!==r.budgetMicroUsd||!a.verificationReceiptRef||!future(a.expiresAt,now)||Date.parse(a.expiresAt)<Date.parse(r.expiresAt)||
    d.schema!=="noetfield.executive.decision_record.v0"||d.decision_id!==r.decisionRecordRef||d.goal_id!==r.goalId||d.decision_class!=="REPOSITORY_CODING"||d.status!=="APPROVED"||d.founder_decision!==true||d.zone!=="GREEN"||d.policy_version!==p.policyVersion||
    w.schema!=="noetfield.executive.work_packet.v0"||w.action_id!==r.workPacketRef||w.decision_id!==d.decision_id||w.goal_id!==r.goalId||w.status!=="OPEN"||w.executor_class!=="bounded_repository_executor"||w.inputs.length!==1||!input||
    input.tenantId!==r.tenantId||input.projectId!==r.projectId||input.repository!==r.repository||input.baseSha!==r.baseSha||!same(input.paths,r.paths)||input.runtimeRequestDigest!==r.runtimeRequestDigest||input.manifestDigest!==r.manifestDigest||input.patchDigest!==r.patchDigest||input.operations.length!==r.operations.length||input.operations.some((operation,index)=>operation!==r.operations[index])||
    !same(w.allowed_capabilities,capabilityNames(r))||!["protected_file_write","deploy:production","spawn:subagents"].every(x=>w.forbidden_capabilities.includes(x))||
    w.budget.max_attempts!==1||w.budget.max_fanout!==0||!Number.isSafeInteger(w.budget.max_minutes)||w.budget.max_minutes<1||w.budget.max_minutes>15||w.budget.max_cost_usd!==r.budgetMicroUsd/1e6)reject("REPOSITORY_CODING_OWNER_APPROVAL_DENIED");
}
export class RepositoryCodingGovernor {
 constructor(private readonly storage:CanonicalGovernorStorage,private readonly policy:RepositoryCodingPolicy,private readonly trust?:RepositoryCodingTrust,private readonly now:()=>number=Date.now){}
 private enabled(){if(!this.policy.enabled||!this.trust)reject("REPOSITORY_CODING_DISABLED");return this.trust!;}
 async admit(r:RepositoryCodingRequest):Promise<RepositoryCodingRecord>{
  if(this.policy.workflowRequired)reject("REPOSITORY_CODING_WORKFLOW_REQUIRED");return this.#admit(r);
 }
 /** Source-owned verified receipt event requests an admission, never a new
  * scheduler or inheritance of the previous stage's permit. */
 async admitSuccessor(r:RepositoryCodingRequest,w:WorkflowSuccessor):Promise<RepositoryCodingRecord>{
  const trust=this.enabled();if(!this.policy.workflowRequired||!trust.resolveVerifiedWorkflowPlan||!w||!ID.test(w.planRef)||!HEX64.test(w.planDigest)||!ID.test(w.stageId))reject("REPOSITORY_CODING_WORKFLOW_UNCOMMISSIONED");
  const p=await trust.resolveVerifiedWorkflowPlan({planRef:w.planRef,planDigest:w.planDigest});if(!p)reject("REPOSITORY_CODING_WORKFLOW_PLAN_DENIED");
  return this.#admit(r,{ref:w,plan:p});
 }
 async #admit(r:RepositoryCodingRequest,workflow?:{ref:WorkflowSuccessor;plan:VerifiedWorkflowPlan}):Promise<RepositoryCodingRecord>{
  const trust=this.enabled(),now=this.now();validateRequest(r,this.policy,now);
  const digest=await repositoryCodingDigest(r);
  if(workflow)await validateVerifiedWorkflowPlan(workflow.plan,workflow.ref,r,this.policy,digest,now);
  const a=await trust.resolveVerifiedApproval({approvalRef:r.approvalRef,requestDigest:digest});
  if(!a)reject("REPOSITORY_CODING_OWNER_APPROVAL_DENIED");sameApproval(a,r,this.policy,digest,now);
  const permitId="coding-permit-"+digest.slice(0,40);
  return this.storage.transaction(async tx=>{
    const currentNow=this.now();validateRequest(r,this.policy,currentNow);sameApproval(a,r,this.policy,digest,currentNow);
    let workflowKey:string|undefined;
    let workflowBinding:RepositoryCodingRecord["workflowBinding"];
    if(workflow){
     const {stage,byId}=await validateVerifiedWorkflowPlan(workflow.plan,workflow.ref,r,this.policy,digest,currentNow);
     workflowKey=stageKey(r.tenantId,r.projectId,workflow.plan.planDigest,stage.stageId);
     let triggered=stage.predecessors.length===0;
     const predecessorReceiptRefs:string[]=[];
     for(const predecessorId of stage.predecessors){
      const priorId=await tx.get<string>(stageKey(r.tenantId,r.projectId,workflow.plan.planDigest,predecessorId));
      const prior=priorId?await tx.get<RepositoryCodingRecord>(key(priorId)):undefined;
      if(!prior||prior.requestDigest!==byId.get(predecessorId)!.requestDigest||prior.state!=="VERIFIED"||!prior.receipt||prior.receipt.verified!==true||prior.receipt.tenantId!==r.tenantId||prior.receipt.projectId!==r.projectId||prior.receipt.permitId!==prior.permit.permitId||prior.receipt.leaseId!==prior.lease?.leaseId)reject("REPOSITORY_CODING_WORKFLOW_PREDECESSOR_NOT_VERIFIED");
      predecessorReceiptRefs.push(prior.receipt.receiptRef);
      if(prior.receipt.receiptRef===workflow.ref.triggerReceiptRef)triggered=true;
     }
     if(!triggered)reject("REPOSITORY_CODING_WORKFLOW_TRIGGER_DENIED");
     workflowBinding={planRef:workflow.ref.planRef,planDigest:workflow.plan.planDigest,stageId:stage.stageId,predecessorReceiptRefs};
     const stagePermit=await tx.get<string>(workflowKey);if(stagePermit){const row=await tx.get<RepositoryCodingRecord>(key(stagePermit));if(!row||row.requestDigest!==digest||!row.workflowBinding||await repositoryCodingDigest(row.workflowBinding)!==await repositoryCodingDigest(workflowBinding))reject("REPOSITORY_CODING_WORKFLOW_REPLAY_CONFLICT");return row;}
    }
    const existing=await tx.get<string>(idemKey(r));
    if(existing){const row=await tx.get<RepositoryCodingRecord>(key(existing));if(!row||row.requestDigest!==digest||workflowKey)reject("REPOSITORY_CODING_REPLAY_CONFLICT");return row;}
    if(await tx.get(approvalKey(r.approvalRef))||await tx.get(reservationKey(a.reservationId)))reject("REPOSITORY_CODING_RESERVATION_REPLAY");
    const version=(await tx.get<number>("canonical_version")??1)+1;if(!Number.isSafeInteger(version))reject("REPOSITORY_CODING_VERSION_INVALID");
    const permit:PermitRecord={schemaVersion:"sinaos.action-permit-ref.v1",permitId,issuerRef:a.issuerRef,subjectHash:a.subjectHash,candidateId:r.candidateId,projectId:r.projectId,goalId:r.goalId,scopes:scopeNames(r),capabilities:capabilityNames(r),maximumCostUsd:r.budgetMicroUsd/1e6,issuedAt:iso(currentNow),expiresAt:r.expiresAt,authorityHash:a.authorityHash};
    const row:RepositoryCodingRecord={request:r,requestDigest:digest,permit,approvalReceiptRef:a.verificationReceiptRef,reservationId:a.reservationId,canonicalVersion:version,state:"ADMITTED",maximumRuntimeMs:a.packet.budget.max_minutes*60000,...(workflowBinding?{workflowBinding}:{})};
    await tx.put(key(permitId),row);await tx.put(idemKey(r),permitId);await tx.put(approvalKey(r.approvalRef),permitId);await tx.put(reservationKey(a.reservationId),permitId);if(workflowKey)await tx.put(workflowKey,permitId);await tx.put("canonical_version",version);
    return row;
  });
 }
 async claim(input:{permitId:string;claimRef:string;requestDigest:string}):Promise<RepositoryCodingRecord>{
  const trust=this.enabled(),now=this.now(),runner=await trust.resolveVerifiedRunner(input);
  if(!runner||runner.verified!==true||runner.runnerId!==this.policy.runnerId||runner.permitId!==input.permitId||runner.requestDigest!==input.requestDigest||!ID.test(runner.claimId)||!future(runner.expiresAt,now))reject("REPOSITORY_CODING_RUNNER_DENIED");
  return this.storage.transaction(async tx=>{
   const row=await tx.get<RepositoryCodingRecord>(key(input.permitId));if(!row||row.requestDigest!==input.requestDigest)reject("REPOSITORY_CODING_PERMIT_NOT_FOUND");
   const currentNow=this.now();validateRequest(row.request,this.policy,currentNow);if(!future(runner.expiresAt,currentNow))reject("REPOSITORY_CODING_RUNNER_DENIED");
   if(row.state==="EXPIRED")reject("REPOSITORY_CODING_LEASE_EXPIRED");
   if(row.state==="VERIFIED")return row;
   if(row.lease){if(row.lease.claimId!==runner.claimId||row.lease.runnerId!==runner.runnerId||!future(row.lease.expiresAt,currentNow))reject("REPOSITORY_CODING_LEASE_REPLAY_CONFLICT");return row;}
   const lease={leaseId:"coding-lease-"+(await repositoryCodingDigest({permitId:input.permitId,runnerId:runner.runnerId,claimId:runner.claimId})).slice(0,40),runnerId:runner.runnerId,claimId:runner.claimId,startedAt:iso(currentNow),expiresAt:iso(Math.min(Date.parse(row.permit.expiresAt),Date.parse(runner.expiresAt),currentNow+this.policy.maximumLeaseMs,currentNow+(row.maximumRuntimeMs??this.policy.maximumLeaseMs)))};
   const version=(await tx.get<number>("canonical_version")??1)+1;const next:RepositoryCodingRecord={...row,state:"CLAIMED",lease,canonicalVersion:version};await tx.put(key(input.permitId),next);await tx.put("canonical_version",version);return next;
  });
 }
 /** A runner-authenticated checkpoint is a resume pointer, not a completion receipt.
  * Lease renewal cannot extend founder approval, approved total runtime, or
  * original permit. A retry replays the same checkpoint; a new attempt needs a
  * new independently authorized WorkPacket/reservation (max_attempts remains 1). */
 async checkpoint(input:{permitId:string;leaseId:string;progressRef:string;requestDigest:string}):Promise<RepositoryCodingRecord>{
  const trust=this.enabled();
  if(!trust.resolveVerifiedProgress||!input||Object.keys(input).sort().join(",")!==["permitId","leaseId","progressRef","requestDigest"].sort().join(",")||!ID.test(input.progressRef))reject("REPOSITORY_CODING_PROGRESS_UNCOMMISSIONED");
  const progress=await trust.resolveVerifiedProgress(input);
  if(!progress||Object.keys(progress).sort().join(",")!==["verified","progressRef","tenantId","projectId","runnerId","claimId","permitId","leaseId","requestDigest","sequence","checkpointDigest","observedAt","expiresAt","consumedMicroUsd","elapsedMs"].sort().join(",")||progress.verified!==true||progress.progressRef!==input.progressRef||progress.permitId!==input.permitId||progress.leaseId!==input.leaseId||progress.requestDigest!==input.requestDigest)reject("REPOSITORY_CODING_PROGRESS_DENIED");
  return this.storage.transaction(async tx=>{
   const row=await tx.get<RepositoryCodingRecord>(key(input.permitId)),currentNow=this.now();
   if(!row||row.state!=="CLAIMED"||!row.lease||row.requestDigest!==input.requestDigest||row.lease.leaseId!==input.leaseId||!future(row.permit.expiresAt,currentNow)||!future(row.lease.expiresAt,currentNow))reject("REPOSITORY_CODING_PROGRESS_DENIED");
   const l=row.lease,r=row.request,prior=row.progress;
   const started=Date.parse(l.startedAt),maxRuntime=row.maximumRuntimeMs??this.policy.maximumLeaseMs,at=Date.parse(progress.observedAt);
   const deadline=Math.min(Date.parse(row.permit.expiresAt),started+maxRuntime);
   if(progress.tenantId!==r.tenantId||progress.projectId!==r.projectId||progress.runnerId!==l.runnerId||progress.claimId!==l.claimId||!Number.isFinite(started)||currentNow>=deadline||
       !Number.isSafeInteger(progress.sequence)||progress.sequence<1||!HEX64.test(progress.checkpointDigest)||!Number.isFinite(at)||at<started||at>currentNow||currentNow-at>this.policy.maximumLeaseMs||
       !future(progress.expiresAt,currentNow)||!finiteMicro(progress.consumedMicroUsd)||progress.consumedMicroUsd>r.budgetMicroUsd||
       !Number.isSafeInteger(progress.elapsedMs)||progress.elapsedMs<0||progress.elapsedMs>maxRuntime||progress.elapsedMs>currentNow-started)reject("REPOSITORY_CODING_PROGRESS_DENIED");
   if(prior&&progress.sequence===prior.sequence){
    if(await repositoryCodingDigest(prior)!==await repositoryCodingDigest(progress))reject("REPOSITORY_CODING_PROGRESS_REPLAY_CONFLICT");
    return row;
   }
   if(progress.sequence!==(prior?.sequence??0)+1||(prior&&(progress.consumedMicroUsd<prior.consumedMicroUsd||progress.elapsedMs<prior.elapsedMs||at<Date.parse(prior.observedAt))))reject("REPOSITORY_CODING_PROGRESS_ORDER_DENIED");
   // Reject exhausted budget except zero-budget bounded no-cost work. A zero
   // budget cannot increase consumption; a positive budget has no headroom at equality.
   const exhausted=r.budgetMicroUsd>0&&progress.consumedMicroUsd===r.budgetMicroUsd;
   const nextExpiry=Math.min(deadline,Date.parse(progress.expiresAt),currentNow+this.policy.maximumLeaseMs);
   if(nextExpiry<=currentNow)reject("REPOSITORY_CODING_PROGRESS_DENIED");
   const version=(await tx.get<number>("canonical_version")??1)+1;
   if(!Number.isSafeInteger(version))reject("REPOSITORY_CODING_VERSION_INVALID");
   const next:RepositoryCodingRecord={...row,progress,lease:{...l,expiresAt:iso(exhausted?Math.min(Date.parse(l.expiresAt),nextExpiry):nextExpiry)},canonicalVersion:version};
   await tx.put(key(input.permitId),next);await tx.put("canonical_version",version);return next;
  });
 }
 async recordVerified(input:{permitId:string;leaseId:string;receiptRef:string;requestDigest:string}):Promise<RepositoryCodingRecord>{
  const trust=this.enabled(),now=this.now(),receipt=await trust.resolveIndependentReceipt(input);
  if(!receipt||receipt.verified!==true||receipt.receiptRef!==input.receiptRef||receipt.permitId!==input.permitId||receipt.leaseId!==input.leaseId||receipt.requestDigest!==input.requestDigest)reject("REPOSITORY_CODING_RECEIPT_DENIED");
  return this.storage.transaction(async tx=>{
   const row=await tx.get<RepositoryCodingRecord>(key(input.permitId));if(!row||!row.lease||row.requestDigest!==input.requestDigest||row.lease.leaseId!==input.leaseId)reject("REPOSITORY_CODING_RECEIPT_DENIED");
   if(row.state==="EXPIRED")reject("REPOSITORY_CODING_RECEIPT_DENIED");
   if(row.state==="VERIFIED"){if(await repositoryCodingDigest(row.receipt)!==await repositoryCodingDigest(receipt))reject("REPOSITORY_CODING_RECEIPT_REPLAY_CONFLICT");return row;}
   const r=row.request,l=row.lease,currentNow=this.now();
   if(!future(l.expiresAt,currentNow)||!future(row.permit.expiresAt,currentNow)||receipt.verifierId===l.runnerId||!ID.test(receipt.verifierId)||receipt.tenantId!==r.tenantId||receipt.projectId!==r.projectId||receipt.repository!==r.repository||receipt.baseSha!==r.baseSha||receipt.headSha===r.baseSha||!SHA40.test(receipt.headSha)||!same(receipt.paths,r.paths)||receipt.runtimeRequestDigest!==r.runtimeRequestDigest||receipt.patchDigest!==r.patchDigest||receipt.manifestDigest!==r.manifestDigest||!HEX64.test(receipt.diffSha)||!Number.isSafeInteger(receipt.durationMs)||receipt.durationMs<0||receipt.durationMs>(row.maximumRuntimeMs??this.policy.maximumLeaseMs)||receipt.durationMs<(row.progress?.elapsedMs??0)||(l.startedAt&&receipt.durationMs>currentNow-Date.parse(l.startedAt))||receipt.costBasis!=="actual"||!finiteMicro(receipt.measuredCostMicroUsd)||receipt.measuredCostMicroUsd>r.budgetMicroUsd||receipt.measuredCostMicroUsd<(row.progress?.consumedMicroUsd??0)||receipt.testsPassed!==true||receipt.buildPassed!==true)reject("REPOSITORY_CODING_RECEIPT_DENIED");
   const version=(await tx.get<number>("canonical_version")??1)+1;const next:RepositoryCodingRecord={...row,state:"VERIFIED",receipt,canonicalVersion:version};await tx.put(key(input.permitId),next);await tx.put("canonical_version",version);return next;
  });
 }
 /** Exact CanonicalActionPermitPort projection for the paired owner runner.
  * No new authorization on terminal, stale or missing claim. */
 async resolvePermit(input:{request:RepositoryCodingRequest;permitId:string;leaseId:string;subjectHash:string}):Promise<PermitRecord|null>{
  const row=await this.readback(input.request);if(!row||row.state!=="CLAIMED"||row.permit.permitId!==input.permitId||row.lease?.leaseId!==input.leaseId||row.permit.subjectHash!==input.subjectHash||!future(row.permit.expiresAt,this.now())||!future(row.lease.expiresAt,this.now())||(row.request.budgetMicroUsd>0&&row.progress?.consumedMicroUsd===row.request.budgetMicroUsd))return null;return row.permit;
 }
 /** Exact private owner readback; no public route or unauthenticated lookup. */
 async readback(r:RepositoryCodingRequest):Promise<RepositoryCodingRecord|null>{
  const trust=this.enabled(),digest=await repositoryCodingDigest(r),owner=await trust.resolveVerifiedApproval({approvalRef:r.approvalRef,requestDigest:digest});
  if(!owner||owner.verified!==true||owner.approvalRef!==r.approvalRef||owner.authenticatedOwnerId!==r.ownerId||owner.requestDigest!==digest)reject("REPOSITORY_CODING_READBACK_DENIED");
  return this.storage.transaction(async tx=>{const id=await tx.get<string>(idemKey(r));if(!id)return null;const row=await tx.get<RepositoryCodingRecord>(key(id));if(!row||row.requestDigest!==digest||row.request.tenantId!==this.policy.tenantId||row.request.projectId!==this.policy.projectId)reject("REPOSITORY_CODING_READBACK_DENIED");if(row.state==="EXPIRED"||row.state==="VERIFIED")return row;if(!future(row.permit.expiresAt,this.now())||(row.lease&&!future(row.lease.expiresAt,this.now()))){const version=(await tx.get<number>("canonical_version")??1)+1;const next:RepositoryCodingRecord={...row,state:"EXPIRED",canonicalVersion:version};await tx.put(key(id),next);await tx.put("canonical_version",version);return next;}return row;});
 }
}
