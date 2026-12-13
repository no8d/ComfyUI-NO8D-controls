import json
import sys
import threading
import types
import unittest
from unittest import mock

from test_prompt_camera_geometry import PACKAGE, ROOT, _load_module


class Routes:
    def get(self, path):
        return lambda handler: handler

    post = get


server = types.ModuleType("server")
server.PromptServer = types.SimpleNamespace(instance=types.SimpleNamespace(routes=Routes()))
with mock.patch.dict(sys.modules, {"server": server}):
    module = _load_module(f"{PACKAGE}.prompt_async_under_test", ROOT / "prompt_server.py")


class PromptRouteTests(unittest.IsolatedAsyncioTestCase):
    async def test_network_probes_run_outside_the_server_thread(self):
        main_thread = threading.get_ident()
        calls = []

        def fetch(service):
            calls.append(("fetch", threading.get_ident()))
            return ["model"]

        def probe(service, model):
            calls.append(("probe", threading.get_ident()))
            raise RuntimeError("probe failed")

        service = {"models": [{"name": "model", "is_default": True}]}
        request = types.SimpleNamespace(json=mock.AsyncMock(return_value={"service": service}))
        with mock.patch.object(module, "_fetch_model_names", side_effect=fetch), mock.patch.object(
            module, "_probe_chat_model", side_effect=probe
        ):
            response = await module.get_prompt_service_models(request)
            self.assertEqual(json.loads(response.body)["models"], ["model"])
            response = await module.test_prompt_service(request)
            self.assertEqual(json.loads(response.body)["warnings"], ["probe failed"])
        self.assertEqual([name for name, _ in calls], ["fetch", "fetch", "probe"])
        self.assertTrue(all(thread != main_thread for _, thread in calls))
