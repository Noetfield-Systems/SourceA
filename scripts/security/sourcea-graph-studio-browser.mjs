import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {mkdtemp,mkdir,readFile,writeFile,copyFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {spawn} from "node:child_process";
import {once} from "node:events";
const prefix=process.env.SOURCEA_GRAPH_TEST_PREFIX||"/tmp/sourcea-graph-browser";
const require=createRequire(join(prefix,"package.json"));
const {chromium}=require("playwright"),esbuild=require("esbuild");
const root=resolve(process.cwd()),tmp=await mkdtemp(join(tmpdir(),"sourcea-graph-local-")),assets=join(tmp,"assets"),state=join(tmp,"state");
const port=8795,origin="http://127.0.0.1:"+port;
let worker,browser,output="";
const cleanEnv={...process.env,CI:"1",WRANGLER_SEND_METRICS:"false"};
for(const k of ["CLOUDFLARE_API_TOKEN","CLOUDFLARE_ACCOUNT_ID","CF_API_TOKEN","CLOUDFLARE_API_KEY","CLOUDFLARE_EMAIL"])delete cleanEnv[k];
await mkdir(assets);
await esbuild.build({entryPoints:[join(root,"apps/graph-studio-web/app.js")],bundle:true,platform:"browser",format:"esm",
  outfile:join(assets,"app.js"),nodePaths:[join(prefix,"node_modules")],logLevel:"error"});
let html=await readFile(join(root,"apps/graph-studio-web/index.html"),"utf8");
html=html.replace(/<link[^>]+https?:\/\/[^>]+>\s*/g,"").replace(/<script type="importmap">[\s\S]*?<\/script>/,"")
  .replace("</head>",'<link rel="stylesheet" href="/flow.css" /></head>');
await writeFile(join(assets,"index.html"),html);
await copyFile(join(prefix,"node_modules/@xyflow/react/dist/style.css"),join(assets,"flow.css"));
const config=join(tmp,"wrangler.jsonc");
await writeFile(config,JSON.stringify({name:"sourcea-graph-studio-local-fixture",main:join(root,"scripts/security/fixtures/sourcea-graph-studio-local.worker.ts"),
 compatibility_date:"2024-11-01",compatibility_flags:["nodejs_compat"],workers_dev:false,
 // Match independently observed existing production asset-first routing exactly.
 // Programmatic unmatched /api/studio requests must still reach the BFF; navigation is not an API request.
 assets:{directory:assets,binding:"ASSETS",not_found_handling:"single-page-application",run_worker_first:["/v1/*","/health"]},
 durable_objects:{bindings:[{name:"GRAPH_STUDIO",class_name:"GraphStudioCoordinatorDO"}]},
 migrations:[{tag:"v1",new_sqlite_classes:["GraphStudioCoordinatorDO"]}]}));
async function start(){
 output="";
 worker=spawn(join(prefix,"node_modules/.bin/wrangler"),["dev","--local","--ip","127.0.0.1","--port",String(port),"--config",config,"--persist-to",state],
  {env:cleanEnv,detached:true,stdio:["ignore","pipe","pipe"]});
 for(const s of [worker.stdout,worker.stderr])s.on("data",b=>{output=(output+b.toString()).slice(-16000)});
 const end=Date.now()+90000;
 while(Date.now()<end){
  if(worker.exitCode!==null)throw Error("local worker exited "+output);
  try{const r=await fetch(origin+"/fixture-health",{signal:AbortSignal.timeout(1000)});if(r.ok&&(await r.json()).status==="local-fixture-only")return}catch{}
  await new Promise(r=>setTimeout(r,250));
 }
 throw Error("local worker startup timeout "+output);
}
async function stop(){
 if(!worker)return;
 if(worker.exitCode===null&&worker.signalCode===null){
  const ended=once(worker,"exit");try{process.kill(-worker.pid,"SIGTERM")}catch{}
  await Promise.race([ended,new Promise(r=>setTimeout(r,2500))]);
  if(worker.exitCode===null&&worker.signalCode===null)try{process.kill(-worker.pid,"SIGKILL")}catch{}
 }
 worker=null;
}
async function context(owner,viewport={width:1360,height:900}){
 const c=await browser.newContext({viewport});
 await c.addCookies([{name:"sourcea_graph_fixture",value:owner,url:origin}]);
 await c.route("**/*",r=>r.request().url().startsWith(origin+"/")?r.continue():r.abort());
 return c;
}
const waitText=(page,text)=>page.locator(".toolbar .status").filter({hasText:text}).waitFor({timeout:15000});
async function save(page){
 const resp=page.waitForResponse(r=>r.url()===origin+"/api/studio/drafts"&&r.request().method()==="POST");
 await page.getByRole("button",{name:"Save draft",exact:true}).click();
 const r=await resp;return {status:r.status(),body:await r.json()};
}
try{
 await start();
 const unauth=await fetch(origin+"/api/studio/drafts",{headers:{"accept":"application/json"}});
 assert.equal(unauth.status,401,"unmatched programmatic API path accidentally served SPA");
 assert.equal((await unauth.json()).error,"fixture_owner_required");
 browser=await chromium.launch({headless:true});
 const a=await context("owner-a"),page=await a.newPage();
 await page.goto(origin);await waitText(page,"Loaded golden workflow");
 assert.ok(await page.locator('[data-handleid="event"]').count()>0,"actual named React Flow handles absent");
 // A real new node and typed edge from live manifest controls.
 await page.locator(".palette").getByRole("button",{name:"SG Pod",exact:true}).click();
 await page.locator('#graph-target-port option[value^="n_RolePod_SG_"]').first().waitFor({state:"attached"});
 const newTarget=await page.locator("#graph-target-port option").evaluateAll(opts=>opts.map(o=>o.value).find(v=>v.startsWith("n_RolePod_SG_")&&v.endsWith("|event")));
 assert.ok(newTarget);
 await page.locator("#graph-source-port").selectOption("n_event|event");
 await page.locator("#graph-target-port").selectOption(newTarget);
 const validation=page.waitForResponse(r=>r.url()===origin+"/api/studio/blueprints/validate"&&r.request().method()==="POST");
 await page.getByRole("button",{name:"Connect ports",exact:true}).click();await waitText(page,"Linked event");
 await page.getByRole("button",{name:"Validate",exact:true}).click();
 const vr=await validation,body=vr.request().postDataJSON();
 assert.ok(body.graph.edges.some(e=>e.from_node==="n_event"&&e.from_port==="event"&&e.to_node===newTarget.split("|")[0]&&e.to_port==="event"));
 assert.equal(vr.status(),200);await waitText(page,"Validate PASS");
 assert.equal(await page.getByRole("button",{name:"Save for owner review"}).isEnabled(),true);
 await page.getByLabel("Draft title").fill("Owner workflow A");
 assert.equal(await page.getByRole("button",{name:"Save for owner review"}).isEnabled(),false,"stale validation remained enabled");
 const first=await save(page);assert.equal(first.status,201,JSON.stringify(first.body));await waitText(page,"Saved durable owner draft");
 const id=first.body.draft.draft_id;
 await page.getByLabel("Draft title").fill("Owner workflow A revised");
 const second=await save(page);assert.equal(second.status,200,JSON.stringify(second.body));assert.equal(second.body.draft.revision,2);
 await waitText(page,"Saved durable owner draft");
 await page.reload();await waitText(page,"Restored Owner workflow A revised");
 assert.equal(await page.getByLabel("Draft title").inputValue(),"Owner workflow A revised");
 assert.ok(await page.locator("#graph-target-port option").evaluateAll((opts,value)=>opts.some(o=>o.value===value),newTarget));
 await page.getByRole("button",{name:"Validate",exact:true}).click();await waitText(page,"Validate PASS");
 await page.getByRole("button",{name:"Save for owner review"}).click();await waitText(page,"Review saved");
 assert.ok(await page.locator(".review-intents").getByText("WorkPacket: not issued", {exact:false}).count()>0);
 assert.equal(await page.getByRole("button",{name:"Run disabled: Governor permit required"}).isEnabled(),false);
 // Second owner may neither enumerate nor guess the first owner's durable draft.
 const b=await context("owner-b"),foreign=await b.newPage();await foreign.goto(origin);await waitText(foreign,"Loaded golden workflow");
 assert.equal(await foreign.getByRole("button",{name:"Open Owner workflow A revised"}).count(),0);
 assert.equal((await b.request.get(origin+"/api/studio/drafts/"+id)).status(),404);
 // Old backend compatibility: editor/compile remain usable, storage never faked.
 const legacy=await context("owner-a"),legacyPage=await legacy.newPage();
 await legacyPage.route(origin+"/api/studio/drafts",route=>route.fulfill({status:404,contentType:"application/json",body:JSON.stringify({error:"browser_route_not_found"})}));
 await legacyPage.goto(origin);await waitText(legacyPage,"durable owner drafts unavailable on this runtime");
 assert.equal(await legacyPage.getByRole("button",{name:"Save draft",exact:true}).isEnabled(),false);
 await legacyPage.getByRole("button",{name:"Validate",exact:true}).click();await waitText(legacyPage,"Validate PASS");
 // Two actual browser tabs cannot overwrite an independently updated revision.
 const other=await a.newPage();await other.goto(origin);await waitText(other,"Restored Owner workflow A revised");
 await page.getByLabel("Draft title").fill("Owner workflow A latest");const third=await save(page);
 assert.equal(third.status,200);assert.equal(third.body.draft.revision,3);
 await other.getByLabel("Draft title").fill("Unsaved conflicting workflow");const conflict=await save(other);
 assert.equal(conflict.status,409);await waitText(other,"Draft revision changed elsewhere");
 assert.equal(await other.getByLabel("Draft title").inputValue(),"Unsaved conflicting workflow");
 await stop();await start();
 const mobile=await context("owner-a",{width:390,height:844}),restored=await mobile.newPage();await restored.goto(origin);
 await waitText(restored,"Restored Owner workflow A latest");
 assert.equal(await restored.getByLabel("Draft title").inputValue(),"Owner workflow A latest");
 assert.ok(await restored.locator("#graph-target-port option").evaluateAll((opts,value)=>opts.some(o=>o.value===value),newTarget));
 assert.ok(await restored.getByRole("button",{name:"Save draft",exact:true}).isVisible());
 console.log("PASS actual Chromium + local Workerd/SQLite DO: named port compile, stale validation denied, owner draft save/revision/restore, foreign owner denial, concurrent revision conflict, exact new-process mobile restore; no provider or execution authority");
}catch(e){console.error(output);throw e}
finally{await browser?.close();await stop();await rm(tmp,{recursive:true,force:true})}
