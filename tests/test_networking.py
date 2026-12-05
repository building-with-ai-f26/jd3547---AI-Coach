"""Canvas/networking boundaries with fictional inputs and no model calls."""
from copy import deepcopy
from io import BytesIO
import json
import unittest
from unittest.mock import Mock, patch

from app import create_app
from coach import CoachError, LiveCoach, validate_experiences, _request_json
import studio


class NetworkingTests(unittest.TestCase):
    def setUp(self):
        network = patch("coach.httpx.post", side_effect=AssertionError("No live calls"))
        network.start()
        self.addCleanup(network.stop)
        self.state = studio.save_experience(studio.new_state(), {
            "title": "Community library — volunteer",
            "details": "I wrote a guide for library volunteers. I also organized a book shelf."})
        self.identifier = self.state["experiences"][0]["id"]
        self.selection = {"source_id": self.identifier + ":details", "quote": "I wrote a guide for library volunteers."}
        self.payload = {"kind": "networking", "context": {"audience": "Community organizers", "setting": "Meetup", "purpose": "Explore volunteer work"},
                        "selections": [self.selection]}
        self.response = {"title": "Helping library volunteers", "text": "I wrote a guide for library volunteers.",
                         "story": "At the library, I wrote a guide for volunteers.",
                         "questions": ["What helps volunteers get started?"], "evidence": [self.selection]}

    def draft(self, state=None, payload=None, response=None):
        with patch("studio._request_json", return_value=self.response if response is None else response) as call:
            result = studio.generate(self.state if state is None else state, self.payload if payload is None else payload, {})
            call.assert_called_once()
        return result

    def test_selected_facts_only_without_core_origin_or_deep_reflection(self):
        state = studio.save_experience(self.state, {"title": "Other role", "details": "UNSELECTED_PRIVATE_MATERIAL for another role."})
        with patch("studio._request_json", return_value=self.response) as call:
            draft = studio.generate(state, self.payload, {})
        sent = call.call_args.args[2]
        self.assertEqual(sent["selected_sources"], [self.selection])
        self.assertIsNone(sent["kept_core"])
        self.assertNotIn("UNSELECTED_PRIVATE", str(sent))
        self.assertNotIn("book shelf", str(sent))
        self.assertEqual(draft["pending"]["kind"], "networking")
        self.assertEqual(draft["pending"]["context"], self.payload["context"])
        self.assertEqual(draft["networking"], [])
        self.assertEqual(studio.export_state(draft)["library"]["networking"], [])

    def test_selection_ids_quotes_duplicates_and_per_experience_cap(self):
        invalid = [[], [dict(self.selection, source_id="invented:details")],
                   [dict(self.selection, quote="I ran the library.")], [dict(self.selection, quote="I wrote")],
                   [self.selection, self.selection], [self.selection] * 13]
        same_source = ["I wrote a guide", "wrote a guide for", "a guide for library", "guide for library volunteers."]
        invalid.append([dict(self.selection, quote=quote) for quote in same_source])
        for selections in invalid:
            with self.subTest(selections=selections), self.assertRaises(studio.StudioError), patch("studio._request_json") as call:
                studio.generate(self.state, dict(self.payload, selections=selections), {})
                call.assert_not_called()

    def test_generated_quotes_must_be_inside_one_selected_passage(self):
        invalid = [dict(self.response, evidence=[dict(self.selection, quote="I also organized a book shelf.")]),
                   dict(self.response, story="I led 50 volunteers."),
                   dict(self.response, questions=["Question"] * 4),
                   dict(self.response, text="x" * 1201),
                   dict(self.response, evidence=[]), dict(self.response, extra="no")]
        for response in invalid:
            with self.subTest(response=response), self.assertRaises(CoachError):
                self.draft(response=response)
        # Two selected snippets sharing an ID must not manufacture a new quote.
        payload = dict(self.payload, selections=[dict(self.selection, quote="I wrote a guide"), dict(self.selection, quote="I also organized a book shelf.")])
        response = dict(self.response, evidence=[dict(self.selection, quote="I wrote a guide\nI also organized a book shelf.")])
        with self.assertRaises(CoachError):
            self.draft(payload=payload, response=response)

    def test_review_edit_omit_limits_and_source_invalidation(self):
        draft = self.draft()
        self.assertEqual(studio.review(draft, {"decision": "omit"})["networking"], [])
        with self.assertRaises(studio.StudioError):
            studio.review(draft, {"decision": "keep", "questions": []})
        kept = studio.review(draft, {"decision": "keep", "story": "My own account of helping at the library.",
                                    "questions": ["How did you start volunteering?"]})
        brief = kept["networking"][0]
        self.assertEqual(brief["authorship"], "user_edited")
        self.assertEqual(brief["selections"], [self.selection])
        self.assertEqual(studio.restore_state(studio.export_state(kept))["networking"], kept["networking"])
        changed = studio.save_experience(kept, {"id": self.identifier, "title": "Library role", "details": "I revised the volunteer guide."})
        self.assertEqual(changed["networking"][0]["status"], "needs_review")
        self.assertEqual(studio.restore_state(studio.export_state(changed))["networking"], changed["networking"])
        self.assertEqual(studio.save_core(kept, {"text": "My revised career direction."})["networking"][0]["status"], "needs_review")

    def test_invalidation_includes_selected_but_uncited_experience(self):
        state = studio.save_experience(self.state, {"title": "Event helper", "details": "I helped visitors find the right room."})
        second = state["experiences"][1]
        payload = dict(self.payload, selections=[self.selection, {"source_id": second["id"] + ":details", "quote": second["details"]}])
        kept = studio.review(self.draft(state, payload), {"decision": "keep"})
        changed = studio.save_experience(kept, {"id": second["id"], "title": second["title"], "details": "I helped visitors at a different event."})
        self.assertEqual(changed["networking"][0]["status"], "needs_review")

    def test_old_export_compatibility_and_networking_restore_validation(self):
        old = studio.export_state(self.state)
        del old["library"]["networking"]
        self.assertEqual(studio.restore_state(old)["networking"], [])
        exported = studio.export_state(studio.review(self.draft(), {"decision": "keep"}))
        mutations = []
        p = deepcopy(exported); p["library"]["networking"][0]["selections"][0]["quote"] = "Not my saved words"; mutations.append(p)
        p = deepcopy(exported); p["library"]["networking"][0]["experience_id"] = self.identifier; mutations.append(p)
        p = deepcopy(exported); p["library"]["networking"][0]["questions"] = "not a list"; mutations.append(p)
        p = deepcopy(exported); p["library"]["networking"][0]["status"] = "draft"; mutations.append(p)
        for payload in mutations:
            with self.subTest(payload=payload), self.assertRaises(studio.StudioError):
                studio.restore_state(payload)

    def test_sample_networking_roundtrip_and_no_personal_edits(self):
        state = studio.new_state("sample")
        experience = state["experiences"][0]
        payload = dict(self.payload, selections=[{"source_id": experience["id"] + ":details", "quote": experience["details"]}])
        with patch("studio._request_json", side_effect=AssertionError("Sample must not call AI")):
            draft = studio.generate(state, payload, {})
        with self.assertRaises(studio.StudioError):
            studio.review(draft, {"decision": "keep", "story": "My own story."})
        kept = studio.review(draft, {"decision": "keep"})
        self.assertEqual(studio.restore_state(studio.export_state(kept))["networking"], kept["networking"])


def fictional_entries(count):
    cards = [{"title": "Community role " + str(i), "details": f"I helped volunteer group {i} prepare its event.",
              "evidence": {"page": 1, "text": f"I helped volunteer group {i} prepare its event."}} for i in range(count)]
    return cards, [{"page": 1, "text": "\n".join(card["details"] for card in cards)}]


class LargerCanvasTests(unittest.TestCase):
    def test_fifteen_separate_entries_review_and_restore_with_legacy_limit(self):
        cards, pages = fictional_entries(15)
        with self.assertRaises(CoachError):
            validate_experiences({"experiences": cards}, pages)
        validated = validate_experiences({"experiences": cards}, pages, max_cards=24)
        state = studio.set_import_candidates(studio.new_state(), validated, "fictional.pdf")
        self.assertEqual(state["experiences"], [])
        state = studio.review_import(state, [dict(id=card["id"], include=True, title=card["title"], details=card["details"])
                                             for card in state["import_review"]])
        self.assertEqual(len(state["experiences"]), 15)
        self.assertEqual(studio.restore_state(studio.export_state(state))["experiences"], state["experiences"])
        for i in range(9):
            state = studio.save_experience(state, {"title": f"Additional role {i}", "details": "I helped at another event."})
        with self.assertRaises(studio.StudioError):
            studio.save_experience(state, {"title": "Too many", "details": "This would exceed the bounded canvas."})

    def test_studio_extractor_single_bounded_call_and_original_default(self):
        cards, pages = fictional_entries(15)
        with patch("coach._request_json", return_value={"experiences": cards}) as call:
            self.assertEqual(len(LiveCoach().extract_experiences(pages, {}, max_cards=24)), 15)
        call.assert_called_once()
        self.assertEqual(call.call_args.kwargs["max_tokens"], 9600)
        self.assertIn("Keep individual résumé entries separate", call.call_args.args[1])
        with patch("coach._request_json", return_value={"experiences": cards[:2]}) as call:
            LiveCoach().extract_experiences(pages, {})
        self.assertEqual(call.call_args.kwargs["max_tokens"], 1600)

    def test_large_valid_extraction_response_has_a_bounded_studio_allowance(self):
        cards = []
        for i in range(24):
            detail = f"I helped volunteer group {i} organize an event. " + "We prepared the room. " * 22
            cards.append({"title": f"Community role {i}", "details": detail,
                          "evidence": {"page": 1, "text": detail}})
        content = json.dumps({"experiences": cards})
        self.assertGreater(len(content), 20000)
        pages = [{"page": 1, "text": "\n".join(card["details"] for card in cards)}]
        reply = Mock(status_code=200)
        reply.json.return_value = {"choices": [{"finish_reason": "stop", "message": {"content": content}}]}
        settings = {"OPENROUTER_API_KEY": "fictional-key", "OPENROUTER_MODEL": "fictional-model"}
        with patch("coach.httpx.post", return_value=reply) as call:
            self.assertEqual(len(LiveCoach().extract_experiences(pages, settings, max_cards=24)), 24)
            call.assert_called_once()
            with self.assertRaises(CoachError):
                _request_json(settings, "fictional", {}, max_tokens=1600)
            reply.json.return_value["choices"][0]["message"]["content"] = " " * 60001
            with self.assertRaises(CoachError):
                LiveCoach().extract_experiences(pages, settings, max_cards=24)

    def test_route_import_uses_new_limit_and_networking_uses_version_guard(self):
        app = create_app({"TESTING": True, "PRODUCTION": False, "RENDER_PROXY": False,
                          "TRUSTED_HOSTS": ["localhost"], "RATE_LIMIT_ENABLED": False,
                          "OPENROUTER_API_KEY": "fictional-test-key", "OPENROUTER_MODEL": "test/model",
                          "BODY_OF_WORK_SOURCE_PATH": "/nonexistent"})
        client = app.test_client()
        headers = {"X-Coach-Request": "1", "Origin": "http://localhost"}
        self.assertEqual(client.get("/api/studio/config").json["max_experiences"], 24)
        state = client.post("/api/studio/start", json={"version": 0, "mode": "live"}, headers=headers).json
        cards, pages = fictional_entries(15)
        with patch("app.extract_pdf", return_value=pages), patch("coach.LiveCoach.extract_experiences", return_value=cards) as extract:
            uploaded = client.post("/api/studio/documents", data={"version": str(state["version"]),
                                   "file": (BytesIO(b"%PDF-fictional"), "fictional.pdf")}, headers=headers,
                                   content_type="multipart/form-data")
        self.assertEqual(uploaded.status_code, 200, uploaded.json)
        self.assertEqual(extract.call_args.kwargs["max_cards"], 24)
        state = uploaded.json
        state = client.post("/api/studio/documents/review", json={"version": state["version"], "cards": [
            dict(id=card["id"], include=True, title=card["title"], details=card["details"]) for card in state["import_review"]]}, headers=headers).json
        self.assertEqual(len(state["experiences"]), 15)
        selected = {"source_id": state["experiences"][0]["id"] + ":details", "quote": cards[0]["details"]}
        payload = {"version": state["version"], "kind": "networking", "context": {"audience": "Community organizers"}, "selections": [selected]}
        with patch("studio._request_json", return_value={"title": "An event", "text": selected["quote"],
                   "story": selected["quote"], "questions": ["What do you work on?"], "evidence": [selected]}):
            draft = client.post("/api/studio/generate", json=payload, headers=headers)
        self.assertEqual(draft.status_code, 200, draft.json)
        stale = client.post("/api/studio/review", json={"version": state["version"], "decision": "keep"}, headers=headers)
        self.assertEqual(stale.status_code, 409)
        kept = client.post("/api/studio/review", json={"version": draft.json["version"], "decision": "keep"}, headers=headers)
        self.assertEqual(kept.status_code, 200, kept.json)
        self.assertEqual(len(kept.json["networking"]), 1)

    def test_unicode_review_and_selection_payloads_fit_narrow_route_bounds(self):
        app = create_app({"TESTING": True, "PRODUCTION": False, "RENDER_PROXY": False,
                          "TRUSTED_HOSTS": ["localhost"], "RATE_LIMIT_ENABLED": False,
                          "OPENROUTER_API_KEY": "fictional-test-key", "OPENROUTER_MODEL": "test/model",
                          "BODY_OF_WORK_SOURCE_PATH": "/nonexistent"})
        client = app.test_client()
        headers = {"X-Coach-Request": "1", "Origin": "http://localhost"}
        client.get("/api/studio/config")
        state = client.post("/api/studio/start", json={"version": 0, "mode": "live"}, headers=headers).json
        cards = []
        for i in range(24):
            detail = f"I helped group {i} " + "🧭" * 570
            cards.append({"title": f"Community role {i}", "details": detail,
                          "evidence": {"page": 1, "text": detail}})
        with patch("app.extract_pdf", return_value=[{"page": 1, "text": "Fictional input"}]), patch("coach.LiveCoach.extract_experiences", return_value=cards):
            state = client.post("/api/studio/documents", data={"version": str(state["version"]),
                                "file": (BytesIO(b"%PDF-fictional"), "fictional.pdf")}, headers=headers,
                                content_type="multipart/form-data").json
        review = {"version": state["version"], "cards": [dict(id=card["id"], include=True, title=card["title"], details=card["details"])
                                                          for card in state["import_review"]]}
        body = json.dumps(review, ensure_ascii=False).encode("utf-8")
        self.assertGreater(len(body), 40000)
        reviewed = client.post("/api/studio/documents/review", data=body, content_type="application/json", headers=headers)
        self.assertEqual(reviewed.status_code, 200, reviewed.json)
        state = reviewed.json
        selected = [{"source_id": item["id"] + ":details", "quote": item["details"]} for item in state["experiences"][:12]]
        payload = {"version": state["version"], "kind": "networking", "context": {"audience": "Community organizers"}, "selections": selected}
        # Escaped Unicode is valid JSON too, so its bounded envelope also fits.
        self.assertGreater(len(json.dumps(payload)), 40000)
        with patch("studio._request_json", return_value={"title": "An event", "text": selected[0]["quote"],
                   "story": selected[0]["quote"], "questions": ["What do you work on?"], "evidence": selected[:1]}):
            generated = client.post("/api/studio/generate", json=payload, headers=headers)
        self.assertEqual(generated.status_code, 200, generated.json)
        oversized = client.post("/api/studio/generate", data=" " * 262145, content_type="application/json", headers=headers)
        self.assertEqual(oversized.status_code, 413)


if __name__ == "__main__":
    unittest.main()
