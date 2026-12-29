import test from "node:test";
import assert from "node:assert/strict";
import {graphDraftRequest,sanitizeDraft} from "../../cloud/workers/sourcea-graph-studio-v1/src/drafts.mjs";
import {getManifest,SLICE1_MANIFESTS,WEBPAGE_REPAIR_L0_BLUEPRINT,compileBlueprint} from "../../cloud/workers/sourcea-graph-studio-v1/src/lib/kernel.ts";
import {buildFlow,graphFromFlow,layoutFromFlow,typedConnection} from "../../apps/graph-studio-web/editor-model.mjs";
import {mapGraphBrowserRoute,browserRequestAllowed} from "../../cloud/workers/sourcea-graph-studio-v1/src/browser-session.mjs";
const graph=structuredClone(WEBPAGE_REPAIR_L0_BLUEPRINT);
const layout={blueprint_id:graph.blueprint_id,version:graph.version,positions:Object.fromEntries(graph.nodes.map((n,i)=>[n.id,{x:i*80,y:i*30}]))};
const clone=()=>({graph:structuredClone(graph),layout:structuredClone(layout)});
function store(){
 const data=new Map();let tail=Promise.resolve();
 const t={get:async k=>structuredClone(data.get(k)),put:async(k,v)=>data.set(k,structuredClone(v)),delete:async k=>data.delete(k)};
 return {...t,data,transaction(fn){const next=tail.then(()=>fn(t));tail=next.catch(()=>{});return next}};
}
const post=(requestId="request-001",id=null,revision=0)=>({draft_id:id,expected_revision:revision,client_request_id:requestId,...clone()});
const req=(method,path,owner="alpha",body,host="graph-internal")=>new Request("https://"+host+"/internal/drafts"+path,{method,
 headers:{"content-type":"application/json",...(owner?{"X-SourceA-Verified-Subject":owner}:{})},...(body?{body:JSON.stringify(body)}:{})});
const dispatch=(db,method,path="",owner="alpha",body)=>graphDraftRequest(req(method,path,owner,body),db,getManifest,1234);

test("real named manifest ports produce compile-valid new connection and preserve exact golden semantic graph",async()=>{
 const flow=buildFlow(graph,layout,SLICE1_MANIFESTS);
 assert.equal(flow.edges[0].sourceHandle,"event");assert.equal(flow.edges[0].targetHandle,"event");
 const edges=flow.edges.filter(e=>e.id!=="e1");
 const c=typedConnection(flow.nodes,edges,{source:"n_event",sourceHandle:"event",target:"n_sg",targetHandle:"event"});
 assert.equal(c.data.from_port,"event");assert.equal(c.data.to_port,"event");
 assert.equal(typedConnection(flow.nodes,edges,{source:"n_event",sourceHandle:"out",target:"n_sg",targetHandle:"in"}),null);
 assert.equal(typedConnection(flow.nodes,flow.edges,{source:"n_event",sourceHandle:"event",target:"n_sg",targetHandle:"event"}),null);
 const next=graphFromFlow(flow.nodes,[...edges,{...c,id:"e_new"}],graph);
 assert.equal((await compileBlueprint(next)).ok,true);
 assert.ok(sanitizeDraft(next,layoutFromFlow(flow.nodes,graph),getManifest));
});
test("owner draft durable exact replay, revision CAS, foreign read and foreign mutation denied",async()=>{
 const d=store(),newBody=post();
 const rs=await Promise.all([dispatch(d,"POST","", "alpha",newBody),dispatch(d,"POST","","alpha",newBody)]);
 assert.deepEqual(rs.map(r=>r.status).sort(),[200,201]);const a=await rs[0].json(),did=a.draft.draft_id;
 assert.equal(a.draft.revision,1);assert.equal(a.execution_authorized,false);
 const b=await(await dispatch(d,"GET","/"+did)).json();
 assert.deepEqual(b.draft.graph,graph);assert.equal(b.draft.last_request_id,undefined);
 assert.equal((await dispatch(d,"GET","/"+did,"beta")).status,404);
 assert.equal((await dispatch(d,"POST","","beta",post("request-002",did,1))).status,404);
 const update=post("request-002",did,1);update.graph.title="Revised workflow";
 const different=post("request-003",did,1);different.graph.title="Concurrent divergent workflow";
 const out=await Promise.all([dispatch(d,"POST","","alpha",update),dispatch(d,"POST","","alpha",different)]);
 assert.deepEqual(out.map(r=>r.status).sort(),[200,409]);
 assert.equal((await(await dispatch(d,"GET","/"+did)).json()).draft.revision,2);
 const [winner,loser]=out[0].status===200?[update,different]:[different,update];
 assert.equal((await dispatch(d,"POST","","alpha",winner)).status,200);
 assert.equal((await dispatch(d,"POST","","alpha",loser)).status,409);
 assert.equal((await(await dispatch(d,"GET","/"+did)).json()).draft.graph.title,winner.graph.title);
 assert.equal((await dispatch(d,"GET","","beta")).status,200);
 assert.equal((await(await dispatch(d,"GET","","beta")).json()).drafts.length,0);
});
test("secret-like or undeclared config, forged owner/permit fields, invalid typed edge, direct origin denied",async()=>{
 const d=store();
 for(const mutate of [
   b=>b.graph.nodes[0].config={api_key:"fixture-raw-secret"},
   b=>b.graph.nodes[0].config={event_type:"unreviewed-arbitrary-value"},
   b=>b.graph.nodes[6].config={executor_class:"external-shell"},
   b=>b.graph.edges[0].from_port="out",
   b=>b.graph.title="Bearer raw-secret",
   b=>b.permit_id="forged",
   b=>b.layout.positions.n_event.x=1e9,
   b=>b.graph.nodes[0].id="__proto__",
 ]){
   const b=post();mutate(b);
   assert.ok([400,422].includes((await dispatch(d,"POST","","alpha",b)).status));
 }
 assert.equal((await graphDraftRequest(req("POST","",null,post()),d,getManifest)).status,401);
 assert.equal((await graphDraftRequest(req("POST","","alpha",post(),"public.example"),d,getManifest)).status,401);
 assert.equal(d.data.size,0);
});
test("bounded drafts never silently evict, explicit same-revision deletion only",async()=>{
 const d=store(),ids=[];
 for(let n=0;n<12;n++){
   const r=await dispatch(d,"POST","","alpha",post("request-cap-"+n));assert.equal(r.status,201);ids.push((await r.json()).draft.draft_id);
 }
 assert.equal((await dispatch(d,"POST","","alpha",post("request-cap-extra"))).status,429);
 assert.equal((await dispatch(d,"GET","/"+ids[0])).status,200);
 assert.equal((await dispatch(d,"POST","/delete","beta",{draft_id:ids[0],expected_revision:1})).status,404);
 assert.equal((await dispatch(d,"POST","/delete","alpha",{draft_id:ids[0],expected_revision:2})).status,409);
 assert.equal((await dispatch(d,"POST","/delete","alpha",{draft_id:ids[0],expected_revision:1})).status,200);
 assert.equal((await dispatch(d,"GET","/"+ids[0])).status,404);
 assert.equal((await(await dispatch(d,"GET")).json()).drafts.length,11);
});
test("existing browser BFF maps drafts only after same-origin owner CSRF, never grants publish/run",async()=>{
 const base="https://graph.example/api/studio/";
 const request=new Request(base+"drafts",{method:"POST",headers:{origin:"https://graph.example","X-SourceA-Studio-Request":"1","content-type":"application/json"},body:JSON.stringify(post())});
 const mapped=mapGraphBrowserRoute(request);assert.equal(mapped.mapped,"/internal/drafts");
 assert.equal((await browserRequestAllowed(request,mapped)).ok,true);
 const bad=new Request(base+"drafts",{method:"POST",headers:{origin:"https://foreign.example","X-SourceA-Studio-Request":"1","content-type":"application/json"},body:"{}"});
 assert.equal((await browserRequestAllowed(bad,mapGraphBrowserRoute(bad))).status,403);
 assert.equal(mapGraphBrowserRoute(new Request(base+"drafts?org=foreign")).status,403);
 for(const path of ["runs","blueprints/publish"])assert.equal(mapGraphBrowserRoute(new Request(base+path,{method:"POST"})).status,403);
});
