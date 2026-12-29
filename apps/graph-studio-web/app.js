import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildFlow, graphFromFlow, layoutFromFlow, registryManifest, safeNodeConfig, typedConnection } from "./editor-model.mjs";
import { createRoot } from "react-dom/client";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useEdgesState,
  useNodesState,
  Handle,
  Position,
} from "@xyflow/react";

const h = React.createElement;
// Same-origin Cloudflare Access cookie only. No service identity or API URL
// can be configured from browser JS. Publish/run require Governor permits.
const API = "/api/studio";

function api(path, opts = {}) {
  if (!/^\/v1\/[a-zA-Z0-9/_-]+$/.test(path)) {
    return Promise.resolve({ ok: false, status: 400, body: { error: "invalid_route" } });
  }
  return fetch(API + path.slice(3), {
    ...opts,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      "X-SourceA-Studio-Request": "1",
      ...(opts.headers || {}),
    },
  }).then(async (r) => {
    const j = await r.json().catch(() => ({ error: "browser_session_unavailable" }));
    return { ok: r.ok, status: r.status, body: j };
  }).catch(() => ({ ok: false, status: 0, body: { error: "browser_session_unavailable" } }));
}

function StudioNode({data, selected}) {
  const portRow=(port, input)=>h("div",{key:port.name,className:"graph-port-entry",title:port.type},
    h(Handle,{type:input?"target":"source",id:port.name,position:input?Position.Left:Position.Right,style:{top:"50%"}}),
    h("span",null,port.name),h("small",null,port.type));
  return h("div",{className:selected?"selected":"",style:{borderColor:data.color||undefined}},
    h("strong",null,data.label),
    h("div",{className:"graph-node-kind"},data.kind),
    h("div",{className:"graph-port-grid"},
      h("div",{className:"graph-ports in"},...(data.ports_in||[]).map(p=>portRow(p,true))),
      h("div",{className:"graph-ports out"},...(data.ports_out||[]).map(p=>portRow(p,false)))),
    data.runStatus?h("div",{className:data.runStatus},data.runStatus):null);
}
const nodeTypes={studio:StudioNode};

function App() {
  const [registry, setRegistry] = useState([]);
  const [meta, setMeta] = useState({
    blueprint_id: "webpage_repair_l0_v1",
    version: "1.0.0",
    title: "Webpage Repair L0",
  });
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [selected, setSelected] = useState(null);
  const [status, setStatus] = useState("Load golden blueprint to start");
  const [planHash, setPlanHash] = useState("");
  const [runGraph, setRunGraph] = useState(null);
  const [configText, setConfigText] = useState("{}");
  const [validatedFingerprint,setValidatedFingerprint]=useState("");
  const [drafts,setDrafts]=useState([]);
  const [activeDraft,setActiveDraft]=useState(null);
  const [savedFingerprint,setSavedFingerprint]=useState("");
  const [draftBusy,setDraftBusy]=useState(false);
  const [draftAvailable,setDraftAvailable]=useState(null);
  const [sourceChoice,setSourceChoice]=useState("");
  const [targetChoice,setTargetChoice]=useState("");
  const pendingDraft=useRef(null);
  const graph=useMemo(()=>graphFromFlow(nodes,edges,meta),[nodes,edges,meta]);
  const layout=useMemo(()=>layoutFromFlow(nodes,meta),[nodes,meta]);
  const graphFingerprint=JSON.stringify(graph);
  const draftFingerprint=JSON.stringify({graph,layout});
  const dirty=nodes.length>0&&savedFingerprint!==draftFingerprint;
  const validCurrentPlan=!!planHash&&validatedFingerprint===graphFingerprint;
  const [reviews,setReviews] = useState([]);
  const [reviewBusy,setReviewBusy] = useState(false);
  const refreshReviews = useCallback(async()=>{const r=await api("/v1/reviews");if(r.ok)setReviews(r.body.reviews||[]);},[]);

  const applyGraph=(g,l,manifests,draft=null)=>{
    const m={blueprint_id:g.blueprint_id,version:g.version,title:g.title};
    const flow=buildFlow(g,l,manifests);
    setMeta(m);setNodes(flow.nodes);setEdges(flow.edges);setSelected(null);setConfigText("{}");
    setActiveDraft(draft);setSavedFingerprint(JSON.stringify({graph:graphFromFlow(flow.nodes,flow.edges,m),layout:layoutFromFlow(flow.nodes,m)}));
    pendingDraft.current=null;setPlanHash("");setValidatedFingerprint("");setRunGraph(null);setSourceChoice("");setTargetChoice("");
  };
  const canReplace=()=>!dirty||window.confirm("Discard unsaved canvas edits? Saved drafts are retained.");
  const loadGolden=async(manifests=registry,ask=true)=>{
    if(ask&&!canReplace())return false;
    const r=await api("/v1/blueprints/golden");
    if(!r.ok){setStatus("Golden load failed · "+(r.body.error||r.status));return false}
    applyGraph(r.body.graph,r.body.layout,manifests);
    setStatus("Loaded golden workflow · edit and validate");return true;
  };
  const refreshDrafts=async()=>{
    const r=await api("/v1/drafts");
    if(r.ok){setDraftAvailable(true);setDrafts(r.body.drafts||[]);return r.body.drafts||[]}
    setDraftAvailable(false);
    setStatus("Owner draft storage unavailable · "+(r.body.error||r.status));return null;
  };
  const openDraft=async(row,manifests=registry,ask=true)=>{
    if(ask&&!canReplace())return;
    const r=await api("/v1/drafts/"+row.draft_id);
    if(!r.ok){setStatus("Draft restore failed · "+(r.body.error||r.status));return}
    const d=r.body.draft;applyGraph(d.graph,d.layout,manifests,{draft_id:d.draft_id,revision:d.revision});
    setStatus("Restored "+d.graph.title+" · revision "+d.revision);
  };
  const saveDraft=async()=>{
    if(draftBusy||!nodes.length||draftAvailable!==true)return;
    setDraftBusy(true);
    const dId=activeDraft?.draft_id||null,revision=activeDraft?.revision||0;
    const same=pendingDraft.current?.fingerprint===draftFingerprint&&pendingDraft.current?.draftId===dId&&pendingDraft.current?.revision===revision;
    const clientRequestId=same?pendingDraft.current.requestId:crypto.randomUUID();
    pendingDraft.current={fingerprint:draftFingerprint,draftId:dId,revision,requestId:clientRequestId};
    try{
      const r=await api("/v1/drafts",{method:"POST",body:JSON.stringify({draft_id:dId,expected_revision:revision,client_request_id:clientRequestId,graph,layout})});
      if(!r.ok){
        setStatus(r.status===409?"Draft revision changed elsewhere · restore latest or save as new. Unsaved canvas retained.":"Draft save failed · "+(r.body.error||r.status));
        if(r.status===409)await refreshDrafts();return;
      }
      pendingDraft.current=null;setActiveDraft({draft_id:r.body.draft.draft_id,revision:r.body.draft.revision});
      setSavedFingerprint(draftFingerprint);
      setStatus("Saved durable owner draft · revision "+r.body.draft.revision);await refreshDrafts();
    }finally{setDraftBusy(false)}
  };
  const saveAsNew=()=>{setActiveDraft(null);pendingDraft.current=null;setSavedFingerprint("");setStatus("Ready to save a separate owner draft; existing draft retained")};
  const deleteDraft=async row=>{
    if(draftBusy||!window.confirm("Delete saved draft "+row.title+"? This does not affect any reviewed plan."))return;
    setDraftBusy(true);
    try{
      const r=await api("/v1/drafts/delete",{method:"POST",body:JSON.stringify({draft_id:row.draft_id,expected_revision:row.revision})});
      if(!r.ok){setStatus("Draft delete failed · "+(r.body.error||r.status));await refreshDrafts();return}
      if(activeDraft?.draft_id===row.draft_id){setActiveDraft(null);pendingDraft.current=null;setSavedFingerprint("")}
      await refreshDrafts();setStatus("Draft deleted · current canvas retained");
    }finally{setDraftBusy(false)}
  };
  useEffect(()=>{
    (async()=>{
      const reg=await api("/v1/registry");
      if(!reg.ok){setStatus("Owner session required · "+(reg.body.error||reg.status));return}
      const manifests=reg.body.manifests||[];setRegistry(manifests);
      const saved=await refreshDrafts();
      if(saved?.length)await openDraft(saved[0],manifests,false);
      else {const loaded=await loadGolden(manifests,false);if(loaded&&saved===null)setStatus("Loaded golden workflow · durable owner drafts unavailable on this runtime");}
      await refreshReviews();
    })();
  },[]);
  const onConnect=(connection)=>{
    const typed=typedConnection(nodes,edges,connection);
    if(!typed){setStatus("Link rejected · choose matching named ports and an unused input");return}
    const edge={...typed,id:"e_"+crypto.randomUUID()};
    setEdges(eds=>typedConnection(nodes,eds,connection)?addEdge(edge,eds):eds);
    setStatus("Linked "+typed.sourceHandle+" → "+typed.targetHandle+" · revalidate workflow");
  };
  const connectFromInspector=()=>{
    const [source,sourceHandle]=sourceChoice.split("|"),[target,targetHandle]=targetChoice.split("|");
    onConnect({source,target,sourceHandle,targetHandle});
  };
  const onSelectionChange = useCallback(({ nodes: ns }) => {
    const n = ns[0];
    setSelected(n || null);
    setConfigText(JSON.stringify(n?.data?.config || {}, null, 2));
  }, []);

  const applyConfig = () => {
    if (!selected) return;
    try {
      const cfg = safeNodeConfig(registryManifest(registry,selected.data.kind,selected.data.manifest_version), JSON.parse(configText));
      if(!cfg){setStatus("Config rejected · use declared safe manifest values; credentials belong in secure access.");return}
      setNodes((ns) =>
        ns.map((n) => (n.id === selected.id ? { ...n, data: { ...n.data, config: cfg } } : n)),
      );
      setSelected(n=>({...n,data:{...n.data,config:cfg}}));
      setStatus(`Updated config for ${selected.id}; revalidate required`);
    } catch (e) {
      setStatus(`Config JSON invalid: ${e.message}`);
    }
  };

  const addFromPalette = (m) => {
    const id = `n_${m.node_kind}_${crypto.randomUUID().slice(0,8)}`;
    setNodes((ns) => [
      ...ns,
      {
        id,
        type: "studio",
        position: { x: 80 + ns.length * 24, y: 80 + ns.length * 18 },
        data: {
          label: m.title,
          kind: m.node_kind,
          manifest_version: m.version,
          config: {}, ports_in:m.ports_in||[], ports_out:m.ports_out||[],
        },
      },
    ]);
  };

  const validate = async () => {
    const fingerprint=graphFingerprint;
    setPlanHash("");setValidatedFingerprint("");
    const r = await api("/v1/blueprints/validate", { method: "POST", body: JSON.stringify({ graph }) });
    if (r.body.ok) {
      setPlanHash(r.body.plan.plan_hash);
      setValidatedFingerprint(fingerprint);
      setStatus(`Validate PASS · plan_hash=${r.body.plan.plan_hash.slice(0, 16)}…`);
    } else {
      setStatus(`Validate FAIL · ${(r.body.errors || []).map((e) => e.code).join(", ")}`);
    }
  };

  // A valid Access session can inspect/validate a plan, but cannot approve
  // a publish or Runway side effect. The Governor/permit path is still HOLD.
  const gatedPublishing = "Publish and Run require an independently issued Governor action permit.";
  const saveReview = async()=>{
    if(!validCurrentPlan||reviewBusy)return;
    setReviewBusy(true);
    try {const r=await api("/v1/reviews",{method:"POST",body:JSON.stringify({graph,reviewed_plan_hash:planHash})});
      setStatus(r.ok?"Review saved · no execution permit or lease": "Review rejected · "+(r.body.error||r.status));
      if(r.ok)await refreshReviews();
    } finally {setReviewBusy(false);}
  };

  const selectedManifest = useMemo(
    () => registryManifest(registry,selected?.data?.kind,selected?.data?.manifest_version),
    [registry, selected],
  );

  return h(
    "div",
    { className: "shell" },
    h(
      "header",
      null,
      h("div", { className: "brand" }, "SourceA Graph Studio"),
      h(
        "div",
        { className: "law" },
        "Canvas ≠ Brain · plan_hash pins Mesh · React Flow is UI-only",
      ),
    ),
    h(
      "aside",
      { className: "palette" },
      h("h2", null, "Palette"),
      ...registry.map((m) =>
        h(
          "button",
          { key: m.node_kind, type: "button", onClick: () => addFromPalette(m) },
          m.title,
        ),
      ),
    ),
    h(
      "main",
      { className: "canvas" },
      h(
        ReactFlow,
        {
          nodes,
          edges,
          onNodesChange,
          onEdgesChange,
          onConnect,
          isValidConnection:c=>!!typedConnection(nodes,edges,c),
          onSelectionChange,
          nodeTypes,
          fitView: true,
        },
        h(Background, { gap: 18, color: "#2a3542" }),
        h(Controls),
        h(MiniMap),
      ),
    ),
    h(
      "aside",
      { className: "inspector" },
      h("h2", null, "Inspector"),
      h("label",{htmlFor:"graph-draft-title"},"Draft title"),
      h("input",{id:"graph-draft-title",value:meta.title,onChange:e=>setMeta(m=>({...m,title:e.target.value})),maxLength:100}),
      h("div",{className:"graph-draft-status"},activeDraft?"Saved revision "+activeDraft.revision:"New draft",dirty?" · Unsaved edits":""),
      selected
        ? h(
            React.Fragment,
            null,
            h("div", null, h("strong", null, selected.data.label)),
            h("div", { style: { color: "#8b9aab", fontSize: "0.8rem" } }, selected.data.kind),
            selectedManifest?.budget?.human_tax_visible
              ? h(
                  "div",
                  { style: { marginTop: 8, color: "#c4a35a", fontSize: "0.8rem" } },
                  "Human Tax: visible",
                )
              : null,
            h("label", null, "Config (JSON Schema)"),
            h("textarea", {
              rows: 8,
              value: configText,
              onChange: (e) => setConfigText(e.target.value),
            }),
            h(
              "button",
              { type: "button", onClick: applyConfig, style: { marginTop: 8 } },
              "Apply config",
            ),
            selectedManifest
              ? h(
                  React.Fragment,
                  null,
                  h("label", null, "Schema"),
                  h("pre", null, JSON.stringify(selectedManifest.config_schema, null, 2)),
                )
              : null,
          )
        : h("p", { style: { color: "#8b9aab", fontSize: "0.85rem" } }, "Select a node"),
      h("section",{className:"graph-drafts"},h("h2",null,"Owner drafts"),h("p",null,"Editable, private and durable. Drafts do not authorize execution."),
        draftAvailable===false?h("p",{role:"status"},"Durable owner drafts unavailable on this runtime. Existing edit, validate and owner review remain available."):null,
        draftAvailable===false?h("button",{type:"button",onClick:refreshDrafts},"Retry draft storage"):null,
        ...drafts.map(row=>h("article",{key:row.draft_id},h("strong",null,row.title),h("p",null,"Revision "+row.revision+" · "+row.node_count+" nodes"),
          h("button",{type:"button",disabled:draftBusy||draftAvailable!==true,onClick:()=>openDraft(row), "aria-label":"Open "+row.title},"Open"),
          h("button",{type:"button",disabled:draftBusy||draftAvailable!==true,onClick:()=>deleteDraft(row),"aria-label":"Delete "+row.title},"Delete")))),
      h("section",{className:"graph-connect"},h("h2",null,"Connect named ports"),
        h("label",{htmlFor:"graph-source-port"},"From output"),h("select",{id:"graph-source-port",value:sourceChoice,onChange:e=>setSourceChoice(e.target.value)},h("option",{value:""},"Choose output"),
          ...nodes.flatMap(n=>(n.data.ports_out||[]).map(p=>h("option",{key:n.id+"|"+p.name,value:n.id+"|"+p.name},n.data.label+" · "+p.name+" ("+p.type+")")))),
        h("label",{htmlFor:"graph-target-port"},"To input"),h("select",{id:"graph-target-port",value:targetChoice,onChange:e=>setTargetChoice(e.target.value)},h("option",{value:""},"Choose input"),
          ...nodes.flatMap(n=>(n.data.ports_in||[]).map(p=>h("option",{key:n.id+"|"+p.name,value:n.id+"|"+p.name},n.data.label+" · "+p.name+" ("+p.type+")")))),
        h("button",{type:"button",disabled:!sourceChoice||!targetChoice,onClick:connectFromInspector},"Connect ports")),
      h("section", {className:"review-intents"},h("h2",null,"Owner reviews"),h("p",null,"Review records are not native tasks or running agents."),h("button",{type:"button",onClick:refreshReviews},"Refresh evidence"),...reviews.map(row=>h("article",{key:row.review_id},h("strong",null,row.blueprint_id+" · "+row.state),h("p",null,row.plan_hash.slice(0,18)+"… · "+row.node_count+" nodes"),h("code",{title:"Exact reviewed intent ID for the existing FounderOS owner handoff"},row.review_id),h("button",{type:"button",onClick:async()=>{try{await navigator.clipboard.writeText(row.review_id);setStatus("Reviewed intent ID copied · source-only owner readback")}catch{setStatus("Select and copy the exact reviewed intent ID shown above")}}},"Copy review ID"),h("p",null,"WorkPacket: not issued · Permit: not issued · Lease: none · Receipt: none"),h("p",null,row.next_action)))),
      runGraph
        ? h(
            "div",
            { className: "node-status" },
            h("h2", null, "Run Graph"),
            h(
              "ul",
              { style: { padding: 0 } },
              ...(runGraph.nodes || []).map((n) =>
                h("li", { key: n.id, className: n.status }, `${n.id}: ${n.status}`),
              ),
            ),
          )
        : null,
    ),
    h(
      "div",
      { className: "toolbar" },
      h("button", { type: "button", onClick: ()=>loadGolden(), disabled:draftBusy }, "Load golden"),
      h("button",{type:"button",onClick:saveDraft,disabled:draftBusy||!nodes.length||draftAvailable!==true},"Save draft"),
      h("button",{type:"button",onClick:saveAsNew,disabled:draftBusy||!activeDraft||draftAvailable!==true},"Save as new"),
      h("button", { type: "button", onClick: validate }, "Validate"),
      h("button",{type:"button",onClick:saveReview,disabled:!validCurrentPlan||reviewBusy},"Save for owner review"),
      h("button", {
        type: "button", className: "primary", disabled: true,
        title: gatedPublishing, "aria-label": "Publish disabled: Governor permit required",
      }, "Publish · permit required"),
      h("button", {
        type: "button", className: "primary", disabled: true,
        title: gatedPublishing, "aria-label": "Run disabled: Governor permit required",
      }, "Run · permit required"),
      h("div", { className: "status" }, status),
    ),
  );
}

createRoot(document.getElementById("root")).render(h(App));
