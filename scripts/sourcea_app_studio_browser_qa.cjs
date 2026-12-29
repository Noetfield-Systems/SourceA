#!/usr/bin/env node
/**
 * Browser QA for the SourceA v4 app studio in a local production-dist server.
 * Uses a downloaded Playwright Chromium on GitHub Actions; no external app APIs.
 */
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const { chromium }=require('playwright');
const base=process.env.SOURCEA_QA_URL||'http://127.0.0.1:8765';
const shots=process.env.SOURCEA_QA_SCREENSHOTS||'/tmp/sourcea-app-studio-screenshots';
async function offlineNetwork(page){
  const origin=new URL(base).origin;
  await page.route('**/*', route=>{
    if(new URL(route.request().url()).origin===origin)return route.continue();
    const css=route.request().resourceType()==='stylesheet';
    return route.fulfill({status:200,contentType:css?'text/css':'application/json',body:css?'':'{}'});
  });
}
const sizes=[{name:'phone320',width:320,height:750},{name:'phone390',width:390,height:844},{name:'tablet768',width:768,height:1024},{name:'desktop1440',width:1440,height:900}];
(async()=>{
  fs.mkdirSync(shots,{recursive:true});
  const browser=await chromium.launch({headless:true});
  const results=[];
  const mirraInvite = 'https://sourcea.app/?utm_source=app_studio&utm_medium=share&utm_campaign=mirra#mirra';
  try{
    for(const size of sizes){
      const page=await browser.newPage({viewport:{width:size.width,height:size.height},deviceScaleFactor:1,reducedMotion:'reduce'});
      await offlineNetwork(page);
      const errors=[];
      page.on('pageerror',e=>errors.push({type:'pageerror',message:e.message,stack:e.stack}));
      page.on('console',message=>{
        if(message.type()==='error') errors.push({type:'console',message:message.text(),location:message.location()});
      });
      page.on('requestfailed',request=>errors.push({type:'requestfailed',url:request.url(),failure:request.failure()?.errorText||'unknown'}));
      const cdp=await page.context().newCDPSession(page);
      cdp.on('Debugger.scriptFailedToParse',event=>errors.push({
        type:'scriptFailedToParse',
        url:event.url,
        error:event.errorMessage,
        startLine:event.startLine,
        startColumn:event.startColumn,
        source:(event.scriptSource||'').slice(0,240)
      }));
      await cdp.send('Debugger.enable');
      await page.route('http://127.0.0.1:13020/api/brain/chat/v1',async route=>{
        if(route.request().method()==='GET'){
          await route.fulfill({json:{schema:'sourcea-brain-chat-status-v1',ok:true,ai_model_ready:true,provider:'test-runtime'}});
        }else{
          await route.fulfill({json:{ok:true,reply:'SourceA is an AI execution platform with verifiable delivery.',citations:[]}});
        }
      });
      await page.addInitScript(()=>{window.__studioShareAttempts=[];Object.defineProperty(navigator,'share',{configurable:true,value:async payload=>{window.__studioShareAttempts.push(payload);}});});
      const response=await page.goto(base+'/sourcea/app-studio.html',{waitUntil:'domcontentloaded',timeout:30000});
      await page.locator('#studio-title').waitFor();
      await page.evaluate(()=>document.fonts.ready);
      const dimensions=await page.evaluate(()=>({
        innerWidth:window.innerWidth,
        documentWidth:document.documentElement.scrollWidth,
        bodyWidth:document.body.scrollWidth,
        title:document.title,
        hero:getComputedStyle(document.querySelector('.studio-hero')).display,
        css:getComputedStyle(document.querySelector('body')).backgroundColor
      }));
      const overflow=Math.max(dimensions.documentWidth,dimensions.bodyWidth)-dimensions.innerWidth;
      const cardCount=await page.locator('.work-card').count();
      const ownership=await page.locator('.ownership-note').innerText();
      if(response.status()!==200)throw Error(size.name+': HTTP '+response.status());
      if(overflow>2)throw Error(size.name+': '+overflow+'px horizontal overflow '+JSON.stringify(dimensions));
      if(dimensions.css==='rgba(0, 0, 0, 0)')throw Error(size.name+': stylesheet did not load');
      if(cardCount!==3)throw Error(size.name+': expected exactly 3 live product cards, got '+cardCount);
      if(!ownership.includes('independently branded'))throw Error(size.name+': independent ownership notice missing');
      await page.locator('[data-studio-share="mirra"]').click();
      const sharePayload=await page.evaluate(()=>window.__studioShareAttempts[0]);
      if(!sharePayload||sharePayload.url!==mirraInvite)throw Error(size.name+': live MIRRA share payload was not dispatched');
      if(!(await page.locator('#studio-share-status').innerText()).includes('Shared'))throw Error(size.name+': share status was not announced');
      if(errors.length)throw Error(size.name+': JS errors: '+JSON.stringify(errors));
      if(size.width<=768){
        const toggle=page.locator('.nav-toggle');
        await toggle.click();
        if(await toggle.getAttribute('aria-expanded')!=='true')throw Error(size.name+': mobile menu did not open');
        await page.keyboard.press('Escape');
        if(await toggle.getAttribute('aria-expanded')!=='false')throw Error(size.name+': Escape did not close menu');
      }
      await page.screenshot({path:path.join(shots,size.name+'.png'),fullPage:true,animations:'disabled'});
      results.push({size:size.name,width:size.width,overflow,products:cardCount,jsErrors:errors.length,cssLoaded:true,mobileNavigation:size.width<=768?'PASS':'DESKTOP'});
      const home = await page.goto(base + '/', {waitUntil:'domcontentloaded'});
      if(home.status()!==200) throw Error(size.name+': public home HTTP '+home.status());
      await page.getByRole('heading', {name:/Build AI systems\. See how they run\./i}).waitFor();
      const homeOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if(homeOverflow>2) throw Error(size.name+': command-center homepage overflow '+homeOverflow);
      if(await page.locator('#sa-biz-command.sa-fleet').count()!==1) throw Error(size.name+': live SourceA fleet command console is missing');
      if(await page.locator('[data-biz-tab]').count()!==4) throw Error(size.name+': Live Proof / Overview / Pipeline / Ops tabs are incomplete');
      try {
        await page.waitForFunction(() => {
          const pill = document.querySelector('#sa-biz-command .sa-live-pill');
          const heading = document.querySelector('[data-biz-panel="aeg"] .sa-fleet-head');
          const note = document.querySelector('#sa-biz-command .sa-metric-note');
          return pill && heading && note &&
            pill.dataset.freshness === 'snapshot' &&
            pill.textContent.includes('Saved proof') &&
            heading.textContent.includes('saved verification snapshot') &&
            /factory.*snapshot/i.test(note.textContent);
        }, null, {timeout:10000});
      } catch (error) {
        const state = await page.evaluate(() => ({
          readyState: document.readyState,
          liveConsole: typeof window.SourceALiveConsole,
          heroConsole: typeof window.SourceAHeroConsole,
          pill: document.querySelector('#sa-biz-command .sa-live-pill')?.outerHTML || null,
          heading: document.querySelector('[data-biz-panel="aeg"] .sa-fleet-head')?.outerHTML || null,
          note: document.querySelector('#sa-biz-command .sa-metric-note')?.outerHTML || null,
          tabPanels: [...document.querySelectorAll('[data-biz-panel]')].map(el => el.dataset.bizPanel),
          feedText: document.querySelector('#sa-factory-log')?.innerText || null
        }));
        throw Error(size.name+': snapshot freshness mismatch; page state='+JSON.stringify(state)+'; page errors='+JSON.stringify(errors)+'; cause='+error.message);
      }
      if(errors.length) throw Error(size.name+': home browser errors: '+JSON.stringify(errors));
      const proofBadge = await page.locator('#sa-biz-command .sa-live-pill').innerText();
      if(proofBadge.includes('Live proof')) throw Error(size.name+': stale proof data is still advertised as live');
      const pipelineHeading = await page.locator('[data-biz-panel="pipeline"] .sa-fleet-head').innerText();
      if(!pipelineHeading.includes('pipeline snapshot')) throw Error(size.name+': stale commercial pipeline is not dated as a snapshot');
      if(await page.locator('.sa-root-lane').count()!==10) throw Error(size.name+': six platform capability cards and four original audience roles are required');
      if(await page.locator('#platform-capabilities .sa-root-lane').count()!==6) throw Error(size.name+': six connected SourceA platform capabilities are incomplete');
      for(const role of ['Founder','Builder','Operator','Evaluator']) {
        if(await page.locator('.sa-root-lane .sa-root-lane-num').filter({hasText:role}).count()!==1) throw Error(size.name+': original '+role+' route is missing');
      }
      if(await page.locator('.sa-segment-card').count()!==5) throw Error(size.name+': five audience entry paths are required');
      if(await page.locator('#start-here .sa-entry-path').count()!==3) throw Error(size.name+': free tools / learn & build / scoped delivery paths missing');
      for(const href of ['/calculator','/tools','/guides','/docs','/learn','/eval','/sourcea/forge/terminal','/start','/sourcea/offer','/audit']) {
        if(await page.locator('#start-here a[href="'+href+'"]').count()!==1) throw Error(size.name+': direct entry path missing: '+href);
      }
      const entryOverflow=await page.locator('#start-here').evaluate(el=>el.scrollWidth-el.clientWidth);
      if(entryOverflow>2) throw Error(size.name+': new entry paths overflow '+entryOverflow);

      if(await page.locator('.sa-buyer1-trust [data-trust-receipts-lifetime]').count()===0) throw Error(size.name+': live trust / receipt strip is missing');
      if(await page.locator('#sa-phase0-proof-bar [data-phase0-verdict]').count()===0) throw Error(size.name+': sample verification receipt is missing');
      if(await page.locator('a[href="/sourcea/kernel/"]').count()===0) throw Error(size.name+': Kernel entrypoint is missing');
      if(await page.locator('a[href="/sourcea/forge/terminal"]').count()===0) throw Error(size.name+': Forge Terminal path changed');
      if(await page.locator('a[href="/apps"]').count()===0) throw Error(size.name+': App Studio entrypoint is missing');
      if(await page.locator('.sa-app-studio-teaser').count()!==1) throw Error(size.name+': homepage App Studio teaser is missing');
      if(await page.locator('a[href="https://sourcea-forge-previews.pages.dev/"]').count()===0) throw Error(size.name+': Forge campaign estimator is missing');
      await page.screenshot({path:path.join(shots,'home-'+size.name+'.png'),fullPage:true,animations:'disabled'});
      const platform = await page.goto(base + '/sourcea/platform.html', {waitUntil:'domcontentloaded'});
      if(platform.status()!==200) throw Error(size.name+': platform route HTTP '+platform.status());
      await page.getByRole('heading', {name:/Build, connect and operate intelligent work/i}).waitFor();
      if(await page.locator('#platform-map .sa-root-lane').count()!==6) throw Error(size.name+': platform capability map is incomplete');
      await page.screenshot({path:path.join(shots,'platform-'+size.name+'.png'),fullPage:true,animations:'disabled'});
      await page.close();
    }
    // Real browser regression for hydrated CTA roles. All requests outside the
    // local production-dist server are fixture responses, never live providers.
    const ctaPage=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
    const local=new URL(base);
    await ctaPage.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(u.origin!==local.origin)return route.fulfill({status:200,contentType:route.request().resourceType()==='stylesheet'?'text/css':'application/json',body:route.request().resourceType()==='stylesheet'?'':'{}'});
      if(u.pathname==='/sourcea/forge/terminal'||u.pathname==='/docs'){
        const artifact=u.pathname==='/docs'?'/sourcea/docs.html':'/sourcea/forge/terminal.html';
        const response=await ctaPage.request.get(base+artifact);
        if(!response.ok())throw Error('canonical route artifact absent: '+artifact);
        return route.fulfill({response});
      }
      return route.continue();
    });
    const ready=Promise.all([
      ctaPage.waitForResponse(r=>r.url().endsWith('/sourcea/data/sourcea-positioning-v1.json')&&r.ok()),
      ctaPage.waitForResponse(r=>r.url().endsWith('/sourcea/data/sourcea-landing-cta-v1.json')&&r.ok())
    ]);
    await ctaPage.goto(base+'/',{waitUntil:'domcontentloaded'});await ready;
    await ctaPage.waitForFunction(()=>[...document.querySelectorAll('[data-sa-forge-cta]')].length===2&&[...document.querySelectorAll('[data-sa-forge-cta]')].every(a=>a.getAttribute('href')==='/sourcea/forge/terminal'&&a.textContent.trim()==='Try Forge Terminal'));
    if(await ctaPage.locator('[data-sa-primary-cta]').getAttribute('href')!=='/sourcea/platform')throw Error('platform-first primary CTA drift');
    if(await ctaPage.locator('[data-sa-secondary-cta]').getAttribute('href')!=='/sourcea/forge/terminal')throw Error('developer secondary CTA drift');
    if(await ctaPage.locator('[data-sa-proof-cta]').getAttribute('href')!=='/sourcea/proof/live')throw Error('independent proof route drift');
    await ctaPage.locator('.ar-header-cta[data-sa-forge-cta]').click();
    await ctaPage.waitForURL(base+'/sourcea/forge/terminal');
    if(!(await ctaPage.title()).includes('Forge Terminal'))throw Error('header Forge link did not open actual staged terminal');
    await ctaPage.goto(base+'/',{waitUntil:'domcontentloaded'});
    await ctaPage.getByRole('link',{name:'Developer quickstart',exact:true}).click();
    await ctaPage.waitForURL(base+'/docs');
    if(!(await ctaPage.title()).includes('Docs & Quickstart'))throw Error('developer quickstart did not open actual staged docs');
    // Existing docs sign-in stays direct, and all former proof/Forge role
    // conflicts retain the developer destination after real hydration.
    if(await ctaPage.locator('.ar-header-signin').getAttribute('href')!=='/auth/sign-in')throw Error('developer docs sign-in is not direct');
    for(const [route,count,hydrated] of [['/sourcea/docs.html',2,false],['/sourcea/compare.html',2,true],['/sourcea/eval.html',2,true],['/sourcea/proof.html',2,true],['/sourcea/case-studies/agentgo.html',1,true],['/sourcea/case-studies/pureflow.html',1,true]]){
      const ready=hydrated?ctaPage.waitForResponse(r=>r.url().endsWith('/sourcea/data/sourcea-landing-cta-v1.json')&&r.ok()):Promise.resolve();
      const response=await ctaPage.goto(base+route,{waitUntil:'domcontentloaded'});if(response.status()!==200)throw Error('CTA source page missing: '+route);await ready;
      await ctaPage.waitForFunction(({count})=>{const links=[...document.querySelectorAll('[data-sa-forge-cta]')];return links.length===count&&links.every(a=>a.getAttribute('href')==='/sourcea/forge/terminal'&&a.textContent.includes('Try Forge Terminal'));},{count});
      if(await ctaPage.locator('[data-sa-proof-cta][href="/sourcea/forge/terminal"]').count())throw Error('developer link still tagged proof: '+route);
    }
    await ctaPage.close();
    const journey = await browser.newPage();
    await offlineNetwork(journey);
    const recorded = [];
    await journey.route('**/api/site/event/v1', async route => {
      recorded.push(...route.request().postDataJSON().events);
      await route.fulfill({json:{ok:true}});
    });
    await journey.addInitScript(() => localStorage.setItem('sourcea-cookie-consent-v1', JSON.stringify({
      schema:'sourcea-cookie-consent-v1', policy_version:999, categories:{analytics:true, functional:false}
    })));
    const outreachUrl = base + '/?utm_source=specialist_crm&utm_medium=outreach&utm_campaign=operators';
    const visitRecorded = journey.waitForRequest(request =>
      request.url().endsWith('/api/site/event/v1') &&
      request.postDataJSON().events.some(row => row.event==='studio_outreach_operators_visit'));
    await journey.goto(outreachUrl);
    await visitRecorded;
    const segment = journey.locator('[data-sa-track="segment_startup"]');
    await segment.waitFor();
    await segment.evaluate(link => link.addEventListener('click', event => event.preventDefault(), {once:true}));
    const clickRecorded = journey.waitForResponse(response =>
      response.url().endsWith('/api/site/event/v1') &&
      response.request().postDataJSON().events.some(row => row.event==='click'));
    await segment.click();
    await journey.evaluate(() => window.SourceAPulse.flushEvents());
    await clickRecorded;
    if(!recorded.some(row => row.event==='studio_outreach_operators_visit') ||
       !recorded.some(row => row.event==='click') ||
       recorded.some(row => new URL(row.url).search)) throw Error('Homepage outreach journey did not produce privacy-safe visit and click events');
    await journey.close();
    console.log('SOURCEA_APP_STUDIO_BROWSER_QA_PASS '+JSON.stringify({summary:{checked:results.length,failed:0},results,screenshotDirectory:shots}));
  }finally{await browser.close()}
})().catch(e=>{console.error('SOURCEA_APP_STUDIO_BROWSER_QA_FAIL',e.stack||e);process.exitCode=1});
