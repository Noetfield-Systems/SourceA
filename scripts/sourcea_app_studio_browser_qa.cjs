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
const sizes=[{name:'phone320',width:320,height:750},{name:'phone390',width:390,height:844},{name:'tablet768',width:768,height:1024},{name:'desktop1440',width:1440,height:900}];
(async()=>{
  fs.mkdirSync(shots,{recursive:true});
  const browser=await chromium.launch({headless:true});
  const results=[];
  const mirraInvite = 'https://sourcea.app/?utm_source=app_studio&utm_medium=share&utm_campaign=mirra#mirra';
  try{
    for(const size of sizes){
      const page=await browser.newPage({viewport:{width:size.width,height:size.height},deviceScaleFactor:1,reducedMotion:'reduce'});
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
      if(errors.length)throw Error(size.name+': browser errors: '+JSON.stringify(errors));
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
      await page.getByRole('heading', {name:/The next generation of apps, built for what’s next/i}).waitFor();
      await page.waitForFunction(() => window.SourceACookieConsent?.ready === true, null, {timeout:10000});
      if(await page.locator('#sa-cookie-banner').count()!==1) {
        throw Error(size.name+': clean visitor did not receive the consent banner on the public homepage');
      }
      if(size.width===320) {
        await page.locator('#sa-cookie-reject').click();
        await page.waitForFunction(() =>
          window.SourceACookieConsent?.has('analytics') === false &&
          window.SourceACookieConsent?.has('functional') === false
        );
      } else {
        await page.locator('#sa-cookie-accept-all').click();
        try {
          await page.waitForFunction(() =>
            window.SourceACookieConsent?.has('analytics') === true &&
            window.SourceACookieConsent?.has('functional') === true,
            null,
            {timeout:5000}
          );
        } catch(error) {
          const state=await page.evaluate(()=>({
            api:typeof window.SourceACookieConsent,
            ready:window.SourceACookieConsent?.ready,
            consent:window.SourceACookieConsent?.getConsent?.()||null,
            analytics:window.SourceACookieConsent?.has('analytics'),
            functional:window.SourceACookieConsent?.has('functional'),
            acceptButton:document.querySelector('#sa-cookie-accept-all')?.outerHTML||null,
            banner:document.querySelector('#sa-cookie-banner')?.outerHTML?.slice(0,1400)||null,
            stored:localStorage.getItem('sourcea-cookie-consent-v1'),
            classes:document.body.className
          }));
          throw Error(size.name+': Accept All did not update consent state; state='+JSON.stringify(state)+'; cause='+error.message);
        }
      }
      const consentState=await page.evaluate(()=>({
        banner:!!document.querySelector('#sa-cookie-banner'),
        necessary:window.SourceACookieConsent?.has('necessary')||false,
        analytics:window.SourceACookieConsent?.has('analytics')||false,
        functional:window.SourceACookieConsent?.has('functional')||false,
        stored:JSON.parse(localStorage.getItem('sourcea-cookie-consent-v1')||'null')
      }));
      if(consentState.banner || !consentState.necessary || !consentState.stored) {
        throw Error(size.name+': homepage cookie consent did not persist correctly '+JSON.stringify(consentState));
      }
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
      if(await page.locator('.sa-root-lane').count()!==4) throw Error(size.name+': founder, builder, operator and evaluator routes are incomplete');
      if(await page.locator('.sa-segment-card').count()!==5) throw Error(size.name+': five audience entry paths are required');
      if(await page.locator('.sa-buyer1-trust [data-trust-receipts-lifetime]').count()===0) throw Error(size.name+': live trust / receipt strip is missing');
      if(await page.locator('#sa-phase0-proof-bar [data-phase0-verdict]').count()===0) throw Error(size.name+': sample verification receipt is missing');
      if(await page.locator('a[href="/sourcea/kernel/"]').count()===0) throw Error(size.name+': Kernel entrypoint is missing');
      if(await page.locator('a[href="/sourcea/forge/terminal"]').count()===0) throw Error(size.name+': Forge Terminal path changed');
      if(await page.locator('a[href="/apps"]').count()===0) throw Error(size.name+': App Studio entrypoint is missing');
      if(await page.locator('.sa-app-studio-teaser').count()!==1) throw Error(size.name+': homepage App Studio teaser is missing');
      if(await page.locator('a[href="https://sourcea-forge-previews.pages.dev/"]').count()===0) throw Error(size.name+': Forge campaign estimator is missing');
      await page.screenshot({path:path.join(shots,'home-'+size.name+'.png'),fullPage:true,animations:'disabled'});
      await page.close();
    }
    const journey = await browser.newPage();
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
