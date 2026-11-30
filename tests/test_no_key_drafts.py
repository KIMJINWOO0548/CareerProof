import json
import unittest
from unittest.mock import patch

from backend.drafts import DraftError, ollama_models, prepare_external_prompt


class NoKeyDraftTests(unittest.TestCase):
    def test_prompt_masks_private_text_and_only_shares_drafting_materials(self):
        request = {
            "question": "김테스트 님은 지원 경험을 소개해 주세요.",
            "facts": [
                {
                    "id": "private-internal-id",
                    "text": "김테스트는 검증 12건을 끝냈습니다. 연락처는 test@example.org입니다.",
                }
            ],
            "documentKind": "self_intro",
            "charLimit": 900,
            "redactTerms": ["김테스트"],
        }
        prompt = prepare_external_prompt(request)["prompt"]
        self.assertNotIn("김테스트", prompt)
        self.assertNotIn("test@example.org", prompt)
        self.assertNotIn("private-internal-id", prompt)
        self.assertIn("검증 12건", prompt)
        self.assertIn("900", prompt)
        self.assertIn("본문만", prompt)

        with self.assertRaises(DraftError):
            prepare_external_prompt(
                {**request, "previousText": "공유하지 않을 이전 초안"}
            )

    def test_discovery_uses_read_only_local_api_and_filters_cloud_aliases(self):
        models = [
            {"model": "qwen3:8b", "size": 123},
            {"name": "gemma3:4b", "size": 456},
            {"name": "qwen3:8b", "size": 123},
            {"name": "cloud-tag", "size": 321},
            {"name": "managed", "remote_host": "https://example.invalid", "size": 32},
            {"name": "managed-alias", "size": 0},
            {"name": "../bad space"},
        ]
        with patch("backend.drafts.http.client.HTTPConnection") as factory:
            connection = factory.return_value
            response = connection.getresponse.return_value
            response.status = 200
            response.read.return_value = json.dumps({"models": models}).encode()
            self.assertEqual(ollama_models(), {"models": ["gemma3:4b", "qwen3:8b"]})
            self.assertEqual(factory.call_args.args[1], 11434)
            self.assertEqual(factory.call_args.kwargs["timeout"], 3)
            self.assertEqual(
                connection.request.call_args.args[:3], ("GET", "/api/tags", None)
            )
            connection.close.assert_called_once()

    def test_invalid_model_listing_is_reported(self):
        with patch("backend.drafts.request_json", return_value={"models": "bad"}):
            with self.assertRaises(DraftError) as error:
                ollama_models()
            self.assertEqual(error.exception.status, 502)
