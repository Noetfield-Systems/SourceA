"""D5 local retrieval scaffold.

Hash embedding (SHA-256 token hashing, signed) + cosine similarity over
in-memory chunks. This is lexical, NOT semantic — reported honestly as
``semantic: False``. Unlike SourceA main's embedding_provider.py it never
reads env/vault secrets and never calls an external API; a real semantic
provider is a separate, credential-gated decision (NCSP/G0), not a default.

Output chunks follow locked packet shape: retrieval.chunks[] with
chunk refs + paths, never unbounded file contents (schema §5).
"""
from __future__ import annotations

import hashlib
import math
import re
from typing import Any

DIMS = 64
_TOKEN = re.compile(r"[a-z0-9_]+|[^\W\d_]+", re.UNICODE)


def embed_text(text: str, *, dims: int = DIMS) -> list[float]:
    vec = [0.0] * dims
    for tok in _TOKEN.findall((text or "").lower()):
        digest = hashlib.sha256(tok.encode("utf-8")).digest()
        idx = int.from_bytes(digest[:4], "big") % dims
        vec[idx] += 1.0 if digest[4] % 2 == 0 else -1.0
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [round(v / norm, 6) for v in vec]


def _cosine(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


class LocalRetrievalIndex:
    """In-memory D5 index. Deterministic; ties break by chunk_id."""

    producer = "D5"

    def __init__(self, *, dims: int = DIMS) -> None:
        self.dims = dims
        self._chunks: dict[str, dict[str, Any]] = {}

    def add_chunk(self, *, chunk_id: str, path: str, text: str) -> None:
        if not chunk_id or not path:
            raise ValueError("chunk_id and path required (refs, not blobs)")
        excerpt = (text or "")[:400]  # bounded excerpt, schema §5
        self._chunks[chunk_id] = {
            "chunk_id": chunk_id, "path": path, "excerpt": excerpt,
            "vector": embed_text(text, dims=self.dims),
            "producer": self.producer,
        }

    def query(self, text: str, *, top_k: int = 5) -> dict[str, Any]:
        if not (text or "").strip() or top_k < 1:
            return {"ok": False, "error": "query text and top_k>=1 required",
                    "chunks": [], "producer": self.producer,
                    "semantic": False}
        qv = embed_text(text, dims=self.dims)
        scored = sorted(
            ({"chunk_id": c["chunk_id"], "path": c["path"],
              "excerpt": c["excerpt"], "producer": self.producer,
              "score": round(_cosine(qv, c["vector"]), 6)}
             for c in self._chunks.values()),
            key=lambda r: (-r["score"], r["chunk_id"]))
        return {"ok": True, "chunks": scored[:top_k],
                "producer": self.producer, "semantic": False,
                "provider": "hash_local", "dims": self.dims,
                "index_size": len(self._chunks)}
