"""Aside 2.0 moved every transcript into bayside.sqlite; the relay must read them there."""
from tests.backend import support

import asyncio
import base64
import hashlib
import json
import sqlite3
from unittest.mock import patch

import bayside
import config
import runner
import sessions


SESSION_ID = support.SESSION_ID
OTHER_ID = "TESTSESSION000002"
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")
MEDIA_KEY = "media/" + hashlib.sha256(PNG).hexdigest()

SCHEMA = """
CREATE TABLE bayside_events (
    session TEXT NOT NULL, seq INTEGER NOT NULL, epoch INTEGER NOT NULL, at INTEGER NOT NULL,
    kind TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (session, seq)) WITHOUT ROWID;
CREATE TABLE bayside_sessions (
    session TEXT PRIMARY KEY, tree TEXT NOT NULL, last_seq INTEGER NOT NULL, open INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE bayside_blobs (key TEXT NOT NULL, part INTEGER NOT NULL, data BLOB NOT NULL,
    PRIMARY KEY (key, part)) WITHOUT ROWID;
"""


def event(session, seq, kind, body):
    return (session, seq, 1, 1_700_000_000_000 + seq, kind, json.dumps(body))


def line(role, text, **extra):
    return {"role": role, "content": [{"type": "text", "text": text}], "timestamp": 1_700_000_000_000, **extra}


def chat_events(session=SESSION_ID):
    """One chat as Aside 2.0 writes it: notices around the prompt, a tool call, 1.x custom rows, a blob image."""
    return [
        event(session, 1, "profile", {"kind": "profile", "id": "aside.v1"}),
        event(session, 2, "input", {"kind": "input", "mode": "prompt", "requestId": "r1",
                                    "context": [{"role": "system-message", "content": "skill docs",
                                                 "kind": "site_skill"}],
                                    "message": line("user", "first question"),
                                    "after": [{"role": "system-message", "content": "recalled memories",
                                               "kind": "memory_recall"}]}),
        event(session, 3, "turnStart", {"kind": "turnStart", "turnId": "t1", "requestId": "r1"}),
        event(session, 4, "message", {"kind": "message", "turnId": "t1", "message": {
            "role": "assistant", "timestamp": 1_700_000_000_001,
            "content": [{"type": "thinking", "thinking": "plan", "thinkingSignature": "sig"},
                        {"type": "text", "text": "first answer"},
                        {"type": "toolCall", "id": "call_1", "name": "repl", "arguments": {"code": "1"}}]}}),
        event(session, 5, "message", {"kind": "message", "turnId": "t1", "message": {
            "role": "toolResult", "toolCallId": "call_1", "toolName": "repl",
            "content": [{"type": "text", "text": "tool output"}], "isError": False}}),
        event(session, 6, "custom", {"kind": "custom", "type": "aside.message",
                                     "data": {"role": "turn-lifecycle", "event": "started"}}),
        event(session, 7, "custom", {"kind": "custom", "type": "aside.message",
                                     "data": {"role": "system-message", "content": "tab closed"}}),
        event(session, 8, "custom", {"kind": "custom", "type": "aside.message",
                                     "data": {"role": "steering", "content": [{"type": "text", "text": "second question"}]}}),
        event(session, 9, "input", {"kind": "input", "mode": "steer", "requestId": "r2",
                                    "message": line("user", "second question")}),
        event(session, 10, "message", {"kind": "message", "turnId": "t2", "message": {
            "role": "assistant", "timestamp": 1_700_000_000_002,
            "content": [{"type": "image", "mimeType": "image/png", "data": "", "ref": MEDIA_KEY},
                        {"type": "text", "text": "screenshot"}]}}),
        event(session, 11, "turnEnd", {"kind": "turnEnd", "turnId": "t2", "status": "done"}),
    ]


class BaysideTranscriptTests(support.IsolatedBackendTest):
    def setUp(self):
        super().setUp()
        self.media_root = self.root / "media"
        self.media_root.mkdir()
        self.enterContext(patch.object(config, "MEDIA_DIR", self.media_root))
        self.enterContext(patch.object(bayside, "DB", self.root / "bayside.sqlite"))
        self.enterContext(patch.object(sessions, "_store_cache", {}))
        self.enterContext(patch("sessions.session_dir", return_value=None))

    def build_store(self, events, blobs=()):
        connection = sqlite3.connect(bayside.DB)
        with connection:
            connection.executescript(SCHEMA)
            connection.executemany("INSERT INTO bayside_events VALUES (?,?,?,?,?,?)", events)
            connection.executemany("INSERT INTO bayside_blobs VALUES (?,?,?)", blobs)
        connection.close()

    def add_events(self, events):
        connection = sqlite3.connect(bayside.DB)
        with connection:
            connection.executemany("INSERT INTO bayside_events VALUES (?,?,?,?,?,?)", events)
        connection.close()

    async def test_store_chat_reads_with_history_tool_calls_and_images(self):
        self.build_store(chat_events(), [(MEDIA_KEY, 0, PNG)])

        messages, offset = sessions.read_messages(SESSION_ID)

        self.assertEqual([m["role"] for m in messages],
                         ["system", "user", "system", "assistant", "toolResult", "system", "user", "assistant"])
        # Dropped rows keep their numbers, exactly like skipped lines in the 1.x file.
        self.assertEqual([m["seq"] for m in messages], [0, 1, 2, 3, 4, 6, 8, 9])
        self.assertEqual(offset, 11)
        answer = messages[3]
        self.assertEqual([b["type"] for b in answer["blocks"]], ["thinking", "text", "toolCall"])
        self.assertEqual(answer["blocks"][1]["text"], "first answer")
        self.assertEqual(messages[4]["toolCallId"], "call_1")
        # The steering row is carried by its input event; showing both would duplicate the prompt.
        self.assertEqual([m["blocks"][0]["text"] for m in messages if m["role"] == "user"],
                         ["first question", "second question"])
        image, text = messages[7]["blocks"]
        self.assertEqual(image["type"], "image")
        self.assertEqual(image["mime"], "image/png")
        self.assertTrue((self.media_root / image["mediaId"]).is_file())
        self.assertEqual(text["text"], "screenshot")

    async def test_tail_window_keeps_global_numbers(self):
        self.build_store(chat_events(), [(MEDIA_KEY, 0, PNG)])

        messages, offset = sessions.read_messages(SESSION_ID, tail=2)

        self.assertEqual([m["seq"] for m in messages], [8, 9])
        self.assertEqual(offset, 11)

    async def test_new_events_stream_and_a_reload_agrees(self):
        self.build_store(chat_events())
        later = [event(SESSION_ID, 12, "message", {"kind": "message", "turnId": "t3", "message": {
                      "role": "assistant", "timestamp": 1_700_000_000_003,
                      "content": [{"type": "text", "text": "third answer"}]}}),
                 event(SESSION_ID, 13, "turnEnd", {"kind": "turnEnd", "turnId": "t3", "status": "done"})]

        snapshot, offset = sessions.read_messages(SESSION_ID)
        self.add_events(later)
        with patch.object(sessions.config, "JSONL_POLL_SEC", 0.001):
            stream = sessions.tail_messages(SESSION_ID, offset, snapshot[-1]["seq"] + 1)
            live = await asyncio.wait_for(anext(stream), 1)
            await stream.aclose()
        reloaded, reloaded_offset = sessions.read_messages(SESSION_ID)

        self.assertEqual((live["seq"], live["blocks"][0]["text"]), (10, "third answer"))
        self.assertEqual(live["seq"], reloaded[-1]["seq"])
        self.assertEqual(len(reloaded), 9)
        self.assertEqual(reloaded_offset, 13)

    async def test_new_chat_is_tailed_from_the_store_before_it_has_a_folder(self):
        self.build_store([])
        pending = []

        async def publish():
            await asyncio.sleep(0.05)
            self.add_events(chat_events(OTHER_ID)[:4])

        with patch.object(sessions.config, "JSONL_POLL_SEC", 0.001):
            stream = sessions.tail_messages(OTHER_ID, 0, 0)
            subscribing = asyncio.create_task(anext(stream))
            publishing = asyncio.create_task(publish())
            try:
                pending.append(await asyncio.wait_for(subscribing, 3))
            finally:
                publishing.cancel()
                await stream.aclose()

        self.assertEqual((pending[0]["role"], pending[0]["seq"]), ("system", 0))

    def queued_then_steered(self, first_seq):
        """What Aside logs when a follow-up sent mid-run is queued and the relay then steers it."""
        return [
            event(SESSION_ID, first_seq, "input", {"kind": "input", "mode": "followUp", "requestId": "q1",
                                                  "message": line("user", "add the misses")}),
            event(SESSION_ID, first_seq + 1, "cancel", {"kind": "cancel", "requestId": "q1"}),
            event(SESSION_ID, first_seq + 2, "input", {"kind": "input", "mode": "steer", "requestId": "s1",
                                                      "message": line("user", "add the misses")}),
            event(SESSION_ID, first_seq + 3, "place", {"kind": "place", "turnId": "t2", "requestId": "s1",
                                                      "inputSeq": first_seq + 2}),
        ]

    async def test_a_queued_follow_up_that_was_steered_shows_once(self):
        self.build_store(chat_events() + self.queued_then_steered(12))

        messages, _offset = sessions.read_messages(SESSION_ID)

        texts = [m["blocks"][0]["text"] for m in messages if m["role"] == "user"]
        self.assertEqual(texts.count("add the misses"), 1)

    async def test_a_queued_follow_up_shows_when_its_turn_starts(self):
        self.build_store(chat_events() + [
            event(SESSION_ID, 12, "input", {"kind": "input", "mode": "followUp", "requestId": "q2",
                                            "message": line("user", "queued one")}),
        ])
        snapshot, offset = sessions.read_messages(SESSION_ID)
        self.assertNotIn("queued one", [m["blocks"][0]["text"] for m in snapshot if m["role"] == "user"])

        self.add_events([
            event(SESSION_ID, 13, "turnStart", {"kind": "turnStart", "turnId": "t3", "requestId": "q2"}),
            event(SESSION_ID, 14, "message", {"kind": "message", "turnId": "t3", "message": {
                "role": "assistant", "timestamp": 1_700_000_000_004,
                "content": [{"type": "text", "text": "answer to queued"}]}}),
        ])
        sessions._store_cache.clear()      # the live tail must find the waiting line on its own
        with patch.object(sessions.config, "JSONL_POLL_SEC", 0.001):
            stream = sessions.tail_messages(SESSION_ID, offset, snapshot[-1]["seq"] + 1)
            live = [await asyncio.wait_for(anext(stream), 1), await asyncio.wait_for(anext(stream), 1)]
            await stream.aclose()
        reloaded, _ = sessions.read_messages(SESSION_ID)

        self.assertEqual([(m["role"], m["blocks"][0]["text"]) for m in live],
                         [("user", "queued one"), ("assistant", "answer to queued")])
        self.assertEqual([m["seq"] for m in live], [m["seq"] for m in reloaded[-2:]])

    async def test_a_cancel_arriving_on_a_later_poll_still_hides_the_queued_line(self):
        steered = self.queued_then_steered(12)
        self.build_store(chat_events() + steered[:1])
        snapshot, offset = sessions.read_messages(SESSION_ID)
        self.add_events(steered[1:])

        with patch.object(sessions.config, "JSONL_POLL_SEC", 0.001):
            stream = sessions.tail_messages(SESSION_ID, offset, snapshot[-1]["seq"] + 1)
            live = await asyncio.wait_for(anext(stream), 1)
            await stream.aclose()
        reloaded, _ = sessions.read_messages(SESSION_ID)

        self.assertEqual(live["blocks"][0]["text"], "add the misses")
        self.assertEqual([m["blocks"][0]["text"] for m in reloaded if m["role"] == "user"].count("add the misses"), 1)

    async def test_missing_image_blob_leaves_a_placeholder(self):
        self.build_store(chat_events())      # no blob row

        messages, _offset = sessions.read_messages(SESSION_ID)

        self.assertEqual(messages[7]["blocks"][0], {"type": "text", "text": "[image unavailable]"})

    async def test_chat_outside_the_store_still_reads_its_file(self):
        directory = self.root / "session"
        directory.mkdir()
        (directory / "messages.jsonl").write_text(json.dumps(line("assistant", "from the file")) + "\n")
        self.build_store(chat_events())
        sessions.session_dir.return_value = directory

        messages, offset = sessions.read_messages("TESTSESSION000003")

        self.assertEqual((len(messages), messages[0]["blocks"][0]["text"], offset),
                          (1, "from the file", (directory / "messages.jsonl").stat().st_size))

    def test_newest_real_dir_accepts_a_chat_whose_transcript_is_in_the_store(self):
        self.build_store(chat_events(OTHER_ID))
        base = self.root / "sessions"
        for name in ("2026-12-07_EMPTYDIR0000001", "2026-12-07_TESTSESSION000002"):
            (base / name).mkdir(parents=True)

        with patch.object(runner.config, "SESSIONS_DIR", base):
            newest = runner._newest_real_dir({"2026-12-07_EMPTYDIR0000001", "2026-12-07_TESTSESSION000002"})

        self.assertEqual(newest, "2026-12-07_TESTSESSION000002")

    def test_child_trees_and_foreign_blob_keys_are_refused(self):
        self.build_store(chat_events(), [(MEDIA_KEY, 0, PNG)])

        self.assertFalse(bayside.has(f"{SESSION_ID}/child"))
        self.assertEqual(bayside.events(f"{SESSION_ID}/child"), [])
        self.assertIsNone(bayside.image("../../etc/passwd"))
        self.assertEqual(base64.b64decode(bayside.image(MEDIA_KEY)), PNG)


class StoreCacheLimitTests(support.IsolatedBackendTest):
    def setUp(self):
        super().setUp()
        self.enterContext(patch.object(bayside, "DB", self.root / "bayside.sqlite"))
        self.enterContext(patch.object(sessions, "_store_cache", {}))
        self.enterContext(patch("sessions.session_dir", return_value=None))

    async def test_reading_past_the_cache_cap_evicts_the_oldest_chat(self):
        limit = sessions._STORE_CACHE_MAX
        connection = sqlite3.connect(bayside.DB)
        with connection:
            connection.executescript(SCHEMA)
            for n in range(limit + 3):
                connection.executemany("INSERT INTO bayside_events VALUES (?,?,?,?,?,?)", chat_events(f"TESTSESS{n:07d}"))
        connection.close()

        for n in range(limit + 3):
            await asyncio.to_thread(sessions.read_messages, f"TESTSESS{n:07d}")

        self.assertEqual(len(sessions._store_cache), limit)
        self.assertNotIn("TESTSESS0000000", sessions._store_cache)          # oldest, never re-read
        self.assertIn(f"TESTSESS{limit + 2:07d}", sessions._store_cache)    # newest
        # Every chat still reads correctly, cached or not, after the eviction.
        for n in (0, 7, limit + 2):
            messages, offset = sessions.read_messages(f"TESTSESS{n:07d}")
            self.assertEqual((len(messages), offset), (8, 11))
