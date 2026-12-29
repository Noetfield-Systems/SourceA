// Durable editable graph drafts in the EXISTING Graph Studio DO. Not another
// queue, plan authorization, scheduler, or runtime. Owner-scoped only.
import {safeNodeConfig} from "../../../../apps/graph-studio-web/editor-model.mjs";
const encoder=new TextEncoder();
const id=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/;
const blueprint=/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
const draftId=/^draft_[a-f0-9]{64}$/;
const requestId=/^[A-Za-z0-9][A-Za-z0-9_-]{7,95}$/;
const MAX=12, MAX_BYTES=65536;
const plain=v=>!!v&&typeof v==="object"&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const keys=(o,allowed,required=allowed)=>plain(o)&&Object.keys(o).every(k=>allowed.includes(k))&&required.every(k=>Object.hasOwn(o,k));
const safeId=v=>typeof v==="string"&&id.test(v)&&!["__proto__","prototype","constructor"].includes(v);
const json=(body,status=200)=>Response.json(body,{status,headers:{"cache-control":"private, no-store"}});
const stable=v=>v===null||typeof v!=="object"?JSON.stringify(v):Array.isArray(v)?"["+v.map(stable).join(",")+"]":"{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join(",")+"}";
async function hex(text){return [...new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(text)))].map(x=>x.toString(16).padStart(2,"0")).join("")}
function safeTitle(v){return typeof v==="string"&&v.length>=1&&v.length<=100&&v===v.trim()&&/^[\p{L}\p{N} ._()/&+:-]+$/u.test(v)&&!/(?:bearer\s|sk[_-](?:live|test)|gh[pousr]_\w{8,}|https?:)/i.test(v)}
export function sanitizeDraft(graph,layout,getManifest){
  if(!keys(graph,["blueprint_id","version","title","nodes","edges"])||typeof graph.blueprint_id!=="string"||!blueprint.test(graph.blueprint_id)||
     typeof graph.version!=="string"||!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(graph.version)||!safeTitle(graph.title)||
     !Array.isArray(graph.nodes)||graph.nodes.length>100||!Array.isArray(graph.edges)||graph.edges.length>200)return null;
  const byId=new Map(),nodes=[];
  for(const n of graph.nodes){
    if(!keys(n,["id","node_kind","manifest_version","config"],["id","node_kind","manifest_version"])||!safeId(n.id)||byId.has(n.id)||
       typeof n.node_kind!=="string"||typeof n.manifest_version!=="string")return null;
    const m=getManifest(n.node_kind,n.manifest_version),cfg=safeNodeConfig(m,Object.hasOwn(n,"config")?n.config:{});
    if(!m||!cfg)return null;
    byId.set(n.id,m);nodes.push({id:n.id,node_kind:n.node_kind,manifest_version:n.manifest_version,...(Object.keys(cfg).length?{config:cfg}:{})});
  }
  const edgeIds=new Set(),targets=new Set(),edges=[];
  for(const e of graph.edges){
    if(!keys(e,["id","from_node","from_port","to_node","to_port","explicit_loop"],["id","from_node","from_port","to_node","to_port"])||
      !safeId(e.id)||edgeIds.has(e.id)||!byId.has(e.from_node)||!byId.has(e.to_node)||e.from_node===e.to_node||
      (e.explicit_loop!==undefined&&typeof e.explicit_loop!=="boolean"))return null;
    const out=byId.get(e.from_node).ports_out.find(p=>p.name===e.from_port),input=byId.get(e.to_node).ports_in.find(p=>p.name===e.to_port);
    const target=e.to_node+":"+e.to_port;
    if(!out||!input||(out.type!==input.type&&out.type!=="Any"&&input.type!=="Any")||targets.has(target))return null;
    edgeIds.add(e.id);targets.add(target);edges.push({id:e.id,from_node:e.from_node,from_port:e.from_port,to_node:e.to_node,to_port:e.to_port,...(e.explicit_loop?{explicit_loop:true}:{})});
  }
  if(!keys(layout,["blueprint_id","version","positions"])||layout.blueprint_id!==graph.blueprint_id||layout.version!==graph.version||!plain(layout.positions)||
    Object.keys(layout.positions).length!==nodes.length)return null;
  const positions={};
  for(const [key,p] of Object.entries(layout.positions)){
    if(!byId.has(key)||!keys(p,["x","y","color"],["x","y"])||![p.x,p.y].every(v=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=100000)||
       (p.color!==undefined&&(typeof p.color!=="string"||!/^#[a-f0-9]{6}$/i.test(p.color))))return null;
    positions[key]={x:p.x,y:p.y,...(p.color?{color:p.color}:{})};
  }
  return {graph:{blueprint_id:graph.blueprint_id,version:graph.version,title:graph.title,nodes,edges},
    layout:{blueprint_id:graph.blueprint_id,version:graph.version,positions}};
}
function summary(r){return {draft_id:r.draft_id,title:r.graph.title,blueprint_id:r.graph.blueprint_id,revision:r.revision,node_count:r.graph.nodes.length,updated_at:r.updated_at}}
export async function graphDraftRequest(request,storage,getManifest,now=Date.now()){
  const u=new URL(request.url),subject=request.headers.get("X-SourceA-Verified-Subject");
  if(u.hostname!=="graph-internal"||!subject||subject.length>512)return json({error:"owner_session_required"},401);
  if(u.search)return json({error:"draft_query_denied"},403);
  const owner=await hex("sourcea:"+subject),indexKey="graph_drafts:"+owner,entry=id=>"graph_draft:"+owner+":"+id;
  const root="/internal/drafts",path=u.pathname;
  if(request.method==="GET"){
    if(path===root){const rows=await storage.get(indexKey)||[];return json({ok:true,drafts:rows,execution_authorized:false});}
    if(!path.startsWith(root+"/")||!draftId.test(path.slice(root.length+1)))return json({error:"draft_not_found"},404);
    const row=await storage.get(entry(path.slice(root.length+1)));
    if(!row)return json({error:"draft_not_found"},404);
    const {last_request_id:_rid,last_request_digest:_rd,...publicRow}=row;
    return json({ok:true,draft:publicRow,execution_authorized:false});
  }
  if(request.method!=="POST"||![root,root+"/delete"].includes(path))return json({error:"draft_route_denied"},404);
  let body;
  try{const raw=await request.text();if(encoder.encode(raw).length>MAX_BYTES)return json({error:"draft_too_large"},413);body=JSON.parse(raw)}catch{return json({error:"invalid_draft_json"},400)}
  if(path===root+"/delete"){
    if(!keys(body,["draft_id","expected_revision"])||typeof body.draft_id!=="string"||!draftId.test(body.draft_id)||!Number.isSafeInteger(body.expected_revision)||body.expected_revision<1)return json({error:"invalid_draft_fields"},400);
    return storage.transaction(async tx=>{
      const row=await tx.get(entry(body.draft_id));if(!row)return json({error:"draft_not_found"},404);
      if(row.revision!==body.expected_revision)return json({error:"draft_revision_conflict",revision:row.revision},409);
      const rows=await tx.get(indexKey)||[];await tx.delete(entry(body.draft_id));await tx.put(indexKey,rows.filter(r=>r.draft_id!==body.draft_id));
      return json({ok:true,deleted:true,execution_authorized:false});
    });
  }
  if(!keys(body,["draft_id","expected_revision","client_request_id","graph","layout"])||
    !(body.draft_id===null||typeof body.draft_id==="string"&&draftId.test(body.draft_id))||
    typeof body.client_request_id!=="string"||!requestId.test(body.client_request_id)||!Number.isSafeInteger(body.expected_revision)||body.expected_revision<0||body.expected_revision>1000000||
    (body.draft_id===null)!==(body.expected_revision===0))return json({error:"invalid_draft_fields"},400);
  const sanitized=sanitizeDraft(body.graph,body.layout,getManifest);
  if(!sanitized)return json({error:"draft_graph_or_config_invalid"},422);
  const did=body.draft_id||"draft_"+await hex(owner+":"+body.client_request_id);
  const rd=await hex(stable({draft_id:body.draft_id,expected_revision:body.expected_revision,...sanitized}));
  return storage.transaction(async tx=>{
    let rows=await tx.get(indexKey)||[];const old=await tx.get(entry(did));
    if(old&&old.last_request_id===body.client_request_id){
      if(old.last_request_digest!==rd)return json({error:"draft_idempotency_conflict"},409);
      return json({ok:true,draft:summary(old),replayed:true,execution_authorized:false});
    }
    if(body.draft_id===null&&old)return json({error:"draft_idempotency_conflict"},409);
    if(body.draft_id!==null&&!old)return json({error:"draft_not_found"},404);
    if(old&&old.revision!==body.expected_revision)return json({error:"draft_revision_conflict",revision:old.revision},409);
    if(!old&&rows.length>=MAX)return json({error:"draft_capacity_reached",limit:MAX},429);
    const row={schema:"sourcea_graph_draft_v1",draft_id:did,revision:(old?.revision||0)+1,...sanitized,created_at:old?.created_at??now,
      updated_at:now,last_request_id:body.client_request_id,last_request_digest:rd};
    rows=[summary(row),...rows.filter(r=>r.draft_id!==did)];
    await tx.put(entry(did),row);await tx.put(indexKey,rows);
    return json({ok:true,draft:summary(row),replayed:false,execution_authorized:false},old?200:201);
  });
}
