/** Authenticated read-only proof verifier for the existing central quota observation.
 * The configured owner read port must use the existing scoped GitHub identity.
 * No arbitrary URL, new credential, workflow dispatch or runtime authorization. */
import type {NativeQuotaReference,VerifiedNativeQuota} from "./native-coding-proposal-governor.ts";
const REPO="Noetfield-Systems/sina_founder_os",WORKFLOW_ID=469836725,PATH=".github/workflows/hdir-native-existing-metadata-20261227.yml",BRANCH="dot/hdir-native-existing-metadata-20261227",SOURCE="a47066967d157aedb8d5cfa432a854025d1642f0";
const ACCOUNT="0d0b967b77e2e5535455d39ff3dae72c",FILE="hdir-primary-workers-ai-quota.json",MAX_ZIP=2*1024*1024,MAX_JSON=65536;
const rawHash=/^[a-f0-9]{64}$/;
export interface ExistingCentralQuotaReadPort {
 /** All calls fixed to the existing private FounderOS repo and exact source. */
 run(repository:typeof REPO,runId:number):Promise<Record<string,unknown>>;
 jobs(repository:typeof REPO,runId:number,attempt:number):Promise<readonly Record<string,unknown>[]>;
 artifacts(repository:typeof REPO,runId:number):Promise<readonly Record<string,unknown>[]>;
 artifactArchive(repository:typeof REPO,artifactId:number):Promise<Uint8Array>;
}
const obj=(x:unknown)=>x&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:null;
const safeId=(x:unknown)=>typeof x==="number"&&Number.isSafeInteger(x)&&x>0;
const hash=async(data:Uint8Array)=>[...new Uint8Array(await crypto.subtle.digest("SHA-256",new Uint8Array(data).buffer))].map(x=>x.toString(16).padStart(2,"0")).join("");
function deny():never{throw Error("CENTRAL_NATIVE_QUOTA_ARTIFACT_NOT_VERIFIED");}
function archiveFile(archive:Uint8Array):{bytes:Uint8Array;method:number;size:number}{
 if(archive.byteLength<22||archive.byteLength>MAX_ZIP)deny();
 const v=new DataView(archive.buffer,archive.byteOffset,archive.byteLength),u16=(i:number)=>v.getUint16(i,true),u32=(i:number)=>v.getUint32(i,true);
 let end=-1;for(let i=archive.length-22;i>=Math.max(0,archive.length-65557);i--){if(u32(i)===0x06054b50&&i+22+u16(i+20)===archive.length){end=i;break;}}
 if(end<0||u16(end+4)!==0||u16(end+6)!==0||u16(end+8)!==1||u16(end+10)!==1)deny();
 const central=u32(end+16),centralSize=u32(end+12);
 if(central+centralSize!==end||central+46>end||u32(central)!==0x02014b50)deny();
 const flags=u16(central+8),method=u16(central+10),compressed=u32(central+20),size=u32(central+24),nameLen=u16(central+28),extra=u16(central+30),comment=u16(central+32),local=u32(central+42);
 if((flags&1)!==0||![0,8].includes(method)||size>MAX_JSON||size<1||compressed<1||compressed>MAX_ZIP||central+46+nameLen+extra+comment!==end||u16(central+34)!==0)deny();
 const name=new TextDecoder("utf-8",{fatal:true}).decode(archive.subarray(central+46,central+46+nameLen));
 if(name!==FILE||local+30>central||u32(local)!==0x04034b50||u16(local+6)!==flags||u16(local+8)!==method)deny();
 const ln=u16(local+26),le=u16(local+28),start=local+30+ln+le;
 if(start+compressed>central||new TextDecoder("utf-8",{fatal:true}).decode(archive.subarray(local+30,local+30+ln))!==FILE)deny();
 return {bytes:archive.subarray(start,start+compressed),method,size};
}
async function extract(archive:Uint8Array):Promise<Uint8Array>{
 const f=archiveFile(archive);if(f.method===0){if(f.bytes.length!==f.size)deny();return f.bytes;}
 const reader=new Blob([new Uint8Array(f.bytes).buffer]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
 const parts:Uint8Array[]=[];let total=0;
 try{while(true){const x=await reader.read();if(x.done)break;total+=x.value.length;if(total>f.size||total>MAX_JSON){await reader.cancel();deny();}parts.push(x.value);}}
 finally{reader.releaseLock();}
 if(total!==f.size)deny();const out=new Uint8Array(total);let n=0;for(const part of parts){out.set(part,n);n+=part.length;}return out;
}
export async function verifyExistingCentralQuotaArtifact(ref:NativeQuotaReference,port?:ExistingCentralQuotaReadPort):Promise<VerifiedNativeQuota|null>{
 try{
  if(!port||!safeId(ref.runId)||!safeId(ref.runAttempt)||!safeId(ref.artifactId)||ref.centralSourceSha!==SOURCE||ref.sourceRef!=="cf-neurons-"+ref.runId+"-"+ref.runAttempt||!/^sha256:[a-f0-9]{64}$/.test(ref.artifactSha256)||!rawHash.test(ref.fileSha256))deny();
  const run=await port.run(REPO,ref.runId);
  if(run.id!==ref.runId||run.run_attempt!==ref.runAttempt||run.workflow_id!==WORKFLOW_ID||run.path!==PATH||run.name!=="HDIR exact existing native staging metadata"||run.head_branch!==BRANCH||run.head_sha!==SOURCE||run.event!=="push"||run.status!=="completed"||run.conclusion!=="success"||obj(run.repository)?.full_name!==REPO||obj(run.head_repository)?.full_name!==REPO)deny();
  const jobs=await port.jobs(REPO,ref.runId,ref.runAttempt);
  if(jobs.length!==1||jobs[0]?.name!=="inventory"||jobs[0]?.conclusion!=="success"||jobs[0]?.run_id!==ref.runId||(jobs[0]?.run_attempt!==undefined&&jobs[0]?.run_attempt!==ref.runAttempt)||jobs[0]?.status!=="completed"||!Array.isArray(jobs[0]?.steps))deny();
  const steps=jobs[0]!.steps as Record<string,unknown>[];
  for(const name of ["Existing owner account, exact staging worker and app GET only","Current primary account Workers AI Neuron usage (GraphQL query only)","Upload immutable sanitized quota observation"]){if(steps.filter(s=>s.name===name&&s.conclusion==="success").length!==1)deny();}
  const artifacts=await port.artifacts(REPO,ref.runId);
  const wanted="hdir-primary-workers-ai-quota-"+ref.runId+"-"+ref.runAttempt;
  const matches=artifacts.filter(a=>a.id===ref.artifactId||a.name===wanted);if(matches.length!==1)deny();
  const a=matches[0]!;
  if(a.id!==ref.artifactId||a.name!==wanted||a.expired!==false||a.digest!==ref.artifactSha256||obj(a.workflow_run)?.id!==ref.runId||obj(a.workflow_run)?.head_sha!==SOURCE||!safeId(a.size_in_bytes)||Number(a.size_in_bytes)>MAX_ZIP)deny();
  const archive=await port.artifactArchive(REPO,ref.artifactId);
  if(archive.length!==a.size_in_bytes||"sha256:"+await hash(archive)!==ref.artifactSha256)deny();
  const bytes=await extract(archive);if(await hash(bytes)!==ref.fileSha256)deny();
  const data=obj(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)));if(!data)deny();
  const keys=["schema","accountId","utcDay","observedAt","observedUsedNeurons","allocationNeurons","sourceKind","sourceRef","sourceRunId","sourceAttempt","sourceSha","queryField","analyticsEstimateNotInvoice","sharedAllocationNotHardCap","authorizationForRuntime"];
  if(Object.keys(data).length!==keys.length||!keys.every(k=>Object.hasOwn(data,k))||data.schema!=="noetfield.workers-ai.account-quota-observation.v1"||data.accountId!==ACCOUNT||data.sourceKind!=="CLOUDFLARE_ACCOUNT_ANALYTICS_ADAPTIVE"||data.queryField!=="aiInferenceAdaptiveGroups.sum.totalNeurons"||data.sourceRef!==ref.sourceRef||data.sourceRunId!==String(ref.runId)||data.sourceAttempt!==String(ref.runAttempt)||data.sourceSha!==SOURCE||data.analyticsEstimateNotInvoice!==true||data.sharedAllocationNotHardCap!==true||data.authorizationForRuntime!==false||data.allocationNeurons!==10000||
   typeof data.observedAt!=="string"||!Number.isFinite(Date.parse(data.observedAt))||new Date(Date.parse(data.observedAt)).toISOString()!==data.observedAt||data.utcDay!==data.observedAt.slice(0,10)||typeof data.observedUsedNeurons!=="number"||!Number.isFinite(data.observedUsedNeurons)||data.observedUsedNeurons<0)deny();
  return {...ref,verified:true,schema:"noetfield.workers-ai.account-quota-observation.v1",accountId:ACCOUNT,utcDay:data.utcDay as string,observedAt:data.observedAt,observedUsedNeurons:data.observedUsedNeurons,allocationNeurons:10000,analyticsEstimateNotInvoice:true,sharedAllocationNotHardCap:true,authorizationForRuntime:false};
 }catch{return null;}
}
