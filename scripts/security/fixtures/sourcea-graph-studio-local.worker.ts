// Local-only test harness. Production Graph Worker retains Access JWT auth.
// This fixture routes two synthetic users through the exact existing BFF,
// GraphStudioCoordinatorDO and compiler; no real provider credentials.
import { GraphStudioCoordinatorDO } from "../../../cloud/workers/sourcea-graph-studio-v1/src/index.ts";
import { mapGraphBrowserRoute, browserRequestAllowed } from "../../../cloud/workers/sourcea-graph-studio-v1/src/browser-session.mjs";
export {GraphStudioCoordinatorDO};
export default {
 async fetch(request:Request,env:{ASSETS:Fetcher;GRAPH_STUDIO:DurableObjectNamespace}){
   const path=new URL(request.url).pathname;
   if(path==="/fixture-health"||path==="/health")return Response.json({status:"local-fixture-only"});
   if(!path.startsWith("/api/studio/"))return env.ASSETS.fetch(request);
   const subject=(request.headers.get("cookie")||"").match(/(?:^|;\s*)sourcea_graph_fixture=(owner-a|owner-b)(?:;|$)/)?.[1];
   if(!subject)return Response.json({error:"fixture_owner_required"},{status:401});
   const route=mapGraphBrowserRoute(request);
   if(!route.ok)return Response.json({error:route.reason},{status:route.status});
   const scope=await browserRequestAllowed(request,route);
   if(!scope.ok)return Response.json({error:scope.reason},{status:scope.status});
   const input=request.method==="POST"?await request.arrayBuffer():undefined;
   const stub=env.GRAPH_STUDIO.get(env.GRAPH_STUDIO.idFromName("graph-studio-v1"));
   return stub.fetch(new Request("https://graph-internal"+scope.mapped,{
     method:request.method,...(input?{body:input}:{}),headers:{"content-type":"application/json","X-SourceA-Verified-Subject":subject}
   }));
 }
};
