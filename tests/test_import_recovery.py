"""Fictional PDF import recovery through parsing, review, and export."""
from copy import deepcopy
from io import BytesIO
import unittest
from unittest.mock import patch

from app import create_app
from test_documents import make_pdf


HEADERS = {"X-Coach-Request": "1", "Origin": "http://localhost"}
QUOTE = "Created an onboarding guide for new library volunteers."
OTHER = "Organized weekly community garden meetings."
CARDS = [
    {"title": "Library coordinator, 2021", "details": "Created a guide for 50 volunteers.",
     "evidence": {"page": 1, "text": QUOTE}},
    {"title": "Community garden", "details": OTHER, "evidence": {"page": 1, "text": OTHER}},
]


class ImportRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.network = patch("coach.httpx.post", side_effect=AssertionError("No paid calls"))
        self.network.start()
        self.addCleanup(self.network.stop)
        self.app = create_app({"TESTING": True, "PRODUCTION": False, "RENDER_PROXY": False,
                               "TRUSTED_HOSTS": ["localhost"], "RATE_LIMIT_ENABLED": False,
                               "OPENROUTER_API_KEY": "fictional-test-key", "OPENROUTER_MODEL": "test/model",
                               "BODY_OF_WORK_SOURCE_PATH": "/nonexistent/private-guide.json"})
        self.client = self.app.test_client()
        self.client.get("/api/studio/config")
        version = self.client.get("/api/studio/state").json["current_version"]
        self.state = self.client.post("/api/studio/start", json={"version": version, "mode": "live"}, headers=HEADERS).json

    def upload(self, cards):
        pdf = make_pdf(["FICTIONAL CV\nLibrary coordinator, 2021\n" + QUOTE + "\n" + OTHER])
        with patch("coach._request_json", return_value={"experiences": cards}) as call:
            response = self.client.post("/api/studio/documents", data={"version": str(self.state["version"]),
                "file": (BytesIO(pdf), "fictional.pdf")}, content_type="multipart/form-data", headers=HEADERS)
            call.assert_called_once()
        return response

    def test_mismatched_summary_reaches_review_without_losing_other_entry(self):
        response = self.upload(deepcopy(CARDS))
        self.assertEqual(response.status_code, 200, response.json)
        self.assertEqual(response.json["experiences"], [])
        first, second = response.json["import_review"]
        self.assertTrue(first["source_fallback"])
        self.assertEqual(first["details"], QUOTE)
        self.assertNotIn("2021", first["title"])
        self.assertNotIn("50", first["details"])
        self.assertEqual(first["evidence"], CARDS[0]["evidence"])
        self.assertEqual(second["details"], OTHER)
        self.assertFalse(second.get("source_fallback", False))
        # Nothing from the import is accepted or exported until reviewed.
        self.assertEqual(self.client.get("/api/studio/export").json["library"]["experiences"], [])
        cards = [dict(id=item["id"], include=index == 1, title=item["title"], details=item["details"])
                 for index, item in enumerate(response.json["import_review"])]
        reviewed = self.client.post("/api/studio/documents/review", json={"version": response.json["version"], "cards": cards}, headers=HEADERS)
        self.assertEqual(reviewed.status_code, 200, reviewed.json)
        self.assertEqual(len(reviewed.json["experiences"]), 1)
        self.assertEqual(reviewed.json["experiences"][0]["details"], OTHER)

    def test_recovered_source_can_be_renamed_and_explicitly_kept(self):
        response = self.upload([deepcopy(CARDS[0])])
        self.assertEqual(response.status_code, 200, response.json)
        candidate = response.json["import_review"][0]
        reviewed = self.client.post("/api/studio/documents/review", json={"version": response.json["version"], "cards": [
            dict(id=candidate["id"], include=True, title="Library volunteering", details=candidate["details"])]}, headers=HEADERS)
        self.assertEqual(reviewed.status_code, 200, reviewed.json)
        experience = reviewed.json["experiences"][0]
        self.assertTrue(experience["user_edited"])
        self.assertEqual(experience["evidence"], CARDS[0]["evidence"])
        self.assertNotIn("source_fallback", experience)
        self.assertEqual(self.client.get("/api/studio/export").json["library"]["experiences"], [experience])

    def test_unmatched_quote_remains_rejected_and_does_not_alter_library(self):
        cards = deepcopy(CARDS)
        cards[0]["evidence"]["text"] = "Invented achievement with 50 volunteers."
        response = self.upload(cards)
        self.assertEqual(response.status_code, 502)
        current = self.client.get("/api/studio/state").json["state"]
        self.assertEqual(current["experiences"], [])
        self.assertEqual(current["import_review"], [])


if __name__ == "__main__":
    unittest.main()
