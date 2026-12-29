"""D5 defect fix receipts: external embeddings are opt-in only.

Default path must touch neither secret files nor network — even when
keys exist in the environment and ~/.sina/secrets.env is present.
Each case loads embedding_provider.py fresh in a subprocess with a
fake HOME, a recording Path.read_text guard and a urlopen that raises.
"""
import json
import os
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

PROVIDER = (Path(__file__).resolve().parents[2]
            / "vector_retrieval" / "embedding_provider.py")

CHILD = textwrap.dedent("""
    import importlib.util, json, pathlib, sys, urllib.request
    reads, nets = [], []
    orig_read = pathlib.Path.read_text
    def guarded_read(self, *a, **k):
        reads.append(str(self))
        return orig_read(self, *a, **k)
    pathlib.Path.read_text = guarded_read
    def guarded_urlopen(*a, **k):
        nets.append(str(a[0].full_url if a else k))
        raise AssertionError("network touched")
    urllib.request.urlopen = guarded_urlopen
    spec = importlib.util.spec_from_file_location("ep", sys.argv[1])
    ep = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(ep)
    vec = ep.embed_text("dependency graph impact")
    print(json.dumps({"payload": ep.provider_payload(),
                      "dims": len(vec), "reads": reads, "nets": nets}))
""")


def run_child(env_extra):
    with tempfile.TemporaryDirectory() as home:
        sina = Path(home) / ".sina"
        sina.mkdir()
        (sina / "secrets.env").write_text(
            "VOYAGE_API_KEY=test-voyage-key\n"
            "OPENAI_API_KEY=test-openai-key\n"
            "EMBEDDING_PROVIDER=voyage\n", encoding="utf-8")
        env = {k: v for k, v in os.environ.items()
               if k not in ("EMBEDDING_PROVIDER", "VOYAGE_API_KEY",
                            "OPENAI_API_KEY",
                            "SOURCEA_EMBEDDING_VAULT_OPT_IN")}
        env.update({"HOME": home, **env_extra})
        r = subprocess.run([sys.executable, "-c", CHILD, str(PROVIDER)],
                           capture_output=True, text=True, env=env)
        if r.returncode != 0:
            raise AssertionError(r.stderr)
        return json.loads(r.stdout.strip().splitlines()[-1])


class TestD5OptInOnly(unittest.TestCase):
    def test_default_touches_neither_secrets_nor_network(self):
        # secrets.env present in fake HOME, no env keys, no opt-in.
        out = run_child({})
        self.assertEqual(out["payload"]["mode"], "hash_local")
        self.assertFalse(out["payload"]["semantic"])
        self.assertFalse(out["payload"]["external_opt_in"])
        self.assertEqual(out["reads"], [])
        self.assertEqual(out["nets"], [])
        self.assertEqual(out["dims"], 64)

    def test_keys_in_env_alone_do_not_opt_in(self):
        # Main defect: key presence auto-selected voyage/openai.
        out = run_child({"VOYAGE_API_KEY": "test-voyage-key",
                         "OPENAI_API_KEY": "test-openai-key"})
        self.assertEqual(out["payload"]["mode"], "hash_local")
        self.assertEqual(out["reads"], [])
        self.assertEqual(out["nets"], [])

    def test_vault_optin_without_provider_still_default(self):
        out = run_child({"SOURCEA_EMBEDDING_VAULT_OPT_IN": "1"})
        self.assertEqual(out["payload"]["mode"], "hash_local")
        self.assertEqual(out["reads"], [])
        self.assertEqual(out["nets"], [])

    def test_explicit_provider_without_key_stays_local(self):
        out = run_child({"EMBEDDING_PROVIDER": "voyage"})
        self.assertEqual(out["payload"]["mode"], "hash_local")
        self.assertTrue(out["payload"]["external_opt_in"])
        self.assertEqual(out["reads"], [])  # no vault opt-in
        self.assertEqual(out["nets"], [])

    def test_explicit_optin_reads_vault_only_then(self):
        # Both opt-ins: vault is read, provider resolves to voyage.
        # embed falls back to hash because urlopen is blocked, which
        # also proves the network attempt happens only in this mode.
        out = run_child({"EMBEDDING_PROVIDER": "voyage",
                         "SOURCEA_EMBEDDING_VAULT_OPT_IN": "1"})
        self.assertEqual(out["payload"]["mode"], "voyage")
        self.assertTrue(out["payload"]["semantic"])
        self.assertTrue(any(r.endswith("secrets.env")
                            for r in out["reads"]), out["reads"])
        self.assertTrue(out["nets"], "opt-in path should attempt API")


if __name__ == "__main__":
    unittest.main()
