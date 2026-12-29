// Shared pure editor model. The existing Graph Worker is the authoritative
// owner boundary; this module supplies exact named manifest ports and only
// safe, declared configuration values. Credential input never belongs here.
const plain = v => !!v && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const safeGoldenConfig = Object.freeze({
  EventIngest: Object.freeze({event_type:"webpage_repair_request"}),
  Executor_RunwayGoalKernel: Object.freeze({executor_class:"RUNWAY_GOAL_KERNEL"}),
});
export function safeNodeConfig(manifest, value={}) {
  if(!manifest || !plain(value))return null;
  const properties=manifest.config_schema?.properties||{};
  const golden=safeGoldenConfig[manifest.node_kind]||{};
  const out={};
  for(const [name,input] of Object.entries(value)){
    if(Object.hasOwn(golden,name)&&input===golden[name])out[name]=input;
    else if(manifest.node_kind==="Executor_RunwayGoalKernel"&&name==="human_tax_visible"&&typeof input==="boolean")out[name]=input;
    else if(Object.hasOwn(properties,name)&&properties[name]?.type==="boolean"&&typeof input==="boolean")out[name]=input;
    else return null;
  }
  return out;
}
export function registryManifest(registry, kind, version="1.0.0"){
  return registry.find(m=>m.node_kind===kind&&m.version===version);
}
export function typedConnection(nodes, edges, connection){
  const from=nodes.find(n=>n.id===connection.source),to=nodes.find(n=>n.id===connection.target);
  if(!from||!to||from.id===to.id||!connection.sourceHandle||!connection.targetHandle)return null;
  const out=(from.data.ports_out||[]).find(p=>p.name===connection.sourceHandle);
  const input=(to.data.ports_in||[]).find(p=>p.name===connection.targetHandle);
  if(!out||!input||(out.type!==input.type&&out.type!=="Any"&&input.type!=="Any"))return null;
  if(edges.some(e=>e.target===to.id&&(e.targetHandle||e.data?.to_port)===input.name))return null;
  return {...connection,sourceHandle:out.name,targetHandle:input.name,data:{from_port:out.name,to_port:input.name}};
}
export function buildFlow(graph,layout,registry){
  const pos=layout?.positions||{};
  return {
    nodes:graph.nodes.map((n,i)=>{
      const manifest=registryManifest(registry,n.node_kind,n.manifest_version);
      return {id:n.id,type:"studio",position:{x:pos[n.id]?.x??(i%5)*260,y:pos[n.id]?.y??Math.floor(i/5)*175},
        data:{label:manifest?.title||n.node_kind.replace(/_/g," "),kind:n.node_kind,manifest_version:n.manifest_version,
          config:n.config||{},color:pos[n.id]?.color,ports_in:manifest?.ports_in||[],ports_out:manifest?.ports_out||[]}};
    }),
    edges:graph.edges.map(e=>({id:e.id,source:e.from_node,target:e.to_node,sourceHandle:e.from_port,targetHandle:e.to_port,
      data:{from_port:e.from_port,to_port:e.to_port,...(e.explicit_loop?{explicit_loop:true}:{})}}))
  };
}
export function graphFromFlow(nodes,edges,meta){
  return {blueprint_id:meta.blueprint_id,version:meta.version,title:meta.title,
    nodes:nodes.map(n=>({id:n.id,node_kind:n.data.kind,manifest_version:n.data.manifest_version||"1.0.0",
      ...(n.data.config&&Object.keys(n.data.config).length?{config:n.data.config}:{})})),
    edges:edges.map((e,i)=>({id:e.id||"e_"+i,from_node:e.source,from_port:e.sourceHandle||e.data?.from_port||"",
      to_node:e.target,to_port:e.targetHandle||e.data?.to_port||"",...(e.data?.explicit_loop?{explicit_loop:true}:{})}))};
}
export function layoutFromFlow(nodes,meta){
  return {blueprint_id:meta.blueprint_id,version:meta.version,positions:Object.fromEntries(nodes.map(n=>[n.id,
    {x:n.position.x,y:n.position.y,...(n.data.color?{color:n.data.color}:{})}]))};
}
