from __future__ import annotations

import json
import sys

import pytest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_console_machine_v1 as machine


def test_store_persists_task_and_response(tmp_path):
    store = machine.Store(tmp_path / "ai-console-test.sqlite3")
    task_id = store.create_task("Decision", "Compare options using evidence.")
    store.add_response(task_id, "claude", "Claude", "Option A is better.", 1)
    row = store.task_bundle(task_id)
    assert row["task"]["title"] == "Decision"
    assert row["responses"][0]["body"] == "Option A is better."
    assert row["decision"] is None


def test_parse_decision_downgrades_material_disagreement():
    raw = {
        "decision_status": "READY_FOR_EXECUTION",
        "decision_summary": "A recommendation with a material disagreement.",
        "agreements": ["Both agree on the objective."],
        "disagreements": [{"topic": "Security model", "positions": ["claude: fail closed", "grok: allow fallback"], "impact": "high"}],
        "evidence_gaps": [], "risks": [], "targeted_reviews": [],
        "execution_package": {"objective": "Implement decision", "acceptance_criteria": ["Tests pass"]},
    }
    decision = machine.parse_decision_response(json.dumps(raw))
    assert decision["decision_status"] == "HUMAN_DECISION"
    assert decision["validation_warnings"]


def test_parse_decision_requires_evidence_for_ready_status():
    raw = {
        "decision_status": "READY_FOR_EXECUTION", "decision_summary": "No evidence available.",
        "agreements": [], "disagreements": [],
        "evidence_gaps": ["The actual production behavior is unknown."], "risks": [], "targeted_reviews": [],
        "execution_package": {"objective": "Ship", "acceptance_criteria": ["Pass"]},
    }
    decision = machine.parse_decision_response(json.dumps(raw))
    assert decision["decision_status"] == "NEEDS_EVIDENCE"


def test_synthesis_prompt_preserves_sources():
    task = {"title": "Compare", "prompt": "Compare two approaches."}
    responses = [{"advisor_name": "Claude", "advisor_id": "claude", "round_no": 1,
                  "response_kind": "advisor", "body": "Approach A is safer."}]
    prompt = machine.build_synthesis_prompt(task, responses)
    assert "Claude" in prompt
    assert "Approach A is safer." in prompt
    assert "Do not manufacture consensus" in prompt


def test_advisor_urls_must_be_https():
    invalid = [{"id": "test", "name": "Test", "url": "http://example.com", "role": "Review", "enabled": True}]
    try:
        machine.save_advisors(invalid)
    except ValueError as exc:
        assert "HTTPS" in str(exc)
    else:
        raise AssertionError("HTTP advisor URL should be rejected")


def test_follow_up_responses_share_a_round_until_next_synthesis(tmp_path):
    store = machine.Store(tmp_path / "ai-console-rounds.sqlite3")
    task_id = store.create_task("Round tracking", "Review a decision.")
    store.add_response(task_id, "claude", "Claude", "Initial answer", 1)
    decision = {
        "decision_status": "CONDITIONAL", "decision_summary": "Review needed.",
        "targeted_reviews": [{"advisor_id": "grok", "question": "Challenge the risk."}],
        "execution_package": {},
    }
    store.add_decision(task_id, decision, "{}")
    assert machine._next_round(store, task_id) == 2
    store.add_response(task_id, "grok", "Grok", "Follow-up answer", 2)
    assert machine._next_round(store, task_id) == 2
    store.add_response(task_id, "deepseek", "DeepSeek", "Second follow-up", 2)
    assert machine._next_round(store, task_id) == 2
    store.add_decision(task_id, decision, "{}")
    assert machine._next_round(store, task_id) == 3


def test_audit_chain_records_task_and_response(tmp_path):
    store = machine.Store(tmp_path / "audit.sqlite3")
    task_id = store.create_task("Audited task", "Keep a verifiable history.")
    store.add_response(task_id, "claude", "Claude", "Independent review.")
    audit = store.audit_status()
    assert audit["verified"] is True
    assert audit["event_count"] == 2
    assert len(audit["head_sha256"]) == 64


def test_audit_events_are_append_only(tmp_path):
    import sqlite3

    store = machine.Store(tmp_path / "append-only.sqlite3")
    task_id = store.create_task("Immutable", "Preserve the event chain.")
    with pytest.raises(sqlite3.IntegrityError):
        with store._connect() as conn:
            conn.execute("UPDATE audit_events SET event_type='tampered' WHERE task_id=?", (task_id,))


def test_export_manifest_detects_tampering(tmp_path):
    contents = {
        "execution_package.md": "# package\\n",
        "agent_handoff_prompt.md": "REVIEW ONLY\\n",
        "decision.json": "{}\\n",
        "advisor_responses.json": "[]\\n",
    }
    manifest = machine.build_export_manifest("task-1", "decision-1", "review_only", contents)
    for name, value in contents.items():
        machine._write_private(tmp_path / name, value)
    machine._write_private(tmp_path / "manifest.json", json.dumps(manifest))
    assert machine.verify_export_bundle(tmp_path)["verified"] is True
    (tmp_path / "decision.json").write_text('{"changed":true}')
    result = machine.verify_export_bundle(tmp_path)
    assert result["verified"] is False
    assert any("decision.json" in error for error in result["errors"])


def test_review_only_handoff_never_authorizes_implementation():
    prompt = machine.build_agent_handoff_prompt("Unresolved decision", "# review only", implementation_candidate=False)
    assert "REVIEW ONLY — DO NOT IMPLEMENT." in prompt
    assert "Do not edit files" in prompt
    candidate = machine.build_agent_handoff_prompt("Ready decision", "# candidate", implementation_candidate=True)
    assert "not authorization to execute" in candidate


def test_task_prompt_is_locked_after_first_response(tmp_path):
    store = machine.Store(tmp_path / "locked.sqlite3")
    task_id = store.create_task("Locked", "Original objective.")
    store.add_response(task_id, "claude", "Claude", "Response.")
    with pytest.raises(ValueError, match="locked"):
        store.update_task(task_id, "Locked", "Changed objective.")


def test_private_writer_uses_owner_only_permissions_on_posix(tmp_path):
    target = tmp_path / "private.json"
    machine._write_private(target, '{"private":true}')
    if machine.os.name == "posix":
        assert (target.stat().st_mode & 0o777) == 0o600
