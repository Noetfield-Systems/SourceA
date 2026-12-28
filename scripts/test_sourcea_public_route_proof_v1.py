"""Offline regression for actual aliases and archived portable proof."""
import json
import tempfile
import unittest
from pathlib import Path
from sourcea_clean_urls_v1 import write_redirects
from sourcea_proof_status_v1 import counts, check_status, observed_verdict
import inject_landing_aeg_proof_v1 as aeg

ROOT = Path(__file__).resolve().parents[1]
GREEN = ROOT / "sites/SourceA-landing/green-unified"

class PublicProofTests(unittest.TestCase):
    def test_canonical_aliases_have_real_html_targets(self):
        with tempfile.TemporaryDirectory() as temp:
            rows = write_redirects(Path(temp))
            routes = {r.split()[0]: r.split()[1:] for r in rows}
            for alias, filename in {"kernel": "kernel/index.html", "pricing": "pricing.html", "apps": "app-studio.html", "operating-brain-install": "operating-brain-install.html", "forge/terminal": "forge/terminal.html"}.items():
                dest, code = routes["/"+alias+"/"]
                self.assertEqual(code, "302")
                self.assertTrue((GREEN / filename).is_file())
                self.assertEqual(dest, "/sourcea/"+filename.removesuffix("index.html").removesuffix(".html"))
                self.assertNotEqual(dest, "/sourcea/")

    def test_archived_transcript(self):
        row = json.loads((GREEN / "data/aeg-live.json").read_text())
        self.assertEqual(counts(row["checks"], row["terminal_transcript"]), {"PASS":1,"SKIP":3,"FAIL":0,"UNKNOWN":0})
        self.assertEqual(observed_verdict(row), "PASS")
        boot = json.loads((GREEN / "data/boot-proof.json").read_text())
        self.assertEqual(counts(boot["checks"]), {"PASS":1,"SKIP":3,"FAIL":0,"UNKNOWN":0})
        self.assertEqual(aeg._align_aeg_proof(dict(row))["terminal_transcript"], row["terminal_transcript"])
        self.assertEqual(check_status({"ok":True,"status":"SKIP"}), "SKIP")
        self.assertEqual(check_status({"name":"x","status":"PASS"}, "[SKIP] x: no evidence"), "UNKNOWN")
        self.assertEqual(check_status({"ok":False,"skipped":True}), "FAIL")
        self.assertEqual(check_status({}), "UNKNOWN")
        self.assertEqual(observed_verdict({"verdict":"PASS","terminal_transcript":"CRITIC_BOOT BLOCK"}), "BLOCK")
        self.assertEqual(observed_verdict({"verdict":"PASS","blockers":["unavailable"]}), "BLOCK")
        self.assertEqual(aeg._align_aeg_proof({})["verdict"], "UNKNOWN")

    def test_ssr(self):
        html = (GREEN / "proof/live.html").read_text().split('<script type="application/json" id="sa-aeg-bootstrap">')[0]
        self.assertIn("1 PASS", html)
        self.assertIn("3 SKIP", html)
        self.assertNotIn("Valid YES 4/4", html)
        self.assertNotIn("Refreshes on every deploy", html)
        self.assertIn('rel="canonical" href="https://sourcea.app/sourcea/proof/live"', html)
        self.assertEqual(html.count('class="sa-t-warn">[SKIP]</span>'), 3)

if __name__ == "__main__":
    unittest.main()
