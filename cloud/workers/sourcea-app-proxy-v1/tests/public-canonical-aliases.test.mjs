import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
const src = await readFile(new URL("../src/index.js",import.meta.url), "utf8");
const worker = (await import("data:text/javascript;base64,"+Buffer.from(src).toString("base64"))).default;
const aliases = new Map([
  ["/kernel", "/sourcea/kernel/"], ["/kernel/", "/sourcea/kernel/"],
  ["/pricing", "/sourcea/pricing"], ["/pricing/", "/sourcea/pricing"],
  ["/apps", "/sourcea/app-studio"], ["/apps/", "/sourcea/app-studio"],
  ["/operating-brain-install/", "/sourcea/operating-brain-install"],
  ["/forge/terminal", "/sourcea/forge/terminal"], ["/forge/terminal/", "/sourcea/forge/terminal"],
]);
test("nine exact aliases are same-host GET/HEAD redirects with query and no origin fetch", async () => {
 const original=globalThis.fetch;
 globalThis.fetch=async()=>{throw Error("unexpected upstream");};
 try{
  for(const host of ["sourcea.app","www.sourcea.app"])for(const method of ["GET","HEAD"])for(const [path,target] of aliases){
   const res=await worker.fetch(new Request("https://"+host+path+"?from=sourcea&x=a%2Bb&x=2",{method}),{});
   assert.equal(res.status,302);
   assert.equal(res.headers.get("location"),"https://"+host+target+"?from=sourcea&x=a%2Bb&x=2");
   assert.equal(aliases.has(target),false);
  }
 }finally{globalThis.fetch=original;}
});
test("exact canonical target serves actual upstream once, no loop; regional SKUs preserved",async()=>{
 const original=globalThis.fetch, calls=[];
 globalThis.fetch=async req=>{calls.push(new URL(req.url));return new Response("page:"+new URL(req.url).pathname,{headers:{"content-type":"text/html"}});};
 try{
  for(const path of new Set(aliases.values())){
   const res=await worker.fetch(new Request("https://sourcea.app"+path+"?source=x%2By"),{});
   assert.equal(res.status,200);assert.equal(await res.text(),"page:"+path);
   assert.equal(calls.at(-1).origin,"https://sourcea-com.pages.dev");assert.equal(calls.at(-1).search,"?source=x%2By");
  }
  for(const [host,expected] of [["sourcea.ca","/sourcea/ai-value-governance"],["www.sourcea.ca","/sourcea/ai-value-governance"],["sourcea.uk","/sourcea/enterprise-ai-control-plane"],["www.sourcea.uk","/sourcea/enterprise-ai-control-plane"]]){
   const res=await worker.fetch(new Request("https://"+host+"/"),{});assert.equal(res.status,200);assert.equal(calls.at(-1).pathname,expected);
  }
  const bare=await worker.fetch(new Request("https://sourcea.app/operating-brain-install"),{});
  assert.equal(bare.status,200);assert.equal(calls.at(-1).pathname,"/sourcea/operating-brain-install");
  const signed=await worker.fetch(new Request("https://sourcea.app/auth/sign-in?next=%2Fforge%2Fterminal"),{});
  assert.equal(signed.status,200);assert.equal(calls.at(-1).search,"?next=%2Fforge%2Fterminal");
  const err=await worker.fetch(new Request("https://sourcea.app/api/unknown"),{});
  assert.equal(err.status,404);assert.equal((await err.json()).error,"api_route_not_found");
  const post=await worker.fetch(new Request("https://sourcea.app/pricing/",{method:"POST"}),{});
  assert.equal(post.status,200);assert.equal(calls.at(-1).pathname,"/pricing/");
 }finally{globalThis.fetch=original;}
});
test("specific upstream redirect query isn't concatenated with incoming query",async()=>{
 const original=globalThis.fetch,calls=[];
 globalThis.fetch=async req=>{const u=new URL(req.url);calls.push(u);return calls.length===1?new Response(null,{status:302,headers:{location:"/sourcea/forge/terminal/workspace?next=%2Fdocs%2F"}}):new Response("ok");};
 try{
  const res=await worker.fetch(new Request("https://sourcea.app/forge/terminal/workspace?next=%2Fdocs%2F"),{});
  assert.equal(res.status,200);assert.equal(calls.length,2);
  assert.equal(calls[1].search,"?next=%2Fdocs%2F");assert.equal(calls[1].searchParams.getAll("next").length,1);
 }finally{globalThis.fetch=original;}
});
