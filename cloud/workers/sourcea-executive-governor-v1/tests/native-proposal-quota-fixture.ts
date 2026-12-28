import assert from "node:assert/strict";

import {createHash} from "node:crypto";
import {deflateRawSync,crc32} from "node:zlib";
import type {ExistingCentralQuotaReadPort} from "../src/native-proposal-central-quota-proof.ts";
const REPO="Noetfield-Systems/sina_founder_os",SOURCE="a47066967d157aedb8d5cfa432a854025d1642f0",ACCOUNT="0d0b967b77e2e5535455d39ff3dae72c";
const hash=(x:Uint8Array)=>createHash("sha256").update(x).digest("hex");
function zip(fileName:string,bytes:Buffer,method=8){
 const name=Buffer.from(fileName),content=method===8?deflateRawSync(bytes):bytes,local=Buffer.alloc(30),dir=Buffer.alloc(46),end=Buffer.alloc(22);
 local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(method,8);local.writeUInt32LE(crc32(bytes),14);local.writeUInt32LE(content.length,18);local.writeUInt32LE(bytes.length,22);local.writeUInt16LE(name.length,26);
 dir.writeUInt32LE(0x02014b50,0);dir.writeUInt16LE(20,4);dir.writeUInt16LE(20,6);dir.writeUInt16LE(method,10);dir.writeUInt32LE(crc32(bytes),16);dir.writeUInt32LE(content.length,20);dir.writeUInt32LE(bytes.length,24);dir.writeUInt16LE(name.length,28);
 end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(dir.length+name.length,12);end.writeUInt32LE(local.length+name.length+content.length,16);
 return Buffer.concat([local,name,content,dir,name,end]);
}
export function quotaFixture(method=8,patch:Record<string,unknown>={},file="hdir-primary-workers-ai-quota.json"){
 const now=new Date(Date.now()),runId=111,runAttempt=1,artifactId=222,sourceRef="cf-neurons-"+runId+"-"+runAttempt;
 const data={schema:"noetfield.workers-ai.account-quota-observation.v1",accountId:ACCOUNT,utcDay:now.toISOString().slice(0,10),observedAt:now.toISOString(),observedUsedNeurons:73.119,allocationNeurons:10000,sourceKind:"CLOUDFLARE_ACCOUNT_ANALYTICS_ADAPTIVE",sourceRef,sourceRunId:String(runId),sourceAttempt:String(runAttempt),sourceSha:SOURCE,queryField:"aiInferenceAdaptiveGroups.sum.totalNeurons",analyticsEstimateNotInvoice:true,sharedAllocationNotHardCap:true,authorizationForRuntime:false,...patch};
 const bytes=Buffer.from(JSON.stringify(data)),archive=zip(file,bytes,method),ref={sourceRef,runId,runAttempt,artifactId,artifactSha256:"sha256:"+hash(archive),fileSha256:hash(bytes),centralSourceSha:SOURCE};
 const run={id:runId,run_attempt:runAttempt,workflow_id:469836725,path:".github/workflows/hdir-native-existing-metadata-20261227.yml",name:"HDIR exact existing native staging metadata",head_branch:"dot/hdir-native-existing-metadata-20261227",head_sha:SOURCE,event:"push",status:"completed",conclusion:"success",repository:{full_name:REPO},head_repository:{full_name:REPO}};
 const job={name:"inventory",conclusion:"success",status:"completed",run_id:runId,steps:["Existing owner account, exact staging worker and app GET only","Current primary account Workers AI Neuron usage (GraphQL query only)","Upload immutable sanitized quota observation"].map(name=>({name,conclusion:"success"}))};
 const artifact={id:artifactId,name:"hdir-primary-workers-ai-quota-"+runId+"-"+runAttempt,expired:false,digest:ref.artifactSha256,workflow_run:{id:runId,head_sha:SOURCE},size_in_bytes:archive.length};
 let reads=0;const port:ExistingCentralQuotaReadPort={async run(repo,id){assert.equal(repo,REPO);assert.equal(id,runId);return run},async jobs(repo,id,attempt){assert.equal(repo,REPO);assert.equal(id,runId);assert.equal(attempt,runAttempt);return [job]},async artifacts(repo,id){assert.equal(repo,REPO);assert.equal(id,runId);return [artifact]},async artifactArchive(repo,id){assert.equal(repo,REPO);assert.equal(id,artifactId);reads++;return archive}};
 return {ref,run,job,artifact,port,archive,reads:()=>reads};
}
