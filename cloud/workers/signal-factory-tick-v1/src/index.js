/** Deprecated standalone scheduler; canonical loop specialist owns the signal slot. */
export default {
 async scheduled(_event,_env,_ctx){/* intentionally do not start duplicate work */},
 async fetch(request){
  const url=new URL(request.url);
  if(url.pathname==="/health"&&request.method==="GET")return Response.json({ok:true,service:"signal-factory-cron-v1",state:"DEPRECATED",scheduler:"sourcea-loop-specialist-tick-v1",runtime_execution:false});
  if(url.pathname==="/tick"&&request.method==="POST")return Response.json({ok:false,error:"deprecated_duplicate_scheduler",execution_attempted:false},{status:409});
  return Response.json({ok:false,error:"not_found"},{status:404});
 }
};
