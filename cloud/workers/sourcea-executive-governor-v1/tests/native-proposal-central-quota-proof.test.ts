import assert from "node:assert/strict";
import {test} from "node:test";
import {verifyExistingCentralQuotaArtifact} from "../src/native-proposal-central-quota-proof.ts";
import {quotaFixture as fixture} from "./native-proposal-quota-fixture.ts";
test("independently authenticate exact existing central run and artifact ZIP/file digests for source quota",async()=>{
 for(const method of [0,8]){const f=fixture(method);const proof=await verifyExistingCentralQuotaArtifact(f.ref,f.port);assert.ok(proof);assert.equal(proof.verified,true);assert.equal(proof.observedUsedNeurons,73.119);assert.equal(proof.authorizationForRuntime,false);assert.equal(f.reads(),1);}
});
test("wrong source, run/attempt, skipped query, duplicate or wrong artifact, byte mismatch, forbidden runtime claim denied",async()=>{
 let f=fixture();assert.equal(await verifyExistingCentralQuotaArtifact({...f.ref,centralSourceSha:"a".repeat(40)},f.port),null);assert.equal(f.reads(),0);
 f=fixture();f.run.run_attempt=2;assert.equal(await verifyExistingCentralQuotaArtifact(f.ref,f.port),null);assert.equal(f.reads(),0);
 f=fixture();f.job.steps[1]!.conclusion="skipped";assert.equal(await verifyExistingCentralQuotaArtifact(f.ref,f.port),null);assert.equal(f.reads(),0);
 f=fixture();assert.equal(await verifyExistingCentralQuotaArtifact(f.ref,{...f.port,artifacts:async()=>[f.artifact,{...f.artifact,id:333}]}),null);assert.equal(f.reads(),0);
 f=fixture();f.archive[15]=f.archive[15]!^1;assert.equal(await verifyExistingCentralQuotaArtifact(f.ref,f.port),null);
 f=fixture();assert.equal(await verifyExistingCentralQuotaArtifact({...f.ref,fileSha256:"c".repeat(64)},f.port),null);
 f=fixture(8,{authorizationForRuntime:true});assert.equal(await verifyExistingCentralQuotaArtifact(f.ref,f.port),null);
 f=fixture(8,{},"unexpected.json");assert.equal(await verifyExistingCentralQuotaArtifact(f.ref,f.port),null);
 f=fixture(8,{sourceAttempt:"2"});assert.equal(await verifyExistingCentralQuotaArtifact(f.ref,f.port),null);
});
