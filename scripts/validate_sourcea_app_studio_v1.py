#!/usr/bin/env python3
"""SourceA v4 app studio source-quality gate. Stdlib only; no external services."""
from __future__ import annotations
import json
import re
from html.parser import HTMLParser
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
GREEN=ROOT/"SourceA-landing"/"green-unified"
class AuditHTML(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags=[]
        self.ids=set()
        self.links=[]
        self.errors=[]
        self.meta={}
    def handle_starttag(self, tag, attrs):
        a=dict(attrs)
        self.tags.append(tag)
        if "id" in a:
            if a["id"] in self.ids:self.errors.append(f"duplicate ID: {a['id']}")
            self.ids.add(a["id"])
        if tag=="a":
            if not a.get("href"):self.errors.append("anchor with no href")
            self.links.append(a.get("href",""))
        if tag in {"meta","link"}:
            key=a.get("name") or a.get("property") or a.get("rel")
            if key:self.meta[key]=a.get("content") or a.get("href","")
def main():
    home=(GREEN/"founder-home.html").read_text()
    studio=(GREEN/"app-studio.html").read_text()
    css=(GREEN/"app-studio.css").read_text()
    teaser=(GREEN/"app-studio-teaser.css").read_text()
    console=(GREEN/"sourcea-live-console.js").read_text()
    shell_css=(GREEN/"sourcea.css").read_text()
    consent_js=(GREEN/"sourcea-preferences-v1.js").read_text()
    consent_css=(GREEN/"sourcea-preferences-panel-v1.css").read_text()
    consent_config=json.loads((GREEN/"data/site-preferences-v1.json").read_text())
    share=(GREEN/"app-studio-share.js").read_text()
    pos=json.loads((GREEN/"data/sourcea-positioning-v1.json").read_text())
    routes=(ROOT/"scripts/sourcea_clean_urls_v1.py").read_text()
    audit=AuditHTML();audit.feed(studio)
    errors=list(audit.errors)
    def need(ok,label):
        if not ok:errors.append(label)
    need(pos.get("schema")=="sourcea-positioning-v1","positioning schema")
    need(pos.get("version")=="4.0.0","latest PR #116 positioning version")
    need(pos.get("primary_cta")=="/apps","App Studio primary CTA source of truth")
    need(pos.get("secondary_cta")=="/sourcea/forge/terminal","Forge Terminal secondary CTA source of truth")
    need(pos.get("app_studio_path")=="/apps","studio path")
    need('("/apps", "/sourcea/app-studio")' in routes and '("/studio", "/sourcea/app-studio")' in routes,"both alias routes")
    need("sourcea-positioning-wire-v1.js" in home,"positioning wire preserved")
    need("sourcea-preferences-v1.js" in home and "sourcea-preferences-panel-v1.css" in home,"neutral preference assets are loaded by the homepage")
    need('const CONFIG_URL = "/sourcea/data/site-preferences-v1.json";' in consent_js,"consent manager uses the neutral preferences config URL")
    need("global.SourceACookieConsent" in consent_js,"consent manager preserves the existing public API")
    need('const STORAGE_KEY = "sourcea-cookie-consent-v1";' in consent_js,"existing consent storage key remains backward compatible")
    need(consent_config.get("schema")=="sourcea-site-preferences-v1" and consent_config.get("policy_version",0)>=1,"neutral consent configuration is valid and versioned")
    need("sourcea-cookie-consent-v1.js" not in home and "sourcea-cookie-consent-v1.css" not in home,"homepage no longer references ad-block-prone legacy asset names")
    need(".sa-cookie-banner" in consent_css and ".sa-cookie-prefs" in consent_css,"cookie banner and preferences UI styles are retained")
    need("app-studio-teaser.css" in home and "next-generation-apps" in home,"latest PR #116 App Studio teaser is on homepage")
    need("The next generation of apps," in home and "built for what’s next." in home,"latest PR #116 homepage positioning is restored")
    need("sa-app-studio-teaser" in home,"full App Studio teaser section is present")
    need("sourcea/proof/live" in home and "sourcea/forge/terminal" in home,"existing execution/proof links retained")
    need('id="sa-biz-command"' in home and "sa-fleet" in home,"approved live fleet command console restored")
    need(home.count("data-biz-tab=")==4,"four live command-console tabs retained")
    need(home.count('class="sa-root-lane"')==4 and home.count('class="sa-segment-card"')==5,"all original audience lanes and entry routes retained")
    need("data-trust-receipts-lifetime" in home and "data-phase0-verdict" in home,"live trust strip and sample verification receipt retained")
    need('href="/sourcea/kernel/"' in home and 'href="/apps"' in home,"Kernel and App Studio remain directly reachable")
    need("https://sourcea-forge-previews.pages.dev/" in home,"Forge campaign estimator retained")
    need("Noetfield Systems Inc." in home,"existing SourceA legal ownership footer preserved")
    need("MIRRA" in home and "Atelier" in home and "independent identity and ownership" in home,"independent ventures remain visible with ownership boundary")
    need(pos.get("venture_ownership_boundary"),"App Studio venture-ownership boundary remains in positioning SSOT")
    need("FRESH_WINDOW_MS = 24 * 60 * 60 * 1000" in console,"live-console 24-hour freshness threshold")
    need("readJson(AEG_URL)" in console and "readJson(BOOT_URL)" in console,"independent AEG and boot feeds are refreshed on every console load")
    need("newestRecord(live.aeg, aegFeed)" in console and "newestRecord(live.boot, bootFeed)" in console,"newer independent feeds replace stale embedded copies")
    need("saved verification snapshot" in console and "snapshotLabel" in console,"stale AEG, pipeline, boot and factory data are explicitly dated")
    need("Saved proof snapshot" in console and "Last verified" in console,"root hero does not advertise stale records as live")
    need(".sa-live-pill.is-stale" in shell_css and ".sa-console-sync.is-stale" in shell_css,"stale-feed visual state is styled distinctly")
    need("mirra-psychology.vercel.app" in studio and "atelier-connection.vercel.app" in studio,"two real public previews")
    need("independently branded founder projects" in studio and "does not imply SourceA owns" in studio,"independent venture ownership disclaimer remains on App Studio")
    need("forge/terminal" in studio,"existing real execution tool")
    need("https://sourcea.app/sourcea/app-studio" in studio,"canonical studio URL")
    need("hello@sourcea.app" in studio,"existing legitimate sender")
    need("data-studio-share=\"mirra\"" in studio and "data-studio-share=\"atelier\"" in studio and "data-studio-share=\"sourcea\"" in studio,"three real share invitations")
    need('id="studio-share-status"' in studio and 'role="status"' in studio,"accessible sharing feedback")
    need("navigator.share" in share and "navigator.clipboard.writeText" in share,"native share and clipboard fallback")
    need(".share-grid" in css and ".share-actions" in css,"responsive share UI")
    need("menu-open" in studio and 'aria-expanded' in studio,"accessible mobile navigation")
    need('prefers-reduced-motion' in css and 'focus-visible' in css,"motion and keyboard accessibility")
    need("max-width:540px" in css and "max-width:780px" in css,"mobile responsive rules")
    need("max-width:610px" in teaser,"homepage teaser asset mobile responsive rule")
    need(len(set(audit.links))>=8,"studio has useful distinct destinations")
    need(not re.search(r'fake users|100k users|verified investor interest|guaranteed viral',studio,re.I),"no fabricated traction")
    need("id=\"work\"" in studio and "id=\"method\"" in studio and "id=\"partners\"" in studio,"navigation anchors")
    need(not any(x.startswith("http://") for x in audit.links),"external links use HTTPS")
    result={"schema":"sourcea.app-studio-source-quality-v1","ok":not errors,"studio_links":len(audit.links),"studio_tags":len(audit.tags),"approved_homepage":"PR116-full-command-center-v4","errors":errors}
    print(json.dumps(result,indent=2))
    return 0 if not errors else 1
if __name__=="__main__":raise SystemExit(main())
