/** Proposal-only action class in the existing ExecutiveGovernor authority.
 * No HTTP route, new signer, executor, scheduler, or execution permit. */
import { repositoryCodingDigest, type CanonicalGovernorStorage, type RepositoryCodingTrust } from "./repository-coding-governor.ts";
const SHA=/^[a-f0-9]{64}$/,GIT=/^[a-f0-9]{40}$/,ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ACCOUNT="0d0b967b77e2e5535455d39ff3dae72c",ROUTE="cloudflare-primary-worker-ai-binding",MODEL="@cf/zai-org/glm-4.7-flash";
const CAP="repository-coding:proposal-only";
const DENIED=["protected_file_write","repo:write","deploy:production","spawn:subagents","tools:execute"];
const types=new Set(["repository_comprehension","bug_repair","multi_file_feature","refactor_dependency","ci_test_diagnosis","integration_deploy"]);
const canonical=(v:unknown):string=>v===null||typeof v!=="object"?JSON.stringify(v):Array.isArray(v)?"["+v.map(canonical).join(",")+"]":"{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical((v as Record<string,unknown>)[k])).join(",")+"}";
const eq=(a:readonly string[],b:readonly string[])=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const iso=(v:number)=>new Date(v).toISOString();
const future=(v:string,now:number)=>Date.parse(v)>now;
function deny(reason:string):never{throw Error(reason);}
const scopePaths=(r:NativeProposalPermitRequest)=>r.proposal.in_scope_paths.map(p=>"repo:"+r.proposal.repository+":"+r.proposal.base_sha+":"+p).sort();
const safePath=(p:unknown):p is string=>typeof p==="string"&&p.length<=300&&/^[A-Za-z0-9_-][A-Za-z0-9._/-]*$/.test(p)&&p.split("/").every(x=>x&&!x.startsWith(".")&&!/^(secrets?|credentials?|node_modules)(\.|$)/i.test(x))&&!/\.(pem|key|p12|pfx|crt|cer|der)$/i.test(p);
const hashText=async(v:string)=>[...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v)))].map(x=>x.toString(16).padStart(2,"0")).join("");
type SemanticProposal=Readonly<{contract:"noetfield.hdir.native-coding-proposal.v1";tenant_id:string;project_id:string;work_packet_id:string;child_work_id:string;correlation_id:string;idempotency_key:string;repository:string;base_sha:string;in_scope_paths:readonly string[];task_class:string;max_tokens:number;budget_ceiling_usd:0}>;
export type NativeProposalPermitRequest=Readonly<{proposal:SemanticProposal;proposalRequestDigest:string;ownerId:string;goalId:string;candidateId:string;approvalRef:string;decisionRecordRef:string;workPacketRef:string;subjectHash:string;promptDigest:string;expiresAt:string;idempotencyKey:string}>;
type Candidate=Readonly<{candidateId:string;actionType:"native-coding-proposal";description:string;riskClass:"R0";reversible:true;requiredCapabilities:readonly string[];requiredPermitScopes:readonly string[];estimatedCostUsd:0;timeoutMs:number;params:Readonly<Record<string,unknown>>}>;
type DecisionFrame=Readonly<{projectId:string;goalId:string;canonicalHash:string;[key:string]:unknown}>;
export type VerifiedProposalApproval=Readonly<{verified:true;approvalRef:string;requestDigest:string;authenticatedOwnerId:string;issuerRef:string;authorityHash:string;subjectHash:string;verificationReceiptRef:string;expiresAt:string;prompt:string;
 decisionFrame:DecisionFrame;candidate:Candidate;
 decision:{schema:"noetfield.executive.decision_record.v0";decision_id:string;goal_id:string;decision_class:"NATIVE_CODING_PROPOSAL";status:"APPROVED";founder_decision:true;zone:"GREEN";policy_version:string};
 packet:{schema:"noetfield.executive.work_packet.v0";action_id:string;decision_id:string;goal_id:string;status:"OPEN";executor_class:"bounded_native_proposal";inputs:readonly [{proposalRequestDigest:string;tenantId:string;projectId:string;repository:string;baseSha:string;paths:readonly string[];childWorkId:string;promptDigest:string;routeId:string;model:string;maxTokens:number}];allowed_capabilities:readonly string[];forbidden_capabilities:readonly string[];budget:{max_attempts:1;max_minutes:number;max_cost_usd:0;max_fanout:0}}
}>;
export type NativeQuotaReference=Readonly<{sourceRef:string;runId:number;runAttempt:number;artifactId:number;artifactSha256:string;fileSha256:string;centralSourceSha:string}>;
export type VerifiedNativeQuota=Readonly<NativeQuotaReference&{verified:true;schema:"noetfield.workers-ai.account-quota-observation.v1";accountId:string;utcDay:string;observedAt:string;observedUsedNeurons:number;allocationNeurons:10000;analyticsEstimateNotInvoice:true;sharedAllocationNotHardCap:true;authorizationForRuntime:false}>;
type ProposalPermit=Readonly<{schemaVersion:"sinaos.action-permit-ref.v1";permitId:string;issuerRef:string;subjectHash:string;candidateId:string;projectId:string;goalId:string;scopes:readonly string[];capabilities:readonly string[];maximumCostUsd:0;issuedAt:string;expiresAt:string;authorityHash:string}>;
type ProposalLease=Readonly<{leaseId:string;permitId:string;requestDigest:string;runnerId:string;claimId:string;expiresAt:string}>;
export type VerifiedProposalResult=Readonly<{verified:true;receiptRef:string;ownerRequestDigest:string;requestDigest:string;permitId:string;leaseId:string;reservationId:string;tenantId:string;projectId:string;workPacketRef:string;childWorkId:string;status:"PROPOSAL_ONLY"|"PROPOSAL_FAILED";proposalDigest:string|null;persistedAt:string;executionStarted:false;actualCostUsd:null;costStatus:"unreconciled"}>;
export type NativeProposalGovernorRecord=Readonly<{request:NativeProposalPermitRequest;requestDigest:string;permit:ProposalPermit;approvalReceiptRef:string;canonicalVersion:number;state:"ADMITTED"|"CLAIMED"|"PROPOSAL_RECORDED";lease?:ProposalLease;quota?:VerifiedNativeQuota;result?:VerifiedProposalResult}>;
export interface NativeProposalGovernorPolicy {enabled:boolean;tenantId:string;projectId:string;repository:string;allowedPaths:readonly string[];issuerRef:string;authorityHash:string;runnerId:string;maximumLeaseMs:number;policyVersion:string}
export interface NativeProposalGovernorTrust extends Pick<RepositoryCodingTrust,"resolveVerifiedRunner">{
 resolveVerifiedProposalApproval(input:{approvalRef:string;requestDigest:string}):Promise<VerifiedProposalApproval|null>;
 /** Existing authenticated central artifact readback; never accepts a caller's assertion or grants execution. */
 resolveVerifiedQuotaObservation(ref:NativeQuotaReference):Promise<VerifiedNativeQuota|null>;
 resolveVerifiedProposalResult(input:{permitId:string;leaseId:string;requestDigest:string;receiptRef:string}):Promise<VerifiedProposalResult|null>;
}
const recordKey=(id:string)=>"governor:native-proposal:permit:"+id;
const idemKey=(r:NativeProposalPermitRequest)=>"governor:native-proposal:idem:"+r.proposal.tenant_id+":"+r.proposal.project_id+":"+r.idempotencyKey;
const approvalKey=(r:NativeProposalPermitRequest)=>"governor:native-proposal:approval:"+r.approvalRef;
const childKey=(r:NativeProposalPermitRequest)=>"governor:native-proposal:child:"+r.proposal.tenant_id+":"+r.proposal.project_id+":"+r.workPacketRef+":"+r.proposal.child_work_id;
function validateRequest(r:NativeProposalPermitRequest,p:NativeProposalGovernorPolicy,now:number){
 const s=r.proposal;const fields=["contract","tenant_id","project_id","work_packet_id","child_work_id","correlation_id","idempotency_key","repository","base_sha","in_scope_paths","task_class","max_tokens","budget_ceiling_usd"];
 if(!p.enabled||Object.keys(r).sort().join(",")!==["proposal","proposalRequestDigest","ownerId","goalId","candidateId","approvalRef","decisionRecordRef","workPacketRef","subjectHash","promptDigest","expiresAt","idempotencyKey"].sort().join(",")||!s||Object.keys(s).length!==fields.length||!fields.every(k=>Object.hasOwn(s,k))||
  ![r.ownerId,r.goalId,r.candidateId,r.approvalRef,r.decisionRecordRef,r.workPacketRef,r.idempotencyKey,s.tenant_id,s.project_id,s.work_packet_id,s.child_work_id,s.correlation_id,s.idempotency_key,p.runnerId].every(x=>typeof x==="string"&&ID.test(x))||
  s.contract!=="noetfield.hdir.native-coding-proposal.v1"||s.tenant_id!==p.tenantId||s.project_id!==p.projectId||s.repository!==p.repository||s.work_packet_id!==r.workPacketRef||s.idempotency_key!==r.idempotencyKey||
  !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(s.repository)||s.repository.includes("..")||!GIT.test(s.base_sha)||!Array.isArray(s.in_scope_paths)||s.in_scope_paths.length<1||s.in_scope_paths.length>20||new Set(s.in_scope_paths).size!==s.in_scope_paths.length||!s.in_scope_paths.every(x=>safePath(x)&&p.allowedPaths.includes(x))||
  !types.has(s.task_class)||!Number.isSafeInteger(s.max_tokens)||s.max_tokens<1||s.max_tokens>512||s.budget_ceiling_usd!==0||!SHA.test(r.proposalRequestDigest)||!SHA.test(r.promptDigest)||!/^sha256:[a-f0-9]{64}$/.test(r.subjectHash)||!/^sha256:[a-f0-9]{64}$/.test(p.authorityHash)||!p.issuerRef||!p.policyVersion||
  !Number.isSafeInteger(p.maximumLeaseMs)||p.maximumLeaseMs<1000||p.maximumLeaseMs>90000||!future(r.expiresAt,now)||Date.parse(r.expiresAt)-now>900000)deny("NATIVE_PROPOSAL_SCOPE_DENIED");
}
async function verifyApproval(a:VerifiedProposalApproval,r:NativeProposalPermitRequest,p:NativeProposalGovernorPolicy,d:string,now:number,terminal=false){
 const s=r.proposal,w=a.packet,dec=a.decision,input=w.inputs?.[0],c=a.candidate,f=a.decisionFrame;
 if(a.verified!==true||a.approvalRef!==r.approvalRef||a.requestDigest!==d||a.authenticatedOwnerId!==r.ownerId||a.issuerRef!==p.issuerRef||a.authorityHash!==p.authorityHash||a.subjectHash!==r.subjectHash||!ID.test(a.verificationReceiptRef)||(!terminal&&!future(a.expiresAt,now))||Date.parse(a.expiresAt)<Date.parse(r.expiresAt)||
  typeof a.prompt!=="string"||a.prompt.trim().length===0||a.prompt.length>9000||await hashText(a.prompt)!==r.promptDigest||
  dec.schema!=="noetfield.executive.decision_record.v0"||dec.decision_id!==r.decisionRecordRef||dec.goal_id!==r.goalId||dec.decision_class!=="NATIVE_CODING_PROPOSAL"||dec.status!=="APPROVED"||dec.founder_decision!==true||dec.zone!=="GREEN"||dec.policy_version!==p.policyVersion||
  w.schema!=="noetfield.executive.work_packet.v0"||w.action_id!==r.workPacketRef||w.decision_id!==dec.decision_id||w.goal_id!==r.goalId||w.status!=="OPEN"||w.executor_class!=="bounded_native_proposal"||w.inputs.length!==1||!input||input.proposalRequestDigest!==r.proposalRequestDigest||input.tenantId!==s.tenant_id||input.projectId!==s.project_id||input.repository!==s.repository||input.baseSha!==s.base_sha||!eq(input.paths,s.in_scope_paths)||input.childWorkId!==s.child_work_id||input.promptDigest!==r.promptDigest||input.routeId!==ROUTE||input.model!==MODEL||input.maxTokens!==s.max_tokens||
  !eq(w.allowed_capabilities,[CAP])||!DENIED.every(x=>w.forbidden_capabilities.includes(x))||w.budget.max_attempts!==1||w.budget.max_fanout!==0||w.budget.max_cost_usd!==0||!Number.isSafeInteger(w.budget.max_minutes)||w.budget.max_minutes<1||w.budget.max_minutes>2||
  f.projectId!==s.project_id||f.goalId!==r.goalId||!/^sha256:[a-f0-9]{64}$/.test(f.canonicalHash)||c.candidateId!==r.candidateId||c.actionType!=="native-coding-proposal"||c.riskClass!=="R0"||c.reversible!==true||c.estimatedCostUsd!==0||!eq(c.requiredCapabilities,[CAP])||!eq([...c.requiredPermitScopes].sort(),scopePaths(r))||!Number.isFinite(c.timeoutMs)||c.timeoutMs<=0||c.timeoutMs>120000||
  canonical(c.params)!==canonical({requestDigest:r.proposalRequestDigest,tenantId:s.tenant_id,ownerId:r.ownerId,proposalOnly:true,workPacketRef:r.workPacketRef,childWorkId:s.child_work_id,repository:s.repository,baseSha:s.base_sha,promptDigest:r.promptDigest,routeId:ROUTE,model:MODEL,maxTokens:s.max_tokens})||
  "sha256:"+await repositoryCodingDigest({decisionFrameHash:f.canonicalHash,candidate:c})!==r.subjectHash)deny("NATIVE_PROPOSAL_OWNER_APPROVAL_DENIED");
}
function quotaMatches(q:VerifiedNativeQuota,ref:NativeQuotaReference,now:number,terminal=false){
 if(!q||q.verified!==true||q.schema!=="noetfield.workers-ai.account-quota-observation.v1"||q.accountId!==ACCOUNT||q.authorizationForRuntime!==false||q.analyticsEstimateNotInvoice!==true||q.sharedAllocationNotHardCap!==true||q.allocationNeurons!==10000||
  !ID.test(ref.sourceRef)||q.sourceRef!==ref.sourceRef||!Number.isSafeInteger(ref.runId)||ref.runId<=0||!Number.isSafeInteger(ref.runAttempt)||ref.runAttempt<=0||!Number.isSafeInteger(ref.artifactId)||ref.artifactId<=0||!/^sha256:[a-f0-9]{64}$/.test(ref.artifactSha256)||!SHA.test(ref.fileSha256)||!GIT.test(ref.centralSourceSha)||
  q.runId!==ref.runId||q.runAttempt!==ref.runAttempt||q.artifactId!==ref.artifactId||q.artifactSha256!==ref.artifactSha256||q.fileSha256!==ref.fileSha256||q.centralSourceSha!==ref.centralSourceSha||
  !Number.isFinite(q.observedUsedNeurons)||q.observedUsedNeurons<0||q.observedUsedNeurons>9000||!Number.isFinite(Date.parse(q.observedAt))||iso(Date.parse(q.observedAt))!==q.observedAt||q.utcDay!==q.observedAt.slice(0,10)||
  (!terminal&&(Date.parse(q.observedAt)>now||now-Date.parse(q.observedAt)>90000||q.utcDay!==iso(now).slice(0,10))))deny("NATIVE_PROPOSAL_QUOTA_EVIDENCE_DENIED");
}
const quotaRef=(q:VerifiedNativeQuota):NativeQuotaReference=>({sourceRef:q.sourceRef,runId:q.runId,runAttempt:q.runAttempt,artifactId:q.artifactId,artifactSha256:q.artifactSha256,fileSha256:q.fileSha256,centralSourceSha:q.centralSourceSha});
export class NativeProposalGovernor {
 constructor(private readonly storage:CanonicalGovernorStorage,private readonly policy:NativeProposalGovernorPolicy,private readonly trust?:NativeProposalGovernorTrust,private readonly now:()=>number=Date.now){}
 private enabled(){if(!this.policy.enabled||!this.trust)deny("NATIVE_PROPOSAL_DISABLED");return this.trust!;}
 async admit(r:NativeProposalPermitRequest):Promise<NativeProposalGovernorRecord>{
  const trust=this.enabled(),now=this.now();validateRequest(r,this.policy,now);
  if(await repositoryCodingDigest(r.proposal)!==r.proposalRequestDigest)deny("NATIVE_PROPOSAL_REQUEST_DIGEST_DENIED");
  const d=await repositoryCodingDigest(r),a=await trust.resolveVerifiedProposalApproval({approvalRef:r.approvalRef,requestDigest:d});if(!a)deny("NATIVE_PROPOSAL_OWNER_APPROVAL_DENIED");
  await verifyApproval(a,r,this.policy,d,now);
  return this.storage.transaction(async tx=>{
   const currentNow=this.now();if(!future(r.expiresAt,currentNow)||!future(a.expiresAt,currentNow))deny("NATIVE_PROPOSAL_EXPIRED");
   if(await tx.get<string>("governor:repository-coding:approval:"+r.approvalRef))deny("NATIVE_PROPOSAL_APPROVAL_ALREADY_USED_FOR_EXECUTION");
   const indexes=await Promise.all([tx.get<string>(idemKey(r)),tx.get<string>(approvalKey(r)),tx.get<string>(childKey(r))]);
   if(indexes.some(Boolean)){
    if(!indexes.every(x=>x&&x===indexes[0]))deny("NATIVE_PROPOSAL_REPLAY_CONFLICT");
    const prior=await tx.get<NativeProposalGovernorRecord>(recordKey(indexes[0]!));if(!prior||prior.requestDigest!==d)deny("NATIVE_PROPOSAL_REPLAY_CONFLICT");return prior;
   }
   const version=(await tx.get<number>("canonical_version")??1)+1,permitId="proposal-permit-"+d.slice(0,32);
   const permit:ProposalPermit={schemaVersion:"sinaos.action-permit-ref.v1",permitId,issuerRef:a.issuerRef,subjectHash:r.subjectHash,candidateId:r.candidateId,projectId:r.proposal.project_id,goalId:r.goalId,scopes:scopePaths(r),capabilities:[CAP],maximumCostUsd:0,issuedAt:iso(currentNow),expiresAt:r.expiresAt,authorityHash:a.authorityHash};
   const record:NativeProposalGovernorRecord={request:r,requestDigest:d,permit,approvalReceiptRef:a.verificationReceiptRef,canonicalVersion:version,state:"ADMITTED"};
   await tx.put(recordKey(permitId),record);await tx.put(idemKey(r),permitId);await tx.put(approvalKey(r),permitId);await tx.put(childKey(r),permitId);await tx.put("canonical_version",version);return record;
  });
 }
 async claim(input:{permitId:string;requestDigest:string;claimRef:string;quotaRef:NativeQuotaReference}):Promise<NativeProposalGovernorRecord>{
  const trust=this.enabled(),now=this.now(),prior=await this.storage.get<NativeProposalGovernorRecord>(recordKey(input.permitId));
  if(!prior||prior.requestDigest!==input.requestDigest||!future(prior.permit.expiresAt,now)||!ID.test(input.claimRef))deny("NATIVE_PROPOSAL_CLAIM_DENIED");
  const runner=await trust.resolveVerifiedRunner({permitId:input.permitId,claimRef:input.claimRef,requestDigest:input.requestDigest});
  if(!runner||runner.verified!==true||runner.permitId!==input.permitId||runner.requestDigest!==input.requestDigest||runner.runnerId!==this.policy.runnerId||!ID.test(runner.claimId)||!future(runner.expiresAt,now))deny("NATIVE_PROPOSAL_CLAIM_DENIED");
  const q=await trust.resolveVerifiedQuotaObservation(input.quotaRef);if(!q)deny("NATIVE_PROPOSAL_QUOTA_EVIDENCE_DENIED");quotaMatches(q,input.quotaRef,now);
  return this.storage.transaction(async tx=>{
   const r=await tx.get<NativeProposalGovernorRecord>(recordKey(input.permitId)),currentNow=this.now();if(!r||r.requestDigest!==input.requestDigest||!future(r.permit.expiresAt,currentNow))deny("NATIVE_PROPOSAL_CLAIM_DENIED");
   quotaMatches(q,input.quotaRef,currentNow);
   const required=Math.ceil(1.5*((8192+1024)*5500+r.request.proposal.max_tokens*36400)/1_000_000);if(q.observedUsedNeurons+required>9000)deny("NATIVE_PROPOSAL_QUOTA_EVIDENCE_DENIED");
   if(r.lease){if(r.state!=="CLAIMED"||r.lease.claimId!==runner.claimId||r.lease.runnerId!==runner.runnerId||!future(r.lease.expiresAt,currentNow)||canonical(r.quota)!==canonical(q))deny("NATIVE_PROPOSAL_CLAIM_REPLAY_CONFLICT");return r;}
   if(r.state!=="ADMITTED")deny("NATIVE_PROPOSAL_CLAIM_DENIED");
   const expiry=Math.min(Date.parse(r.permit.expiresAt),Date.parse(runner.expiresAt),Date.parse(q.observedAt)+90000,currentNow+this.policy.maximumLeaseMs);if(!(expiry>currentNow))deny("NATIVE_PROPOSAL_CLAIM_DENIED");
   const version=(await tx.get<number>("canonical_version")??1)+1;
   const lease:ProposalLease={leaseId:"proposal-lease-"+r.requestDigest.slice(0,32),permitId:r.permit.permitId,requestDigest:r.request.proposalRequestDigest,runnerId:runner.runnerId,claimId:runner.claimId,expiresAt:iso(expiry)};
   const next:NativeProposalGovernorRecord={...r,state:"CLAIMED",lease,quota:q,canonicalVersion:version};await tx.put(recordKey(input.permitId),next);await tx.put("canonical_version",version);return next;
  });
 }
 private async exact(input:{request:NativeProposalPermitRequest;permitId:string;leaseId:string}){
  const r=await this.storage.get<NativeProposalGovernorRecord>(recordKey(input.permitId));if(!r||await repositoryCodingDigest(input.request)!==r.requestDigest||!r.lease||r.lease.leaseId!==input.leaseId||r.lease.permitId!==r.permit.permitId||r.lease.requestDigest!==r.request.proposalRequestDigest||r.lease.runnerId!==this.policy.runnerId||!r.quota)deny("NATIVE_PROPOSAL_READBACK_DENIED");return r;
 }
 async resolveBinding(input:{request:NativeProposalPermitRequest;permitId:string;leaseId:string}){
  const trust=this.enabled(),r=await this.exact(input),s=r.request.proposal,now=this.now(),terminal=r.state==="PROPOSAL_RECORDED";
  if(!terminal&&(r.state!=="CLAIMED"||!future(r.lease!.expiresAt,now)||!future(r.permit.expiresAt,now)))deny("NATIVE_PROPOSAL_LEASE_EXPIRED");
  const a=await trust.resolveVerifiedProposalApproval({approvalRef:r.request.approvalRef,requestDigest:r.requestDigest});if(!a)deny("NATIVE_PROPOSAL_OWNER_APPROVAL_DENIED");
  await verifyApproval(a,r.request,this.policy,r.requestDigest,now,terminal);
  const q=await trust.resolveVerifiedQuotaObservation(quotaRef(r.quota!));if(!q)deny("NATIVE_PROPOSAL_QUOTA_EVIDENCE_DENIED");quotaMatches(q,quotaRef(r.quota!),now,terminal);if(canonical(q)!==canonical(r.quota))deny("NATIVE_PROPOSAL_QUOTA_EVIDENCE_DENIED");
  return {requestDigest:r.request.proposalRequestDigest,goalId:r.request.goalId,tenantId:s.tenant_id,projectId:s.project_id,workPacketId:r.request.workPacketRef,childWorkId:s.child_work_id,repository:s.repository,baseSha:s.base_sha,inScopePaths:s.in_scope_paths,permitId:r.permit.permitId,leaseId:r.lease!.leaseId,leaseExpiresAt:r.lease!.expiresAt,leasePermitId:r.lease!.permitId,leaseRequestDigest:r.lease!.requestDigest,leaseRunnerId:r.lease!.runnerId,ownerId:r.request.ownerId,prompt:a.prompt,routeId:ROUTE,model:MODEL,quota:{accountId:q.accountId,utcDay:q.utcDay,observedAt:q.observedAt,observedUsedNeurons:q.observedUsedNeurons,reservedNeurons:Math.ceil(1.5*((8192+1024)*5500+s.max_tokens*36400)/1_000_000),allocationNeurons:q.allocationNeurons,sourceRef:q.sourceRef},decisionFrame:a.decisionFrame,candidate:a.candidate};
 }
 async resolvePermit(input:{request:NativeProposalPermitRequest;permitId:string;leaseId:string;subjectHash:string}):Promise<ProposalPermit|null>{
  this.enabled();const r=await this.exact(input);return r.state==="CLAIMED"&&future(r.lease!.expiresAt,this.now())&&future(r.permit.expiresAt,this.now())&&r.permit.subjectHash===input.subjectHash?r.permit:null;
 }
 async recordProposalResult(input:{request:NativeProposalPermitRequest;permitId:string;leaseId:string;receiptRef:string}):Promise<NativeProposalGovernorRecord>{
  const trust=this.enabled(),r=await this.exact(input);if(r.state!=="CLAIMED"&&r.state!=="PROPOSAL_RECORDED")deny("NATIVE_PROPOSAL_RESULT_DENIED");
  const result=await trust.resolveVerifiedProposalResult({permitId:input.permitId,leaseId:input.leaseId,requestDigest:r.requestDigest,receiptRef:input.receiptRef});
  const s=r.request.proposal;
  if(!result||result.verified!==true||result.receiptRef!==input.receiptRef||!ID.test(result.receiptRef)||result.ownerRequestDigest!==r.requestDigest||result.requestDigest!==r.request.proposalRequestDigest||result.permitId!==r.permit.permitId||result.leaseId!==r.lease!.leaseId||!ID.test(result.reservationId)||result.tenantId!==s.tenant_id||result.projectId!==s.project_id||result.workPacketRef!==r.request.workPacketRef||result.childWorkId!==s.child_work_id||result.executionStarted!==false||result.actualCostUsd!==null||result.costStatus!=="unreconciled"||!Number.isFinite(Date.parse(result.persistedAt))||iso(Date.parse(result.persistedAt))!==result.persistedAt||result.status==="PROPOSAL_ONLY"&&Date.parse(result.persistedAt)>Date.parse(r.lease!.expiresAt)||!(result.status==="PROPOSAL_ONLY"&&typeof result.proposalDigest==="string"&&SHA.test(result.proposalDigest)||result.status==="PROPOSAL_FAILED"&&result.proposalDigest===null))deny("NATIVE_PROPOSAL_RESULT_DENIED");
  return this.storage.transaction(async tx=>{const current=await tx.get<NativeProposalGovernorRecord>(recordKey(input.permitId));if(!current||current.requestDigest!==r.requestDigest||current.lease?.leaseId!==input.leaseId)deny("NATIVE_PROPOSAL_RESULT_DENIED");if(current.result){if(canonical(current.result)!==canonical(result))deny("NATIVE_PROPOSAL_RESULT_REPLAY_CONFLICT");return current;}const version=(await tx.get<number>("canonical_version")??1)+1;const next:NativeProposalGovernorRecord={...current,state:"PROPOSAL_RECORDED",result,canonicalVersion:version};await tx.put(recordKey(input.permitId),next);await tx.put("canonical_version",version);return next;});
 }
}
