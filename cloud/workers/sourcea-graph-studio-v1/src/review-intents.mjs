// Durable review projection in the existing Graph Studio DO, not an execution queue.
// Never accepts a permit/lease/receipt from the browser, never stores graph config.
const enc = new TextEncoder();
const json = (body,status=200)=>Response.json(body,{status,headers:{"cache-control":"private, no-store"}});
const hex = async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(s))),b=>b.toString(16).padStart(2,"0")).join("");
const token=/^[a-zA-Z0-9_.-]{1,128}$/;
const hash=/^(?:sha256:)?[a-f0-9]{64}$/;
const maxRecords=50;
const reviewId=/^review_[a-f0-9]{64}$/;
const lookup=id=>"review_intent_lookup:"+id;
const TTL=24*60*60*1000;
const known=new Set(["blueprint_id","version","title","nodes","edges"]);
export async function graphReviewRequest(request,storage,compile,now=Date.now()){
 const subject=request.headers.get("X-SourceA-Verified-Subject");
 if(new URL(request.url).hostname!=="graph-internal"||typeof subject!=="string"||subject.length>256||!subject.trim())return json({error:"verified_browser_subject_required"},401);
 const ownerKey=await hex("sourcea:"+subject);
 const key="review_intents:"+ownerKey;
 if(request.method==="GET"){
   const rows=await storage.get(key)||[];
   const path=new URL(request.url).pathname;
   if(path!=="/internal/reviews"){
     const id=path.slice("/internal/reviews/".length);
     if(!path.startsWith("/internal/reviews/")||!reviewId.test(id))return json({error:"review_not_found"},404);
     const row=rows.find(r=>r.review_id===id);
     if(!row)return json({error:"review_not_found"},404);
     return json({ok:true,review:{...row,state:row.expires_at<=now?"EXPIRED":row.state},execution_authorized:false});
   }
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
   const pointer=await tx.get(lookup(id));
   if(pointer&&(pointer.owner_key!==key||pointer.review_id!==id))return json({error:"review_index_conflict"},409);
   if(existing&&existing.expires_at>now){
     // Repair a legacy review's lookup only after its exact owner re-reviews.
     if(!pointer)await tx.put(lookup(id),{owner_key:key,review_id:id});
     return json({ok:true,replayed:true,review:existing,execution_authorized:false});
   }
   // Lookup is a pointer to the same authoritative owner record, not another
   // queue. Prune lookup entries with the existing bounded review TTL.
   for(const row of rows.filter(r=>r.expires_at<=now&&r.review_id!==id)){
     const prior=await tx.get(lookup(row.review_id));
     if(prior?.owner_key===key&&prior.review_id===row.review_id)await tx.delete(lookup(row.review_id));
   }
   rows=rows.filter(row=>row.expires_at>now&&row.review_id!==id);
   if(rows.length>=maxRecords)return json({error:"review_capacity_reached"},429);
   const row={schema:"sourcea_graph_review_intent_v1",review_id:id,organization_id:"sourcea",blueprint_id:plan.blueprint_id,blueprint_version:plan.blueprint_version,plan_hash:plan.plan_hash,node_count:plan.nodes.length,state:"PENDING_OWNER_AUTHORITY",created_at:now,expires_at:now+TTL,governor_decision_id:null,company_work_packet_id:null,permit_id:null,lease_id:null,verified_receipt_id:null,next_action:"Owner must commission Company OS admission, Governor permit and independent executor/verifier. This review is not a dispatch."};
   rows.push(row);await tx.put(key,rows);await tx.put(lookup(id),{owner_key:key,review_id:id});
   return json({ok:true,replayed:false,review:row,execution_authorized:false},201);
 });
}


// Only the existing authenticated Founder workload service may read this
// exact review digest. The Worker reconstructs this internal request after
// signed ingress verification. No raw subject/config or execution authority.
export async function graphFounderReviewRead(request,storage,now=Date.now()){
 const url=new URL(request.url);
 if(url.hostname!=="graph-internal"||request.method!=="GET"||
    request.headers.get("X-SourceA-Verified-Caller")!=="founder-os"||
    request.headers.get("X-SourceA-Verified-Org")!=="sourcea")return json({error:"founder_service_identity_required"},401);
 const prefix="/internal/founder-reviews/", id=url.pathname.slice(prefix.length);
 if(!url.pathname.startsWith(prefix)||!reviewId.test(id)||url.search)return json({error:"review_not_found"},404);
 return storage.transaction(async tx=>{
  const pointer=await tx.get(lookup(id));
  if(!pointer||pointer.review_id!==id||!/^review_intents:[a-f0-9]{64}$/.test(pointer.owner_key||""))return json({error:"review_not_found"},404);
  const rows=await tx.get(pointer.owner_key)||[];
  const row=rows.find(r=>r.review_id===id&&r.organization_id==="sourcea");
  if(!row)return json({error:"review_not_found"},404);
  if(row.expires_at<=now)return json({error:"review_expired",execution_authorized:false},410);
  // Fixed minimal projection, same ID and plan digest. Never serialize
  // arbitrary storage fields, raw graph configuration or owner identity.
  const review={
   schema:row.schema,review_id:row.review_id,organization_id:row.organization_id,
   blueprint_id:row.blueprint_id,blueprint_version:row.blueprint_version,plan_hash:row.plan_hash,
   node_count:row.node_count,state:row.state,created_at:row.created_at,expires_at:row.expires_at,
   governor_decision_id:row.governor_decision_id||null,company_work_packet_id:row.company_work_packet_id||null,
   permit_id:row.permit_id||null,lease_id:row.lease_id||null,verified_receipt_id:row.verified_receipt_id||null,
   next_action:row.next_action,
  };
  if(!hash.test(review.plan_hash||"")||!token.test(review.blueprint_id||"")||!token.test(review.blueprint_version||"")||
     !Number.isSafeInteger(review.node_count)||review.node_count<1||!Number.isSafeInteger(review.expires_at))return json({error:"review_integrity_failed"},409);
  return json({ok:true,review,execution_authorized:false});
 });
}
