"""Private résumé downloads and print views; fictional data, no provider calls."""
import unittest
from unittest.mock import patch

from app import create_app

HEADERS = {"X-Coach-Request": "1", "Origin": "http://localhost"}


class ResumeExportTests(unittest.TestCase):
    def setUp(self):
        network = patch("coach.httpx.post", side_effect=AssertionError("No paid calls in tests"))
        network.start()
        self.addCleanup(network.stop)
        self.app = create_app({"TESTING": True, "PRODUCTION": False, "RENDER_PROXY": False,
                               "TRUSTED_HOSTS": ["localhost"], "RATE_LIMIT_ENABLED": False,
                               "OPENROUTER_API_KEY": "test-key", "OPENROUTER_MODEL": "test/model",
                               "BODY_OF_WORK_SOURCE_PATH": "/nonexistent/guide.json"})
        self.client = self.app.test_client()
        self.client.get("/api/studio/config")
        self.state = self.post("start", {"version": 0, "mode": "live"}).json
        self.state = self.post("experience", {"version": self.state["version"],
                              "title": "Library volunteer", "details": "I wrote a volunteer guide."}).json
        self.experience = self.state["experiences"][0]

    def post(self, path, data):
        return self.client.post("/api/studio/" + path, json=data, headers=HEADERS)

    def draft(self):
        answer = {"title": "Industry résumé", "text": "EXPERIENCE\nLibrary volunteer\n- Wrote a volunteer guide.",
                  "evidence": [{"source_id": self.experience["id"] + ":details",
                                "quote": "I wrote a volunteer guide."}]}
        with patch("studio._request_json", return_value=answer):
            response = self.post("generate", {"version": self.state["version"], "kind": "resume",
                                 "profile": "industry", "target": "Product support",
                                 "experience_ids": [self.experience["id"]]})
        self.assertEqual(response.status_code, 200, response.json)
        self.state = response.json
        return self.state["pending"]["id"]

    def keep(self, text=None):
        data = {"version": self.state["version"], "decision": "keep"}
        if text is not None:
            data["text"] = text
        response = self.post("review", data)
        self.assertEqual(response.status_code, 200, response.json)
        self.state = response.json

    def test_only_kept_session_owned_documents_can_download_or_print(self):
        identifier = self.draft()
        base = "/api/studio/resumes/" + identifier
        self.assertEqual(self.client.get(base + "/download").status_code, 409)
        self.assertEqual(self.client.get(base + "/print").status_code, 409)
        self.keep()
        response = self.client.get(base + "/download?format=txt")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.mimetype, "text/plain")
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertIn('filename="industry-resume.txt"', response.headers["Content-Disposition"])
        self.assertIn("Library volunteer", response.text)
        self.assertEqual(self.app.test_client().get(base + "/download").status_code, 409)
        self.assertEqual(self.client.get(base + "/download?format=html").status_code, 400)
        self.state = self.post("experience", {"version": self.state["version"], "id": self.experience["id"],
                              "title": "Library volunteer", "details": "I revised the guide with volunteers."}).json
        self.assertEqual(self.state["resumes"][0]["status"], "needs_review")
        self.assertEqual(self.client.get(base + "/download").status_code, 409)
        self.assertEqual(self.client.get(base + "/print").status_code, 409)

    def test_print_escapes_reviewed_text_and_has_no_analytics(self):
        identifier = self.draft()
        self.keep('<script>alert("private")</script>\nEXPERIENCE\nWrote a guide.')
        response = self.client.get("/api/studio/resumes/" + identifier + "/print")
        self.assertEqual(response.status_code, 200)
        self.assertIn("&lt;script&gt;", response.text)
        self.assertNotIn('<script>alert', response.text)
        self.assertNotIn('/analytics/', response.text)
        self.assertNotIn('posthog', response.text)
        self.assertIn('data-analytics-private', response.text)
        self.assertNotIn('unsafe-inline', response.headers["Content-Security-Policy"])

    def test_review_accepts_bounded_unicode_document_without_large_body_failure(self):
        self.draft()
        self.keep("🧪" * 9000)
        self.assertEqual(len(self.state["resumes"][0]["text"]), 9000)


if __name__ == "__main__":
    unittest.main()
