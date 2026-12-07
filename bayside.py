"""Aside 2.0 transcript store, read-only.

Aside 2.0 (daemon 2.26, first launched on this Mac 2026-12-07) moved every chat's
transcript out of the per-session messages.jsonl files into one SQLite event log:

    ~/.aside/u/0/bayside.sqlite
      bayside_events(session, seq, epoch, at, kind, body)   body = JSON, seq is per chat
      bayside_sessions(session, tree, last_seq, open)
      bayside_blobs(key, part, data)                        raw image bytes, key = media/<sha256>

The migration removed 6,229 messages.jsonl files and new chats never write one,
so a reader that only knows the files sees an empty chat.

Event kinds that carry chat text:
    input    {mode: prompt|steer|followUp|notice, message, context, after}
             message is the user's line (or a system notice); context/after are
             the notices Aside injected around it
    message  {turnId, message}          the same line object 1.x stored per file line
    custom   type "aside.message": a 1.x line kept verbatim in `data`
Everything else is bookkeeping (profile, turnStart, turnEnd, childStart, place,
clear, compaction, park, wake, stop, signal, delete). `clear` names tool results
dropped from the model's context, not from the transcript, so they stay readable.

Nothing here writes to the database: the daemon owns it, the bridge only reads.
"""
from __future__ import annotations

import base64
import json
import logging
import re
import sqlite3
from contextlib import closing
from pathlib import Path

import config

log = logging.getLogger("aside-relay.bayside")

DB: Path = config.ASIDE_USER_DIR / "bayside.sqlite"

_MEDIA_KEY = re.compile(r"media/[0-9a-f]{64}")


def _connect() -> sqlite3.Connection:
    # mode=ro: the bridge can never write, and it holds no transaction open, so the
    # daemon's WAL checkpoints are not blocked.
    return sqlite3.connect(f"{DB.as_uri()}?mode=ro", uri=True, timeout=2.0)


def has(session_id: str) -> bool:
    """True when the chat's transcript lives in the 2.0 store."""
    if not session_id or "/" in session_id or not DB.is_file():
        return False
    try:
        with closing(_connect()) as connection:
            row = connection.execute(
                "SELECT 1 FROM bayside_events WHERE session=? LIMIT 1", (session_id,)).fetchone()
    except sqlite3.Error:
        log.warning("bayside lookup failed session=%s", session_id, exc_info=True)
        return False
    return row is not None


def events(session_id: str, after_seq: int = 0) -> list[tuple[int, str, dict]]:
    """Events after `after_seq`, in order: (seq, kind, body)."""
    if not session_id or "/" in session_id:
        return []
    try:
        with closing(_connect()) as connection:
            rows = connection.execute(
                "SELECT seq, kind, body FROM bayside_events WHERE session=? AND seq>? ORDER BY seq",
                (session_id, after_seq),
            ).fetchall()
    except sqlite3.Error:
        log.warning("bayside read failed session=%s", session_id, exc_info=True)
        return []
    out: list[tuple[int, str, dict]] = []
    for seq, kind, body in rows:
        try:
            parsed = json.loads(body) if isinstance(body, (str, bytes)) else body
        except ValueError:
            continue
        if isinstance(parsed, dict):
            out.append((int(seq), kind if isinstance(kind, str) else "", parsed))
    return out


def image(key: str) -> str | None:
    """base64 of one media blob (its parts in order), or None when it is not there."""
    if not isinstance(key, str) or not _MEDIA_KEY.fullmatch(key):
        return None
    try:
        with closing(_connect()) as connection:
            parts = connection.execute(
                "SELECT data FROM bayside_blobs WHERE key=? ORDER BY part", (key,)).fetchall()
    except sqlite3.Error:
        log.warning("bayside blob read failed key=%s", key, exc_info=True)
        return None
    if not parts:
        return None
    return base64.b64encode(b"".join(part[0] for part in parts)).decode("ascii")
