// Durable review projection in the existing Graph Studio DO, not an execution queue.
// Never accepts a permit/lease/receipt from the browser, never stores graph config.
const enc = new TextEncoder();
const json = (body,status=200)=>Response.json(body,{status,headers:{"cache-control":"private, no-store"}});
const hex = async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(s))),b=>b.toString(16).padStart(2,"0")).join("");
const token=/^[a-zA-Z0-9_.-]{1,128}$/;
const hash=/^(?:sha256:)?[a-f0-9]{64}$/;
const maxRecords=50;
const TTL=24*60*60*1000;
const known=new Set(["blueprint_id","version","title","nodes","edges"]);
export async function graphReviewRequest(request,storage,compile,now=Date.now()){
 const subject=request.headers.get("X-SourceA-Verified-Subject");
 if(new URL(request.url).hostname!=="graph-internal"||typeof subject!=="string"||subject.length>256||!subject.trim())return json({error:"verified_browser_subject_required"},401);
 const ownerKey=await hex("sourcea:"+subject);
 const key="review_intents:"+ownerKey;
 if(request.method==="GET"){
   const rows=await storage.get(key)||[];
   return json({ok:true,reviews:rows.map(row=>({...row,state:row.expires_at<=now?"EXPIRED":row.state})),execution_authorized:false});
 }
 if(request.method!=="POST")return json({error:"method_denied"},405);
 let body;try{body=await request.json()}catch{return json({error:"invalid_json"},400)}
 if(!body||Object.keys(body).some(k=>!["graph","reviewed_plan_hash"].includes(k))||!hash.test(body.reviewed_plan_hash||"")||!body.graph||typeof body.graph!=="object"||Object.keys(body.graph).some(k=>!known.has(k))||!token.test(body.graph.blueprint_id||"")||!token.test(body.graph.version||""))return json({error:"invalid_review_fields"},400);
 let result;
 try{result=await compile(body.graph)}catch{return json({error:"invalid_blueprint"},422)}
 if(!result?.ok||!result.plan||result.plan.plan_hash!==body.reviewed_plan_hash)return json({error:"reviewed_plan_mismatch"},409);
 const plan=result.plan;
 // The hash pins all semantics, but a review record contains ONLY source
 // identifiers and digests. No config, objective text, credential or token.
 const id="review_"+await hex("sourcea:"+ownerKey+":"+plan.plan_hash);
 return storage.transaction(async tx=>{
   let rows=await tx.get(key)||[];
   const existing=rows.find(row=>row.review_id===id);
   if(existing&&existing.expires_at>now)return json({ok:true,replayed:true,review:existing,execution_authorized:false});
   // Drop expired rows only as needed; same-plan re-review reuses identity,
   // but remains visibly pending and never gains an execution permit.
   rows=rows.filter(row=>row.expires_at>now&&row.review_id!==id);
   if(rows.length>=maxRecords)return json({error:"review_capacity_reached"},429);
   const row={schema:"sourcea_graph_review_intent_v1",review_id:id,organization_id:"sourcea",blueprint_id:plan.blueprint_id,blueprint_version:plan.blueprint_version,plan_hash:plan.plan_hash,node_count:plan.nodes.length,state:"PENDING_OWNER_AUTHORITY",created_at:now,expires_at:now+TTL,governor_decision_id:null,company_work_packet_id:null,permit_id:null,lease_id:null,verified_receipt_id:null,next_action:"Owner must commission Company OS admission, Governor permit and independent executor/verifier. This review is not a dispatch."};
   rows.push(row);await tx.put(key,rows);
   return json({ok:true,replayed:false,review:row,execution_authorized:false},201);
 });
}
