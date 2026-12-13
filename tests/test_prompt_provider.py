import unittest

from test_prompt_camera_geometry import prompt_plus
from test_prompt_server import prompt_server


class EndpointTests(unittest.TestCase):
    def test_probe_and_generation_use_the_same_chat_endpoint(self):
        cases = {
            "": "",
            "https://example.test/v1": "https://example.test/v1/chat/completions",
            "https://example.test/v1/models/": "https://example.test/v1/chat/completions",
            "https://example.test/v1/completions": "https://example.test/v1/completions",
            "https://example.test/custom#": "https://example.test/custom",
            "https://example.test/v1/messages": "https://example.test/v1/messages",
            "'https://api.openai.com/'": "https://api.openai.com/v1/chat/completions",
            "https://api.openai.com.example.test": "https://api.openai.com.example.test/chat/completions",
        }
        for value, expected in cases.items():
            with self.subTest(value=value):
                self.assertEqual(prompt_plus._transport._endpoint_from_base_url(value), expected)
                self.assertEqual(prompt_server._chat_endpoint_from_base_url(value), expected)

    def test_model_listing_strips_the_chat_endpoint(self):
        for suffix in ("", "/models", "/chat/completions", "/completions"):
            self.assertEqual(
                prompt_server._models_endpoint_from_base_url("https://example.test/v1" + suffix),
                "https://example.test/v1/models",
            )

    def test_key_cleanup_is_shared(self):
        self.assertIs(prompt_plus._transport._clean_key, prompt_server._clean_key)
        self.assertEqual(prompt_plus._transport._clean_key(' "key\r\n\t" '), "key")
