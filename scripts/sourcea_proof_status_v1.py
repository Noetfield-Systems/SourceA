"""Normalize portable boot evidence without rewriting the archived receipt."""
import re

STATUSES = ("PASS", "SKIP", "FAIL", "UNKNOWN")
TERMINAL = re.compile(r"^\s*\[(PASS|SKIP|FAIL|UNKNOWN)\]\s+([\w-]+):", re.M)
PORTABLE_SKIP = re.compile(r"not required|first boot allowed|not configured|\bskipped\b", re.I)

def check_status(check, transcript=""):
    name = check.get("name") or check.get("id")
    marks = {mark for mark, key in TERMINAL.findall(str(transcript or "")) if key == name}
    explicit = str(check.get("status") or "").upper()
    if "FAIL" in marks or explicit == "FAIL" or check.get("ok") is False:
        return "FAIL"
    if explicit in STATUSES:
        marks.add(explicit)
    if check.get("skipped") is True or (check.get("mode") == "portable" and PORTABLE_SKIP.search(str(check.get("reason") or ""))):
        marks.add("SKIP")
    if len(marks) != 0:
        return next(iter(marks)) if len(marks) == 1 else "UNKNOWN"
    return "PASS" if check.get("ok") is True else "UNKNOWN"

def normalize_checks(checks, transcript=""):
    return [dict(c, status=check_status(c, transcript)) for c in checks if isinstance(c, dict)]

def counts(checks, transcript=""):
    result = dict.fromkeys(STATUSES, 0)
    for c in normalize_checks(checks, transcript):
        result[c["status"]] += 1
    return result

def counts_label(checks, transcript=""):
    c = counts(checks, transcript)
    return " · ".join(f"{n} {k}" for k,n in c.items() if n) or "UNKNOWN"

def observed_verdict(row):
    verdict = str(row.get("verdict") or "UNKNOWN").upper()
    text = str(row.get("terminal_transcript") or "")
    if row.get("blockers") or re.search(r"\b(?:CRITIC_BOOT|SOURCEA_BOOT)\s+(?:BLOCK|FAIL)\b|\bok=false\b", text, re.I) or counts(row.get("checks") or [], text)["FAIL"]:
        return "BLOCK"
    return verdict if verdict in ("PASS", "BLOCK", "FAIL", "UNKNOWN") else "UNKNOWN"
