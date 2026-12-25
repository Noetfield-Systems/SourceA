from __future__ import annotations

import json
import sys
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
    decision = machine.normalize_decision({
        "decision_status": "CONDITIONAL", "decision_summary": "Review needed.",
        "targeted_reviews": [{"advisor_id": "grok", "question": "Challenge the risk."}],
        "execution_package": {},
    })
    store.add_decision(task_id, decision, "{}")
    assert machine._next_round(store, task_id) == 2
    store.add_response(task_id, "grok", "Grok", "Follow-up answer", 2)
    assert machine._next_round(store, task_id) == 2
    store.add_response(task_id, "deepseek", "DeepSeek", "Second follow-up", 2)
    assert machine._next_round(store, task_id) == 2
    store.add_decision(task_id, decision, "{}")
    assert machine._next_round(store, task_id) == 3
