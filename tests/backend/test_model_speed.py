"""Aside 2.0 keeps a model's speed as a string ("standard"/"fast"/...) where 1.x kept a fastMode flag."""
from tests.backend import support

from unittest.mock import patch

import runner
import server


SESSION_ID = support.SESSION_ID
FAST_MODEL = {"provider": "aside", "id": "fast-one", "name": "Fast one", "availableThinkingLevels": ["low", "high"], "supportsFastMode": True}
PLAIN_MODEL = {"provider": "magpie", "id": "group/strong", "name": "Strong", "availableThinkingLevels": ["low", "high"], "supportsFastMode": False}
CATALOG = [PLAIN_MODEL, FAST_MODEL]


def by_speed(speed):
    return {"provider": "magpie", "modelId": "group/strong", "thinkingLevel": "high", "speed": speed}


def by_flag(fast):
    return {"provider": "magpie", "modelId": "group/strong", "thinkingLevel": "high", "fastMode": fast}


class ModelSpeedTests(support.IsolatedBackendTest):
    async def select(self, *, current, speed=None, model="aside/fast-one"):
        self.native_call.side_effect = [current, CATALOG]
        return await runner._native_model(model=model, effort=None, speed=speed, provider=None)

    async def test_new_chat_keeps_the_default_speed_and_speaks_the_speed_dialect(self):
        for stored in ("standard", "fast", "ultrafast"):
            with self.subTest(stored=stored):
                result = await self.select(current=by_speed(stored))
                self.assertEqual(result, {"provider": "aside", "modelId": "fast-one",
                                          "thinkingLevel": "high", "speed": stored})

    async def test_new_chat_drops_fast_when_the_model_cannot_do_it(self):
        result = await self.select(current=by_speed("fast"), model="magpie/group/strong")

        self.assertEqual(result["speed"], "standard")

    async def test_an_explicit_speed_wins(self):
        self.assertEqual((await self.select(current=by_speed("standard"), speed="fast"))["speed"], "fast")
        self.assertEqual((await self.select(current=by_speed("ultrafast"), speed="default"))["speed"], "standard")

    async def test_1x_flag_dialect_is_unchanged(self):
        result = await self.select(current=by_flag(True), model="magpie/group/strong")

        self.assertEqual(result, {"provider": "magpie", "modelId": "group/strong",
                                  "thinkingLevel": "high", "fastMode": False})

    async def test_model_list_gives_the_app_the_flag_it_requires(self):
        for speed, fast in (("standard", False), ("fast", True)):
            with self.subTest(speed=speed):
                self.native_call.side_effect = [CATALOG, by_speed(speed)]
                async with support.api_client() as client:
                    response = await client.get("/api/models")
                self.assertEqual(response.status_code, 200)
                current = response.json()["current"]
                self.assertIs(current["fastMode"], fast)
                self.assertEqual(current["speed"], speed)
                self.assertEqual(len(response.json()["items"]), 2)

    async def change(self, current, updated):
        session = {"id": SESSION_ID, "model": current}

        async def dispatch(procedure, _value, **_options):
            return {"models.listAvailable": lambda: CATALOG,
                    "sessions.get": lambda: session,
                    "sessions.update": lambda: {"id": SESSION_ID, "model": updated}}[procedure]()

        self.native_call.reset_mock()
        self.native_call.side_effect = dispatch
        with patch("server.sessions.session_dir", return_value=self.root):
            async with support.api_client() as client:
                response = await client.put(f"/api/sessions/{SESSION_ID}/model", json={
                    "provider": "aside", "modelId": "fast-one", "thinkingLevel": "low", "fastMode": True})
        self.assertEqual(response.status_code, 200)
        sent = next(call.args[1]["model"] for call in self.native_call.await_args_list
                    if call.args[0] == "sessions.update")
        return response.json(), sent

    async def test_model_change_keeps_the_speed_and_returns_the_flag(self):
        returned, sent = await self.change(by_speed("ultrafast"), by_speed("fast"))

        # The app sends no speed on purpose; the chat keeps what it had.
        self.assertEqual(sent, {"provider": "aside", "modelId": "fast-one", "thinkingLevel": "low", "speed": "ultrafast"})
        self.assertIs(returned["fastMode"], True)

    async def test_model_change_drops_fast_for_a_model_that_cannot_do_it(self):
        session = {"id": SESSION_ID, "model": by_speed("fast")}
        self.native_call.side_effect = [CATALOG, session, {"id": SESSION_ID, "model": by_speed("standard")}]
        with patch("server.sessions.session_dir", return_value=self.root):
            async with support.api_client() as client:
                response = await client.put(f"/api/sessions/{SESSION_ID}/model", json={
                    "provider": "magpie", "modelId": "group/strong", "thinkingLevel": "low"})

        self.assertEqual(response.status_code, 200)
        self.assertIs(response.json()["fastMode"], False)
        self.assertEqual(self.native_call.await_args_list[-1].args[1]["model"],
                         {"provider": "magpie", "modelId": "group/strong", "thinkingLevel": "low", "speed": "standard"})

    async def test_model_change_keeps_the_1x_flag_dialect(self):
        returned, sent = await self.change(by_flag(True), by_flag(True))

        self.assertEqual(sent, {"provider": "aside", "modelId": "fast-one", "thinkingLevel": "low", "fastMode": True})
        self.assertIs(returned["fastMode"], True)
