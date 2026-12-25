#!/usr/bin/env python3
"""SourceA AI Console machine — local, auditable multi-advisor workflow.

Uses normal advisor websites in a visible browser. It does not call provider APIs,
scrape pages, inspect browser DOM, or collect account credentials. Persistent task
data stays under ~/.sina/ai-console/.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import platform
import re
import sqlite3
import threading
import time
import uuid
import webbrowser
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

APP_DIR = Path.home() / ".sina" / "ai-console"
CONFIG_PATH = APP_DIR / "advisors.json"
DATABASE_PATH = APP_DIR / "console.sqlite3"
EXPORT_DIR = APP_DIR / "exports"
APPROVAL_DIR = APP_DIR / "approvals"
MACHINE_ID = "ai_console"
MACHINE_VERSION = "1.1.0"
MAX_ADVISORS = 20
MAX_TASK_CHARS = 120_000
MAX_RESPONSE_CHARS = 500_000
ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")

DEFAULT_ADVISORS: list[dict[str, Any]] = [
    {"id": "chatgpt", "name": "ChatGPT", "url": "https://chatgpt.com/", "role": "Strategic architect", "enabled": True, "tab_index": 1},
    {"id": "claude", "name": "Claude", "url": "https://claude.ai/new", "role": "Critical reviewer", "enabled": True, "tab_index": 2},
    {"id": "grok", "name": "Grok", "url": "https://grok.com/", "role": "Independent challenger", "enabled": True, "tab_index": 3},
    {"id": "perplexity", "name": "Perplexity", "url": "https://www.perplexity.ai/", "role": "Research analyst", "enabled": True, "tab_index": 4},
    {"id": "deepseek", "name": "DeepSeek", "url": "https://chat.deepseek.com/", "role": "Technical analyst", "enabled": True, "tab_index": 5},
    {"id": "glm", "name": "GLM", "url": "https://chat.z.ai/", "role": "Alternative reasoning analyst", "enabled": False, "tab_index": 6},
    {"id": "kimi", "name": "Kimi", "url": "https://www.kimi.com/", "role": "Long-context analyst", "enabled": False, "tab_index": 7},
    {"id": "qwen", "name": "Qwen", "url": "https://chat.qwen.ai/", "role": "Independent evaluator", "enabled": False, "tab_index": 8},
]
DECISION_STATUSES = {"ALIGNED", "CONDITIONAL", "DISPUTED", "NEEDS_EVIDENCE", "HUMAN_DECISION", "READY_FOR_EXECUTION"}
_runtime_lock = threading.RLock()
_job_lock = threading.Lock()
_cancel = threading.Event()
_runtime: dict[str, Any] = {
    "busy": False, "job_id": None, "label": "", "stage": "idle",
    "started_at": None, "finished_at": None, "last_error": None, "logs": [],
}


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def _canonical_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _write_private(path: Path, content: str) -> None:
    """Atomically write workspace data with owner-only permissions on POSIX."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as handle:
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        if os.name == "posix":
            os.chmod(temporary, 0o600)
        os.replace(temporary, path)
        if os.name == "posix":
            os.chmod(path, 0o600)
    except Exception:
        try:
            temporary.unlink(missing_ok=True)
        except OSError:
            pass
        raise


def _ensure_dirs() -> None:
    for path in (APP_DIR, EXPORT_DIR, APPROVAL_DIR):
        path.mkdir(parents=True, exist_ok=True)
        if os.name == "posix":
            try:
                os.chmod(path, 0o700)
            except OSError:
                pass


def _audit_hash(row: dict[str, Any]) -> str:
    fields = ("seq", "event_id", "task_id", "event_type", "payload_json", "previous_hash", "created_at")
    material = {key: row.get(key) for key in fields}
    return hashlib.sha256(_canonical_json(material).encode("utf-8")).hexdigest()


def build_export_manifest(task_id: str, decision_id: str, export_scope: str,
                          contents: dict[str, str], created_at: str | None = None) -> dict[str, Any]:
    file_hashes = {
        name: hashlib.sha256(value.encode("utf-8")).hexdigest()
        for name, value in sorted(contents.items())
    }
    core = {
        "schema": "sourcea-ai-console-export-manifest-v1",
        "task_id": task_id,
        "decision_id": decision_id,
        "created_at": created_at or utc_now(),
        "export_scope": export_scope,
        "files": file_hashes,
    }
    digest = hashlib.sha256(_canonical_json(core).encode("utf-8")).hexdigest()
    return {**core, "bundle_sha256": digest}


def verify_export_bundle(directory: Path) -> dict[str, Any]:
    errors: list[str] = []
    manifest: dict[str, Any] = {}
    try:
        manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
        if manifest.get("schema") != "sourcea-ai-console-export-manifest-v1":
            errors.append("Unsupported export manifest schema.")
        files = manifest.get("files")
        if not isinstance(files, dict) or not files:
            errors.append("Export manifest has no file digests.")
            files = {}
        allowed = {"execution_package.md", "agent_handoff_prompt.md", "decision.json", "advisor_responses.json"}
        for name, expected in files.items():
            if name not in allowed:
                errors.append(f"Unexpected bundle file: {name}")
                continue
            target = directory / name
            if not target.is_file():
                errors.append(f"Missing bundle file: {name}")
                continue
            actual = hashlib.sha256(target.read_bytes()).hexdigest()
            if actual != expected:
                errors.append(f"Digest mismatch: {name}")
        core = {key: manifest.get(key) for key in ("schema", "task_id", "decision_id", "created_at", "export_scope", "files")}
        expected_bundle = hashlib.sha256(_canonical_json(core).encode("utf-8")).hexdigest()
        if manifest.get("bundle_sha256") != expected_bundle:
            errors.append("Bundle digest mismatch.")
    except (OSError, ValueError, TypeError, json.JSONDecodeError) as exc:
        errors.append(f"Manifest unreadable: {type(exc).__name__}")
    return {
        "verified": not errors,
        "errors": errors,
        "bundle_sha256": manifest.get("bundle_sha256"),
        "file_count": len(manifest.get("files") or {}) if isinstance(manifest.get("files"), dict) else 0,
    }


def _log(message: str) -> None:
    with _runtime_lock:
        _runtime["logs"].append({"at": utc_now(), "message": str(message)[:500]})
        _runtime["logs"] = _runtime["logs"][-80:]


def _normalize_advisor(raw: dict[str, Any]) -> dict[str, Any]:
    row = {
        "id": str(raw.get("id", "advisor")).strip().lower(),
        "name": str(raw.get("name") or raw.get("id") or "Advisor").strip()[:80],
        "url": str(raw.get("url") or "").strip(),
        "role": str(raw.get("role") or "Independent analyst").strip()[:180],
        "enabled": bool(raw.get("enabled", True)),
        "tab_index": max(1, min(9, int(raw.get("tab_index") or 1))),
    }
    for key in ("prompt_x", "prompt_y", "copy_x", "copy_y"):
        value = raw.get(key)
        row[key] = int(value) if value is not None and str(value).strip() else None
        if row[key] is not None and not (-10000 <= row[key] <= 10000):
            raise ValueError(f"{key} is outside the supported coordinate range")
    return row


def _validate_advisors(rows: list[dict[str, Any]]) -> None:
    if not rows or len(rows) > MAX_ADVISORS:
        raise ValueError(f"Configure between 1 and {MAX_ADVISORS} advisors.")
    seen: set[str] = set()
    for row in rows:
        aid = row["id"]
        if not ID_RE.fullmatch(aid) or aid in seen:
            raise ValueError(f"Advisor IDs must be unique lowercase identifiers: {aid}")
        seen.add(aid)
        parsed = urlparse(row["url"])
        if parsed.scheme != "https" or not parsed.hostname:
            raise ValueError(f"{row['name']}: advisor URL must be a valid HTTPS URL.")
        if not row["name"] or not row["role"]:
            raise ValueError("Advisor names and roles are required.")


def save_advisors(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    normalized = [_normalize_advisor(row) for row in rows]
    _validate_advisors(normalized)
    _ensure_dirs()
    _write_private(CONFIG_PATH, json.dumps({"version": 1, "advisors": normalized}, ensure_ascii=False, indent=2) + "\n")
    return normalized


def load_advisors() -> list[dict[str, Any]]:
    _ensure_dirs()
    if not CONFIG_PATH.exists():
        return save_advisors([dict(row) for row in DEFAULT_ADVISORS])
    try:
        data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        rows = [_normalize_advisor(row) for row in data.get("advisors", []) if isinstance(row, dict)]
        _validate_advisors(rows)
        return rows
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        backup = CONFIG_PATH.with_suffix(".invalid.json")
        try:
            if CONFIG_PATH.exists() and not backup.exists():
                CONFIG_PATH.replace(backup)
        except OSError:
            pass
        return save_advisors([dict(row) for row in DEFAULT_ADVISORS])


def _public_advisor(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"], "name": row["name"], "url": row["url"], "role": row["role"],
        "enabled": row["enabled"], "tab_index": row["tab_index"],
        "prompt_calibrated": row.get("prompt_x") is not None and row.get("prompt_y") is not None,
        "copy_calibrated": row.get("copy_x") is not None and row.get("copy_y") is not None,
    }


class Store:
    def __init__(self, path: Path = DATABASE_PATH) -> None:
        self.path = Path(path)
        if self.path.resolve() == DATABASE_PATH.resolve():
            _ensure_dirs()
        else:
            self.path.parent.mkdir(parents=True, exist_ok=True)
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.path, timeout=15)
        if os.name == "posix" and self.path.exists():
            try:
                os.chmod(self.path, 0o600)
            except OSError:
                pass
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA busy_timeout = 15000")
        return conn

    def _initialize(self) -> None:
        with self._connect() as conn:
            conn.executescript("""
                CREATE TABLE IF NOT EXISTS tasks (
                    id TEXT PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'IN_PROGRESS', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS responses (
                    id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
                    advisor_id TEXT NOT NULL, advisor_name TEXT NOT NULL, round_no INTEGER NOT NULL DEFAULT 1,
                    response_kind TEXT NOT NULL DEFAULT 'advisor', body TEXT NOT NULL, created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_ai_console_responses_task ON responses(task_id, round_no, created_at);
                CREATE TABLE IF NOT EXISTS decisions (
                    id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
                    status TEXT NOT NULL, summary TEXT NOT NULL, raw_text TEXT NOT NULL,
                    data_json TEXT NOT NULL, created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_ai_console_decisions_task ON decisions(task_id, created_at);
                CREATE TABLE IF NOT EXISTS approvals (
                    id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
                    decision_id TEXT NOT NULL, content_sha256 TEXT NOT NULL, export_path TEXT NOT NULL, created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS audit_events (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_id TEXT NOT NULL UNIQUE,
                    task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
                    event_type TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    previous_hash TEXT NOT NULL,
                    event_hash TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TRIGGER IF NOT EXISTS ai_console_audit_no_update
                    BEFORE UPDATE ON audit_events
                    BEGIN SELECT RAISE(ABORT, 'AI Console audit events are append-only'); END;
                CREATE TRIGGER IF NOT EXISTS ai_console_audit_no_delete
                    BEFORE DELETE ON audit_events
                    BEGIN SELECT RAISE(ABORT, 'AI Console audit events are append-only'); END;
            """)
            schema_version = conn.execute("PRAGMA user_version").fetchone()[0]
            if schema_version > 1:
                raise RuntimeError(f"AI Console database schema {schema_version} is newer than this app.")
            conn.execute("PRAGMA user_version = 1")

    def create_task(self, title: str, prompt: str) -> str:
        prompt = (prompt or "").strip()
        if not prompt or len(prompt) > MAX_TASK_CHARS:
            raise ValueError("Task prompt is required and must be under 120,000 characters.")
        task_id, now = uuid.uuid4().hex, utc_now()
        title = (title or "").strip()[:180] or "Untitled task"
        with self._connect() as conn:
            conn.execute("INSERT INTO tasks(id,title,prompt,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                         (task_id, title, prompt, "IN_PROGRESS", now, now))
        self.record_event("task.created", task_id, {
            "title": title, "prompt_sha256": hashlib.sha256(prompt.encode("utf-8")).hexdigest()
        })
        return task_id

    def get_task(self, task_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
        return dict(row) if row else None

    def update_task(self, task_id: str, title: str, prompt: str) -> None:
        existing = self.get_task(task_id)
        prompt = (prompt or "").strip()
        if not existing:
            raise ValueError("Task does not exist.")
        if existing["prompt"] != prompt and self.get_responses(task_id):
            raise ValueError("The task prompt is locked after responses are collected. Create a new task.")
        if not prompt or len(prompt) > MAX_TASK_CHARS:
            raise ValueError("Task prompt is required and must be under 120,000 characters.")
        title = (title or "").strip()[:180] or "Untitled task"
        with self._connect() as conn:
            conn.execute("UPDATE tasks SET title=?,prompt=?,updated_at=? WHERE id=?",
                         (title, prompt, utc_now(), task_id))
        self.record_event("task.updated", task_id, {
            "title": title, "prompt_sha256": hashlib.sha256(prompt.encode("utf-8")).hexdigest()
        })

    def get_responses(self, task_id: str) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM responses WHERE task_id=? ORDER BY round_no,created_at", (task_id,)).fetchall()
        return [dict(row) for row in rows]

    def add_response(self, task_id: str, advisor_id: str, advisor_name: str, body: str,
                     round_no: int = 1, response_kind: str = "advisor") -> str:
        body = (body or "").strip()
        if not body or len(body) > MAX_RESPONSE_CHARS:
            raise ValueError("Response must be non-empty and under 500,000 characters.")
        if round_no < 1 or round_no > 100:
            raise ValueError("Response round must be between 1 and 100.")
        response_id, now = uuid.uuid4().hex, utc_now()
        with self._connect() as conn:
            if not conn.execute("SELECT 1 FROM tasks WHERE id=?", (task_id,)).fetchone():
                raise ValueError("Task does not exist.")
            conn.execute("""INSERT INTO responses(id,task_id,advisor_id,advisor_name,round_no,response_kind,body,created_at)
                            VALUES(?,?,?,?,?,?,?,?)""",
                         (response_id, task_id, advisor_id, advisor_name, round_no, response_kind[:40], body, now))
            conn.execute("UPDATE tasks SET updated_at=? WHERE id=?", (now, task_id))
        self.record_event("response.saved", task_id, {
            "response_id": response_id, "advisor_id": advisor_id, "round_no": round_no,
            "response_kind": response_kind[:40], "character_count": len(body),
            "body_sha256": hashlib.sha256(body.encode("utf-8")).hexdigest(),
        })
        return response_id

    def latest_response(self, task_id: str, advisor_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM responses WHERE task_id=? AND advisor_id=? ORDER BY created_at DESC LIMIT 1",
                               (task_id, advisor_id)).fetchone()
        return dict(row) if row else None

    def latest_decision(self, task_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM decisions WHERE task_id=? ORDER BY created_at DESC LIMIT 1", (task_id,)).fetchone()
        if not row:
            return None
        result = dict(row)
        result["data"] = json.loads(result.pop("data_json"))
        return result

    def add_decision(self, task_id: str, decision: dict[str, Any], raw_text: str) -> str:
        decision_id, now = uuid.uuid4().hex, utc_now()
        with self._connect() as conn:
            conn.execute("INSERT INTO decisions(id,task_id,status,summary,raw_text,data_json,created_at) VALUES(?,?,?,?,?,?,?)",
                         (decision_id, task_id, decision["decision_status"], decision["decision_summary"], raw_text,
                          json.dumps(decision, ensure_ascii=False), now))
            conn.execute("UPDATE tasks SET status=?,updated_at=? WHERE id=?", (decision["decision_status"], now, task_id))
        self.record_event("decision.parsed", task_id, {
            "decision_id": decision_id, "decision_status": decision["decision_status"],
            "decision_sha256": hashlib.sha256(_canonical_json(decision).encode("utf-8")).hexdigest(),
        })
        return decision_id

    def latest_approval(self, task_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM approvals WHERE task_id=? ORDER BY created_at DESC LIMIT 1", (task_id,)).fetchone()
        return dict(row) if row else None

    def add_approval(self, task_id: str, decision_id: str, content_hash: str, export_path: str) -> str:
        approval_id, now = uuid.uuid4().hex, utc_now()
        with self._connect() as conn:
            conn.execute("INSERT INTO approvals(id,task_id,decision_id,content_sha256,export_path,created_at) VALUES(?,?,?,?,?,?)",
                         (approval_id, task_id, decision_id, content_hash, export_path, now))
            conn.execute("UPDATE tasks SET status='HUMAN_APPROVED_EXPORT',updated_at=? WHERE id=?", (now, task_id))
        self.record_event("export.approved", task_id, {
            "approval_id": approval_id, "decision_id": decision_id,
            "content_sha256": content_hash, "export_path": export_path,
        })
        return approval_id

    def list_recent_tasks(self, limit: int = 40) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT id,title,status,created_at,updated_at FROM tasks ORDER BY updated_at DESC LIMIT ?",
                                (max(1, min(int(limit), 50)),)).fetchall()
        return [dict(row) for row in rows]

    def record_event(self, event_type: str, task_id: str | None, payload: dict[str, Any]) -> str:
        event_id, created_at = uuid.uuid4().hex, utc_now()
        payload_json = _canonical_json(payload)
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            previous = conn.execute("SELECT seq,event_hash FROM audit_events ORDER BY seq DESC LIMIT 1").fetchone()
            previous_hash = previous["event_hash"] if previous else ""
            seq = int(previous["seq"]) + 1 if previous else 1
            event = {
                "seq": seq, "event_id": event_id, "task_id": task_id,
                "event_type": event_type[:80], "payload_json": payload_json,
                "previous_hash": previous_hash, "created_at": created_at,
            }
            event_hash = _audit_hash(event)
            conn.execute(
                """INSERT INTO audit_events(seq,event_id,task_id,event_type,payload_json,previous_hash,event_hash,created_at)
                   VALUES(?,?,?,?,?,?,?,?)""",
                (seq, event_id, task_id, event_type[:80], payload_json, previous_hash, event_hash, created_at),
            )
        return event_hash

    def audit_status(self) -> dict[str, Any]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM audit_events ORDER BY seq").fetchall()
            quick_check = conn.execute("PRAGMA quick_check").fetchone()[0]
        expected_previous = ""
        errors: list[str] = []
        for row in rows:
            event = dict(row)
            if event["previous_hash"] != expected_previous:
                errors.append(f"Audit chain break at event {event['seq']}.")
            if event["event_hash"] != _audit_hash(event):
                errors.append(f"Audit event {event['seq']} digest mismatch.")
            expected_previous = event["event_hash"]
        if quick_check != "ok":
            errors.append(f"SQLite quick_check: {quick_check}")
        return {
            "verified": not errors, "event_count": len(rows),
            "head_sha256": expected_previous, "database_integrity": quick_check,
            "errors": errors[:20],
        }

    def task_bundle(self, task_id: str) -> dict[str, Any]:
        task = self.get_task(task_id)
        if not task:
            raise ValueError("Task does not exist.")
        responses = self.get_responses(task_id)
        decision = self.latest_decision(task_id)
        decision_stale = bool(
            decision and responses
            and max(row.get("created_at", "") for row in responses) > decision.get("created_at", "")
        )
        return {"task": task, "responses": responses, "decision": decision,
                "decision_stale": decision_stale, "approval": self.latest_approval(task_id)}


def build_initial_prompt(task_prompt: str, advisor: dict[str, Any]) -> str:
    return f"""You are {advisor['name']}, serving as the {advisor['role']} in a multi-advisor decision process.

Analyze the task independently. Do not assume that other advisors agree with you. Be precise, distinguish facts from assumptions, and do not invent evidence.

TASK
{task_prompt.strip()}

RESPONSE FORMAT
1. Recommendation
2. Reasoning and key assumptions
3. Evidence or verification needed (identify sources where relevant)
4. Risks, failure modes, and trade-offs
5. Open questions or unresolved uncertainty
6. Concrete next steps

Make your answer useful to a decision-making team. Clearly mark anything you cannot verify."""


def build_synthesis_prompt(task: dict[str, Any], responses: list[dict[str, Any]]) -> str:
    if not responses:
        raise ValueError("No advisor responses have been collected yet.")
    chunks = []
    for response in responses:
        original = str(response.get("body", ""))
        body = original[:14000]
        if len(original) > 14000:
            body += "\n[Truncated in this synthesis prompt; the original remains saved locally.]"
        chunks.append(f"### {response.get('advisor_name')} (id: {response.get('advisor_id')}, round: {response.get('round_no')}, type: {response.get('response_kind')})\n{body}")
    return f"""You are the Reasoning and Alignment Lead for this task. Inspect actual claims and evidence, preserve meaningful disagreement, and decide what should happen next.

TASK TITLE
{task['title']}

ORIGINAL TASK
{task['prompt']}

COLLECTED ADVISOR RESPONSES
{chr(10).join(chunks)}

ANALYSIS INSTRUCTIONS
- Separate points of agreement from points that merely sound similar.
- Identify material disagreements by the exact issue and each advisor's position.
- Evaluate reasoning quality and evidence, not the number of advisors taking a position.
- Identify unsupported claims, missing evidence, dependencies, and material risks.
- Do not manufacture consensus. If a material disagreement remains, use DISPUTED or HUMAN_DECISION.
- Use NEEDS_EVIDENCE when a decision depends on facts that have not been verified.
- Use CONDITIONAL when a recommendation is viable only if explicit conditions are met.
- Use READY_FOR_EXECUTION only when the specification is concrete and no material issue blocks execution. Human approval is still required.
- Request another focused review only when it materially helps; otherwise return an empty targeted_reviews array.

RETURN STRICT JSON ONLY:
{{
  "decision_status": "ALIGNED | CONDITIONAL | DISPUTED | NEEDS_EVIDENCE | HUMAN_DECISION | READY_FOR_EXECUTION",
  "decision_summary": "Concise decision and rationale",
  "agreements": ["..."],
  "disagreements": [{{"topic": "...", "positions": ["advisor_id: position"], "impact": "low | medium | high"}}],
  "evidence_gaps": ["..."],
  "risks": ["..."],
  "targeted_reviews": [{{"advisor_id": "exact advisor id", "question": "specific review question"}}],
  "execution_package": {{"objective": "...", "context": ["..."], "requirements": ["..."], "acceptance_criteria": ["..."], "tests": ["..."], "constraints": ["..."]}}
}}
No prose outside the JSON object."""


def build_targeted_review_prompt(task: dict[str, Any], advisor: dict[str, Any], question: str,
                                 responses: list[dict[str, Any]]) -> str:
    context = "\n".join(f"--- {row.get('advisor_name')} (round {row.get('round_no')}) ---\n{row.get('body', '')[:9000]}" for row in responses)
    return f"""You are {advisor['name']}, acting as {advisor['role']}.

A focused follow-up review is requested. Do not repeat your entire initial answer. Directly address the question, challenge weak assumptions, and state what evidence would change your view.

TASK: {task['title']}
ORIGINAL TASK:
{task['prompt']}

REVIEW QUESTION:
{question}

DISCUSSION CONTEXT:
{context}

Return: direct answer; what you agree or disagree with and why; evidence or assumptions; whether your recommendation changes; remaining blockers."""


def parse_decision_response(text: str) -> dict[str, Any]:
    if not text or not text.strip():
        raise ValueError("The selected advisor response is empty.")
    candidates = re.findall(r"\x60{3}(?:json)?\s*(\{.*?\})\s*\x60{3}", text, flags=re.IGNORECASE | re.DOTALL)
    first, last = text.find("{"), text.rfind("}")
    if first >= 0 and last > first:
        candidates.append(text[first:last + 1])
    raw = None
    for candidate in candidates:
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                raw = parsed
                break
        except json.JSONDecodeError:
            continue
    if raw is None:
        raise ValueError("Could not find a valid JSON decision. Ask the reasoning advisor to return strict JSON.")

    def string_list(value: Any) -> list[str]:
        return [str(item).strip() for item in value if str(item).strip()] if isinstance(value, list) else []

    status = str(raw.get("decision_status", "NEEDS_EVIDENCE")).strip().upper()
    if status not in DECISION_STATUSES:
        status = "NEEDS_EVIDENCE"
    disagreements = []
    for item in raw.get("disagreements") if isinstance(raw.get("disagreements"), list) else []:
        if isinstance(item, dict):
            impact = str(item.get("impact", "medium")).lower()
            disagreements.append({"topic": str(item.get("topic") or "Unspecified disagreement"),
                                  "positions": string_list(item.get("positions")),
                                  "impact": impact if impact in {"low", "medium", "high"} else "medium"})
        elif str(item).strip():
            disagreements.append({"topic": str(item), "positions": [], "impact": "medium"})
    targeted = [{"advisor_id": str(item["advisor_id"]).strip(), "question": str(item["question"]).strip()[:2000]}
                for item in (raw.get("targeted_reviews") if isinstance(raw.get("targeted_reviews"), list) else [])
                if isinstance(item, dict) and item.get("advisor_id") and item.get("question")]
    raw_package = raw.get("execution_package") if isinstance(raw.get("execution_package"), dict) else {}
    package = {
        "objective": str(raw_package.get("objective") or "").strip(),
        "context": string_list(raw_package.get("context")),
        "requirements": string_list(raw_package.get("requirements")),
        "acceptance_criteria": string_list(raw_package.get("acceptance_criteria")),
        "tests": string_list(raw_package.get("tests")),
        "constraints": string_list(raw_package.get("constraints")),
    }
    gaps, warnings = string_list(raw.get("evidence_gaps")), []
    if status in {"ALIGNED", "READY_FOR_EXECUTION"}:
        if targeted:
            status = "CONDITIONAL"
            warnings.append("The model requested another review; the result remains conditional until that round is completed.")
        if any(row["impact"] != "low" for row in disagreements):
            status = "HUMAN_DECISION"
            warnings.append("Material disagreement remains; alignment/readiness was downgraded to HUMAN_DECISION.")
        if gaps:
            status = "NEEDS_EVIDENCE"
            warnings.append("Evidence gaps remain; alignment/readiness was downgraded to NEEDS_EVIDENCE.")
        if status == "READY_FOR_EXECUTION" and (not package["objective"] or not package["acceptance_criteria"]):
            status = "NEEDS_EVIDENCE"
            warnings.append("Execution objective or acceptance criteria are missing; the package is not execution-ready.")
    return {"decision_status": status, "validation_warnings": warnings,
            "decision_summary": str(raw.get("decision_summary") or "No decision summary supplied.").strip(),
            "agreements": string_list(raw.get("agreements")), "disagreements": disagreements,
            "evidence_gaps": gaps, "risks": string_list(raw.get("risks")),
            "targeted_reviews": targeted, "execution_package": package}


def render_execution_package(task: dict[str, Any], decision: dict[str, Any]) -> str:
    package = decision.get("execution_package") or {}
    def bullets(items: list[str]) -> str:
        return "\n".join(f"- {item}" for item in items) if items else "- Not specified; resolve before implementation."
    disagreements = "\n".join(
        f"- **{row.get('topic')}** (impact: {row.get('impact')}): " + "; ".join(row.get("positions") or [])
        for row in decision.get("disagreements") or []
    ) or "- None reported."
    decision_status = str(decision.get("decision_status", "NEEDS_EVIDENCE"))
    export_scope = "implementation_candidate" if decision_status == "READY_FOR_EXECUTION" else "review_only"
    sections = [
        f"# Execution Package: {task['title']}",
        "> Generated by SourceA AI Console. Human approval recorded for this exact export only.",
        "## Export Scope", export_scope,
        ("This package is an implementation candidate only; execution still requires separate authorization." if export_scope == "implementation_candidate"
         else "REVIEW ONLY — this decision is not implementation-ready. Do not modify code or execute work from this package."),
        "## Decision Status", decision_status,
        "## Decision Summary", str(decision.get("decision_summary") or ""),
        "## Original Objective", str(task["prompt"]),
        "## Implementation Objective", package.get("objective") or "Not specified; clarify before implementation.",
        "## Context", bullets(package.get("context") or []),
        "## Requirements", bullets(package.get("requirements") or []),
        "## Acceptance Criteria", bullets(package.get("acceptance_criteria") or []),
        "## Tests", bullets(package.get("tests") or []),
        "## Constraints", bullets(package.get("constraints") or []),
        "## Agreements", bullets(decision.get("agreements") or []),
        "## Unresolved Disagreements", disagreements,
        "## Evidence Gaps", bullets(decision.get("evidence_gaps") or []),
        "## Local Validation Warnings", bullets(decision.get("validation_warnings") or []),
        "## Risks", bullets(decision.get("risks") or []),
        "## Human Approval", "Approved in the local SourceA AI Console UI. Reconfirm if this package changes.",
    ]
    return "\n\n".join(sections) + "\n"


def build_agent_handoff_prompt(task_title: str, package_text: str, *, implementation_candidate: bool = False) -> str:
    if implementation_candidate:
        instructions = """You are preparing an implementation proposal for the task below.
- First inspect the repository, architecture, conventions, and existing tests.
- Treat this as an implementation candidate, not authorization to execute, push, publish, or deploy.
- Make changes only when the founder separately authorizes implementation in the active workflow.
- Reuse existing architecture; do not invent requirements or expose secrets or session data.
- Add or update tests and report exact results and limitations."""
    else:
        instructions = """REVIEW ONLY — DO NOT IMPLEMENT.
- Do not edit files, execute commands that mutate the repository, dispatch agents, push, publish, or deploy.
- Identify unresolved evidence, conditions, decisions, risks, and acceptance criteria.
- Return a review report with blockers, recommended next checks, and the precise decision needed to leave review-only status."""
    return f"""{instructions}

TASK: {task_title}

EXPORTED SPECIFICATION
{package_text}
"""


class DesktopAutomation:
    """Visible UI automation; never accesses DOM, page content, or provider APIs."""
    def __init__(self) -> None:
        if platform.system() not in {"Darwin", "Windows"}:
            raise RuntimeError("Desktop automation is supported on macOS and Windows only.")
        try:
            import pyautogui
            import pyperclip
        except Exception as exc:
            raise RuntimeError("Install PyAutoGUI and pyperclip; grant Accessibility permission on macOS.") from exc
        self.mouse, self.clipboard = pyautogui, pyperclip
        self.mouse.FAILSAFE = True
        self.mouse.PAUSE = 0.12

    @staticmethod
    def modifier() -> str:
        return "command" if platform.system() == "Darwin" else "ctrl"

    def open_tabs(self, advisors: list[dict[str, Any]], cancel: threading.Event) -> None:
        enabled = [row for row in advisors if row.get("enabled")]
        if not enabled:
            raise RuntimeError("Enable at least one advisor.")
        for index, row in enumerate(enabled, start=1):
            if cancel.is_set():
                break
            webbrowser.open(row["url"], new=1 if index == 1 else 2, autoraise=True)
            row["tab_index"] = index
            _log(f"Opened {row['name']} in browser tab {index}.")
            time.sleep(0.7)

    def switch_app(self) -> None:
        if platform.system() == "Darwin":
            self.mouse.hotkey("command", "tab")
        else:
            self.mouse.hotkey("alt", "tab")
        time.sleep(0.45)

    def select_tab(self, index: int) -> None:
        self.mouse.hotkey(self.modifier(), str(index) if 1 <= index <= 8 else "9")
        time.sleep(0.25)

    def send(self, advisor: dict[str, Any], prompt: str, cancel: threading.Event) -> None:
        if not prompt.strip():
            raise RuntimeError("There is no prompt to send.")
        if advisor.get("prompt_x") is None or advisor.get("prompt_y") is None:
            raise RuntimeError(f"Calibrate the prompt box for {advisor['name']} first.")
        if cancel.is_set():
            return
        self.select_tab(int(advisor.get("tab_index") or 1))
        if cancel.is_set():
            return
        self.mouse.click(int(advisor["prompt_x"]), int(advisor["prompt_y"]))
        time.sleep(0.15)
        self.mouse.hotkey(self.modifier(), "a")
        self.clipboard.copy(prompt)
        self.mouse.hotkey(self.modifier(), "v")
        time.sleep(0.25)
        self.mouse.press("enter")
        _log(f"Sent prompt to {advisor['name']}.")

    def capture(self, advisor: dict[str, Any], cancel: threading.Event) -> str:
        if advisor.get("copy_x") is None or advisor.get("copy_y") is None:
            raise RuntimeError(f"Calibrate the response Copy button for {advisor['name']} first.")
        if cancel.is_set():
            raise RuntimeError("Stop requested.")
        self.select_tab(int(advisor.get("tab_index") or 1))
        marker = f"SOURCEA_AI_CONSOLE_{uuid.uuid4().hex}"
        self.clipboard.copy(marker)
        self.mouse.click(int(advisor["copy_x"]), int(advisor["copy_y"]))
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline:
            if cancel.is_set():
                raise RuntimeError("Stop requested.")
            value = self.clipboard.paste()
            if value and value != marker:
                return str(value).strip()
            time.sleep(0.15)
        raise RuntimeError("Clipboard did not change. Use manual copy/paste or recalibrate.")

    def calibrate(self) -> tuple[int, int]:
        for remaining in range(5, 0, -1):
            with _runtime_lock:
                _runtime["stage"] = f"Move pointer to target · capture in {remaining}s"
            time.sleep(1)
        position = self.mouse.position()
        return int(position.x), int(position.y)

    def read_clipboard(self) -> str:
        value = self.clipboard.paste()
        return value if isinstance(value, str) else str(value)


def _desktop_tools_ready() -> bool:
    if platform.system() not in {"Darwin", "Windows"}:
        return False
    try:
        return bool(importlib.util.find_spec("pyautogui") and importlib.util.find_spec("pyperclip"))
    except (ImportError, ValueError):
        return False


def _require_desktop(allow_desktop: bool) -> None:
    if not allow_desktop:
        raise PermissionError("AI Console desktop controls are available only from the local SourceA desktop app.")
    if platform.system() not in {"Darwin", "Windows"}:
        raise PermissionError("Visible desktop controls are supported on macOS and Windows only.")
    if not _desktop_tools_ready():
        raise RuntimeError("PyAutoGUI and pyperclip are not installed in this local Python environment.")


def _start_job(label: str, work) -> dict[str, Any]:
    with _job_lock:
        with _runtime_lock:
            if _runtime["busy"]:
                return {"ok": False, "error": "automation_busy", "message": "Another AI Console desktop action is running."}
            _cancel.clear()
            job_id = uuid.uuid4().hex[:12]
            _runtime.update({"busy": True, "job_id": job_id, "label": label, "stage": "starting",
                             "started_at": utc_now(), "finished_at": None, "last_error": None})

        def runner() -> None:
            try:
                _log(f"{label} started.")
                work(_cancel)
                with _runtime_lock:
                    _runtime["stage"] = "cancelled" if _cancel.is_set() else "complete"
                _log(f"{label} {'stopped' if _cancel.is_set() else 'completed'}.")
            except Exception as exc:
                with _runtime_lock:
                    _runtime["last_error"] = str(exc)[:500]
                    _runtime["stage"] = "error"
                _log(f"{label} failed: {exc}")
            finally:
                with _runtime_lock:
                    _runtime["busy"] = False
                    _runtime["finished_at"] = utc_now()

        threading.Thread(target=runner, name=f"ai-console-{job_id}", daemon=True).start()
        return {"ok": True, "job_id": job_id, "stage": "starting", "message": f"{label} queued."}


def _next_round(store: Store, task_id: str) -> int:
    rows = store.get_responses(task_id)
    current = max([int(row.get("round_no") or 1) for row in rows] or [1])
    decision = store.latest_decision(task_id)
    if not decision:
        return current
    responses_after_decision = [
        row for row in rows if row.get("created_at", "") > decision.get("created_at", "")
    ]
    if responses_after_decision:
        return max(int(row.get("round_no") or 1) for row in responses_after_decision)
    return current + 1


def handle_get(query: dict[str, Any] | None = None, *, allow_desktop: bool = False) -> dict[str, Any]:
    query = query or {}
    action = str(query.get("action") or "status")
    store = Store()
    if action in {"status", "machines_status"}:
        with _runtime_lock:
            runtime = dict(_runtime)
            runtime["logs"] = list(_runtime["logs"])
        supported_os = platform.system() in {"Darwin", "Windows"}
        return {
            "ok": True, "schema": "sourcea-ai-console-machine-v1", "version": MACHINE_VERSION,
            "machine_id": MACHINE_ID, "label": "AI Console",
            "advisors": [_public_advisor(row) for row in load_advisors()],
            "recent_tasks": store.list_recent_tasks(), "runtime": runtime,
            "audit": store.audit_status(),
            "desktop": {"local_app": bool(allow_desktop), "supported_os": supported_os,
                        "operating_system": platform.system(),
                        "dependencies_ready": _desktop_tools_ready(),
                        "automation_ready": bool(allow_desktop and supported_os and _desktop_tools_ready()),
                        "browser_method": "visible_browser_ui", "provider_api_access": False,
                        "dom_or_page_scraping": False},
            "storage": {"mode": "local", "location": "~/.sina/ai-console/", "private_permissions": os.name == "posix"},
        }
    if action == "task":
        task_id = str(query.get("task_id") or "").strip()
        if not task_id:
            raise ValueError("task_id is required.")
        return {"ok": True, **store.task_bundle(task_id)}
    raise ValueError(f"Unknown AI Console GET action: {action}")


def handle_post(body: dict[str, Any] | None = None, *, allow_desktop: bool = False) -> dict[str, Any]:
    body = body or {}
    action = str(body.get("action") or "").strip().lower()
    store = Store()
    if action == "create_task":
        task_id = store.create_task(str(body.get("title") or ""), str(body.get("prompt") or ""))
        return {"ok": True, **store.task_bundle(task_id)}
    if action == "update_task":
        task_id = str(body.get("task_id") or "").strip()
        store.update_task(task_id, str(body.get("title") or ""), str(body.get("prompt") or ""))
        return {"ok": True, **store.task_bundle(task_id)}
    if action == "save_advisors":
        rows = body.get("advisors")
        if not isinstance(rows, list):
            raise ValueError("advisors must be a list.")
        existing = {row["id"]: row for row in load_advisors()}
        merged = []
        for incoming in rows:
            if not isinstance(incoming, dict):
                continue
            previous = existing.get(str(incoming.get("id") or ""), {})
            merged.append({**previous, **incoming})
        saved = save_advisors(merged)
        store.record_event("advisors.updated", None, {
            "advisor_count": len(saved), "enabled_ids": [row["id"] for row in saved if row["enabled"]]
        })
        return {"ok": True, "advisors": [_public_advisor(row) for row in saved]}
    if action == "save_response":
        task_id = str(body.get("task_id") or "").strip()
        advisor_id = str(body.get("advisor_id") or "").strip()
        advisor = next((row for row in load_advisors() if row["id"] == advisor_id), None)
        if not advisor:
            raise ValueError("Select a configured advisor.")
        round_no = int(body.get("round_no") or _next_round(store, task_id))
        response_id = store.add_response(task_id, advisor_id, advisor["name"], str(body.get("body") or ""),
                                         round_no, str(body.get("response_kind") or "advisor"))
        return {"ok": True, "response_id": response_id, **store.task_bundle(task_id)}
    if action == "build_synthesis_prompt":
        task_id = str(body.get("task_id") or "").strip()
        task = store.get_task(task_id)
        if not task:
            raise ValueError("Task does not exist.")
        responses = store.get_responses(task_id)
        return {"ok": True, "prompt": build_synthesis_prompt(task, responses), "response_count": len(responses)}
    if action == "parse_decision":
        task_id = str(body.get("task_id") or "").strip()
        advisor_id = str(body.get("advisor_id") or "").strip()
        response = store.latest_response(task_id, advisor_id)
        if not response:
            raise ValueError("No saved response exists for the selected reasoning advisor.")
        decision = parse_decision_response(response["body"])
        decision_id = store.add_decision(task_id, decision, response["body"])
        return {"ok": True, "decision_id": decision_id, "decision": decision, **store.task_bundle(task_id)}
    if action == "approve_export":
        if body.get("human_approved") is not True:
            raise PermissionError("Explicit human_approved=true is required.")
        task_id = str(body.get("task_id") or "").strip()
        task, decision = store.get_task(task_id), store.latest_decision(task_id)
        if not task or not decision:
            raise ValueError("Create a task and parse a decision before exporting.")
        audit = store.audit_status()
        if not audit["verified"]:
            raise RuntimeError("The local audit chain or SQLite integrity check failed. Export is blocked.")
        responses = store.get_responses(task_id)
        latest_response = max(responses, key=lambda row: row.get("created_at", ""), default=None)
        if latest_response and latest_response.get("created_at", "") > decision.get("created_at", ""):
            raise ValueError("New advisor responses were saved after the latest synthesis. Rebuild and parse the decision before exporting.")
        decision_data = decision["data"]
        implementation_candidate = decision_data.get("decision_status") == "READY_FOR_EXECUTION"
        export_scope = "implementation_candidate" if implementation_candidate else "review_only"
        package_text = render_execution_package(task, decision_data)
        handoff_text = build_agent_handoff_prompt(task["title"], package_text,
                                                  implementation_candidate=implementation_candidate)
        safe_name = re.sub(r"[^A-Za-z0-9_-]+", "-", task["title"]).strip("-_")[:60] or "ai-console-task"
        target = EXPORT_DIR / f"{safe_name}-{task_id[:8]}-{uuid.uuid4().hex[:8]}"
        target.mkdir(parents=True, exist_ok=False)
        contents = {
            "execution_package.md": package_text,
            "agent_handoff_prompt.md": handoff_text,
            "decision.json": json.dumps(decision_data, ensure_ascii=False, indent=2) + "\n",
            "advisor_responses.json": json.dumps(responses, ensure_ascii=False, indent=2) + "\n",
        }
        manifest = build_export_manifest(task_id, decision["id"], export_scope, contents)
        for name, value in contents.items():
            _write_private(target / name, value)
        _write_private(target / "manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
        verification = verify_export_bundle(target)
        if not verification["verified"]:
            raise RuntimeError("Export bundle integrity check failed: " + "; ".join(verification["errors"]))
        approval = {
            "schema": "sourcea-ai-console-human-approval-v1",
            "task_id": task_id, "decision_id": decision["id"],
            "content_sha256": manifest["bundle_sha256"], "approved_at": utc_now(),
            "approval_scope": "export_only", "export_scope": export_scope,
            "files": manifest["files"], "manifest_path": str(target / "manifest.json"),
            "execution_performed": False,
        }
        approval_path = APPROVAL_DIR / f"{task_id}-{uuid.uuid4().hex[:8]}.json"
        _write_private(approval_path, json.dumps(approval, ensure_ascii=False, indent=2) + "\n")
        store.add_approval(task_id, decision["id"], manifest["bundle_sha256"], str(target))
        store.record_event("export.bundle_verified", task_id, {
            "decision_id": decision["id"], "bundle_sha256": manifest["bundle_sha256"],
            "export_scope": export_scope, "file_count": len(contents),
        })
        return {
            "ok": True, "export_path": str(target), "approval_path": str(approval_path),
            "manifest_path": str(target / "manifest.json"),
            "content_sha256": manifest["bundle_sha256"], "export_scope": export_scope,
            "bundle_verification": verification, "execution_performed": False,
            "handoff_prompt": handoff_text, "package": package_text, **store.task_bundle(task_id),
        }
    if action == "stop":
        _cancel.set()
        return {"ok": True, "stop_requested": True}

    desktop_actions = {"open_tabs", "send_initial_prompts", "send_synthesis", "send_targeted_reviews",
                       "auto_capture", "capture_clipboard", "calibrate"}
    if action in desktop_actions:
        _require_desktop(allow_desktop)
    if action == "open_tabs":
        selected = set(body.get("advisor_ids") or [])
        advisors = [row for row in load_advisors() if row["enabled"] and (not selected or row["id"] in selected)]
        def work(cancel):
            automation = DesktopAutomation()
            automation.open_tabs(advisors, cancel)
            saved = {row["id"]: row for row in load_advisors()}
            for row in advisors:
                saved[row["id"]]["tab_index"] = row["tab_index"]
            save_advisors(list(saved.values()))
        return _start_job("Open advisor tabs", work)
    if action == "send_initial_prompts":
        task_id = str(body.get("task_id") or "").strip()
        task = store.get_task(task_id)
        if not task:
            raise ValueError("Task does not exist.")
        selected_ids = set(body.get("advisor_ids") or [])
        advisors = [row for row in load_advisors() if row["enabled"] and row["id"] in selected_ids]
        if not advisors:
            raise ValueError("Select at least one enabled advisor.")
        missing = [row["name"] for row in advisors if row.get("prompt_x") is None or row.get("prompt_y") is None]
        if missing:
            raise ValueError("Calibrate prompt positions first: " + ", ".join(missing))
        def work(cancel):
            automation = DesktopAutomation()
            automation.switch_app()
            try:
                for advisor in advisors:
                    if cancel.is_set():
                        break
                    automation.send(advisor, build_initial_prompt(task["prompt"], advisor), cancel)
                    time.sleep(0.9)
            finally:
                automation.switch_app()
        return _start_job("Send independent advisor prompts", work)
    if action == "send_synthesis":
        advisor_id = str(body.get("advisor_id") or "").strip()
        advisor = next((row for row in load_advisors() if row["id"] == advisor_id and row["enabled"]), None)
        prompt = str(body.get("prompt") or "").strip()
        if not advisor or not prompt:
            raise ValueError("Choose an enabled reasoning advisor and build a synthesis prompt.")
        if advisor.get("prompt_x") is None or advisor.get("prompt_y") is None:
            raise ValueError("Calibrate the reasoning advisor prompt position first.")
        def work(cancel):
            automation = DesktopAutomation()
            automation.switch_app()
            try:
                automation.send(advisor, prompt, cancel)
            finally:
                automation.switch_app()
        return _start_job(f"Send synthesis to {advisor['name']}", work)
    if action == "send_targeted_reviews":
        task_id = str(body.get("task_id") or "").strip()
        task, decision = store.get_task(task_id), store.latest_decision(task_id)
        if not task or not decision:
            raise ValueError("Parse a decision before sending targeted reviews.")
        responses = store.get_responses(task_id)
        advisors = {row["id"]: row for row in load_advisors()}
        mapped = []
        for item in decision["data"].get("targeted_reviews") or []:
            advisor = advisors.get(item.get("advisor_id"))
            if advisor and advisor["enabled"] and advisor.get("prompt_x") is not None and advisor.get("prompt_y") is not None:
                mapped.append((advisor, item.get("question") or ""))
        if not mapped:
            raise ValueError("No enabled and calibrated advisor matches the targeted review requests.")
        def work(cancel):
            automation = DesktopAutomation()
            automation.switch_app()
            try:
                for advisor, question in mapped:
                    if cancel.is_set():
                        break
                    prompt = build_targeted_review_prompt(task, advisor, question, responses)
                    automation.send(advisor, prompt, cancel)
                    time.sleep(0.9)
            finally:
                automation.switch_app()
        return _start_job("Send targeted reviews", work)
    if action in {"auto_capture", "capture_clipboard"}:
        task_id = str(body.get("task_id") or "").strip()
        advisor_id = str(body.get("advisor_id") or "").strip()
        advisor = next((row for row in load_advisors() if row["id"] == advisor_id), None)
        if not advisor or not store.get_task(task_id):
            raise ValueError("Select a configured advisor and task.")
        def work(cancel):
            automation = DesktopAutomation()
            if action == "auto_capture":
                automation.switch_app()
                try:
                    captured = automation.capture(advisor, cancel)
                finally:
                    automation.switch_app()
            else:
                captured = automation.read_clipboard()
            if not cancel.is_set():
                store.add_response(task_id, advisor_id, advisor["name"], captured, _next_round(store, task_id), "advisor")
                _log(f"Captured {len(captured)} characters from {advisor['name']}.")
        return _start_job(f"Capture response from {advisor['name']}", work)
    if action == "calibrate":
        advisor_id = str(body.get("advisor_id") or "").strip()
        target = str(body.get("target") or "").strip().lower()
        if target not in {"prompt", "copy"}:
            raise ValueError("Calibration target must be prompt or copy.")
        advisor = next((row for row in load_advisors() if row["id"] == advisor_id), None)
        if not advisor:
            raise ValueError("Select a configured advisor.")
        def work(cancel):
            automation = DesktopAutomation()
            automation.switch_app()
            try:
                x, y = automation.calibrate()
                if not cancel.is_set():
                    current = {row["id"]: row for row in load_advisors()}
                    current[advisor_id][f"{target}_x"] = x
                    current[advisor_id][f"{target}_y"] = y
                    save_advisors(list(current.values()))
                    _log(f"Saved {target} position for {advisor['name']}.")
            finally:
                automation.switch_app()
        return _start_job(f"Calibrate {target} position for {advisor['name']}", work)
    raise ValueError(f"Unknown AI Console action: {action}")
