"""Registry probe must prove transport and dispatch table separately."""
import json
import unittest
from pathlib import Path
from unittest.mock import patch
import sandbox_health_sweep_v1 as sweep

class MultiFileTriggerTest(unittest.TestCase):
    def test_ops_hook_requires_both_real_files(self):
        registry=json.loads((sweep.ROOT/"data/trigger-registry-v1.json").read_text())
        entry=next(r for r in registry["triggers"] if r["trigger_id"]=="SA-T-loop-ops-piggyback")
        actual=sweep._probe_registry_entry(entry)
        self.assertTrue(actual["ok"],actual)
        primary=sweep.ROOT/entry["live_probe"]["path"]
        table=sweep.ROOT/entry["live_probe"]["also_path"]
        original=Path.read_text
        for removed,needle in ((primary,"postFbe"),(table,"/api/fbe/gmail-sweep/v1")):
            def missing(path,*args,**kwargs):
                text=original(path,*args,**kwargs)
                return text.replace(needle,"") if path==removed else text
            with patch.object(Path,"read_text",missing):
                self.assertFalse(sweep._probe_registry_entry(entry)["ok"])
        altered={**entry,"live_probe":{**entry["live_probe"],"also_path":"not-present.json"}}
        self.assertFalse(sweep._probe_registry_entry(altered)["ok"])
if __name__=="__main__":unittest.main()
