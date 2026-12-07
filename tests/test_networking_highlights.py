"""Fictional networking-highlight sources, edits and backup compatibility."""
from copy import deepcopy
import unittest
from unittest.mock import patch

from coach import CoachError
import studio


class NetworkingHighlightTests(unittest.TestCase):
    def setUp(self):
        guard = patch("coach.httpx.post", side_effect=AssertionError("No live calls"))
        guard.start()
        self.addCleanup(guard.stop)
        self.state = studio.new_state()
        for title, details in [
            ("Community library", "I wrote a guide for new library volunteers."),
            ("Museum visitor research", "I interviewed visitors about an exhibit prototype."),
            ("Team handover", "I organized a team handover and asked which steps were unclear.")
        ]:
            self.state = studio.save_experience(self.state, {"title": title, "details": details})
        self.first, self.second, self.third = self.state["experiences"]
        self.selection = {"source_id": self.first["id"] + ":details", "quote": self.first["details"]}
        self.payload = {"kind": "networking", "context": {"audience": "Product researchers", "setting": "Meetup"},
                        "selections": [self.selection], "include_highlights": True, "lens": "Product research"}
        self.base = {"title": "Introducing my work", "text": self.first["details"],
                     "story": self.first["details"], "questions": ["How do you learn what visitors need?"],
                     "evidence": [self.selection]}
        self.highlights = [self.highlight(self.second), self.highlight(self.third)]
        self.selected_catalog, self.library_catalog = studio._network_excerpt_catalogs(self.state, [self.selection])
        self.provider_highlights = [self.provider_highlight(self.second), self.provider_highlight(self.third)]
        self.response = {key: value for key, value in self.base.items() if key != "evidence"}
        self.response.update(evidence_ids=["s1"], highlights=self.provider_highlights)

    def highlight(self, experience):
        return {"experience_id": experience["id"], "angle": "A useful example of learning from other people.",
                "talking_points": [experience["details"]],
                "evidence": [{"source_id": experience["id"] + ":details", "quote": experience["details"]}]}

    def provider_highlight(self, experience):
        item = self.highlight(experience)
        item.pop("evidence")
        item["evidence_ids"] = [next(ref["id"] for ref in self.library_catalog
                                      if ref["experience_id"] == experience["id"] and ref["quote"] == experience["details"])]
        return item

    def draft(self, response=None, payload=None):
        with patch("studio._request_json", return_value=self.response if response is None else response) as call:
            result = studio.generate(self.state, self.payload if payload is None else payload, {})
            call.assert_called_once()
        return result

    def test_one_request_scans_all_saved_experiences_but_not_private_original_sources(self):
        self.state["experiences"][0].update(origin="document", evidence={"page": 1, "text": "PRIVATE_ORIGINAL_PDF_PASSAGE not saved as a summary."})
        before = deepcopy(self.state)
        with patch("studio._request_json", return_value=self.response) as call:
            result = studio.generate(self.state, self.payload, {})
        call.assert_called_once()
        sent = call.call_args.args[2]
        self.assertEqual(sent["selected_excerpts"], self.selected_catalog)
        self.assertEqual(sent["library_excerpts"], self.library_catalog)
        self.assertNotIn("selected_sources", sent)
        self.assertNotIn("library_sources", sent)
        self.assertEqual({item["experience_id"] for item in sent["library_experiences"]},
                         {item["id"] for item in self.state["experiences"]})
        self.assertEqual(sent["lens"], "Product research")
        self.assertNotIn("PRIVATE_ORIGINAL_PDF_PASSAGE", str(sent))
        self.assertEqual(call.call_args.kwargs["max_tokens"], 4000)
        self.assertEqual(result["pending"]["highlights"], self.highlights)
        self.assertEqual(self.state, before)
        self.assertEqual(studio.export_state(result)["library"]["networking"], [])

    def test_highlights_keep_exact_sources_from_experiences_outside_the_opening(self):
        checked = studio._network_highlights(self.highlights, self.state, required=True, check_numbers=True)
        self.assertEqual(checked, self.highlights)
        self.assertNotIn(self.first["id"], [item["experience_id"] for item in checked])
        bad_opening = dict(self.response, evidence_ids=self.provider_highlights[0]["evidence_ids"])
        with self.assertRaises(CoachError):
            self.draft(response=bad_opening)

    def test_unknown_duplicate_cross_experience_or_invented_sources_are_rejected(self):
        mutations = []
        value = deepcopy(self.provider_highlights); value[0]["experience_id"] = "missing-experience"; mutations.append(value)
        mutations.append([self.provider_highlights[0], self.provider_highlights[0]])
        value = deepcopy(self.provider_highlights); value[0]["evidence_ids"] = ["s1"]; mutations.append(value)
        value = deepcopy(self.provider_highlights); value[0]["evidence_ids"] = ["invented"]; mutations.append(value)
        value = deepcopy(self.provider_highlights); value[0]["talking_points"] = ["One", "Two", "Three"]; mutations.append(value)
        mutations.append([])
        for value in mutations:
            with self.subTest(value=value), self.assertRaises(CoachError):
                self.draft(response=dict(self.response, highlights=value))

    def test_catalog_preserves_all_fields_lines_and_exact_bounded_substrings(self):
        long_line = "A qualified contribution with customer interviews. " * 35
        state = studio.save_experience(studio.new_state(), {
            "title": "Research and development",
            "details": "I contributed—supporting the team, not leading it.\nTo confirm: ownership remains unspecified.\n" + long_line,
            "reflection": {"action": "I interviewed visitors.\nI recorded the findings.",
                           "learning": "I am considering product research; I have not chosen a role."}})
        selected, catalog = studio._network_excerpt_catalogs(state, [])
        self.assertEqual(selected, [])
        self.assertEqual(catalog, studio._network_excerpt_catalogs(state, [])[1])
        inputs = studio._inputs(state)
        self.assertEqual({ref["source_id"] for ref in catalog}, set(inputs))
        self.assertEqual(len({ref["id"] for ref in catalog}), len(catalog))
        self.assertTrue(all(ref["id"].startswith("e1p") and 0 < len(ref["quote"]) <= 1100 for ref in catalog))
        self.assertTrue(all(ref["quote"] in inputs[ref["source_id"]] for ref in catalog))
        for source_id, words in inputs.items():
            reconstructed = " ".join(ref["quote"] for ref in catalog if ref["source_id"] == source_id)
            self.assertEqual(" ".join(reconstructed.split()), " ".join(words.split()))
        self.assertIn("To confirm: ownership remains unspecified.", [ref["quote"] for ref in catalog])

    def test_evidence_labels_resolve_exactly_and_reject_duplicate_unknown_or_foreign_ids(self):
        label = self.provider_highlights[0]["evidence_ids"][0]
        resolved = studio._labeled_network_evidence([label], self.library_catalog, self.second["id"])
        self.assertEqual(resolved, self.highlights[0]["evidence"])
        self.assertEqual(studio._labeled_network_evidence(["s1"], self.selected_catalog), [self.selection])
        for labels, catalog, experience in [
            ([label, label], self.library_catalog, self.second["id"]),
            (["missing"], self.library_catalog, self.second["id"]),
            ([label], self.library_catalog, self.third["id"]),
            (["s1"], self.library_catalog, self.second["id"]),
            ([label], self.selected_catalog, None),
            ([{"id": label}], self.library_catalog, self.second["id"]),
        ]:
            with self.subTest(labels=labels), self.assertRaises(studio.StudioError):
                studio._labeled_network_evidence(labels, catalog, experience)

    def test_provider_cannot_supply_rewritten_quotes_in_labeled_response(self):
        value = deepcopy(self.response)
        value["highlights"][0]["evidence"] = self.highlights[0]["evidence"]
        with self.assertRaises(CoachError) as raised:
            self.draft(response=value)
        self.assertEqual(raised.exception.diagnostic_code, "highlights:highlight_shape")
        draft = self.draft()
        self.assertNotIn("evidence_ids", draft["pending"])
        self.assertTrue(all("evidence_ids" not in item for item in draft["pending"]["highlights"]))
        self.assertEqual(draft["pending"]["evidence"], [self.selection])

    def test_request_flag_and_lens_are_bounded_before_provider_call(self):
        for change in [{"include_highlights": "yes"}, {"lens": "x" * 201}, {"lens": ""}]:
            with self.subTest(change=change), self.assertRaises(studio.StudioError), patch("studio._request_json") as call:
                studio.generate(self.state, dict(self.payload, **change), {})
            call.assert_not_called()

    def test_numeric_only_failure_omits_whole_card_with_transient_count(self):
        response = deepcopy(self.response)
        rejected = "PRIVATE_REJECTED_WORDING: I interviewed 900 visitors."
        response["highlights"][0]["talking_points"] = [rejected]
        result = self.draft(response=response)
        self.assertEqual(result["pending"]["highlights"], self.highlights[1:])
        self.assertEqual(result["pending"]["omitted_highlight_count"], 1)
        self.assertIs(type(result["pending"]["omitted_highlight_count"]), int)
        self.assertNotIn(rejected, str(result))
        self.assertEqual(result["pending"]["text"], self.base["text"])
        self.assertEqual(studio.export_state(result)["library"]["networking"], [])
        kept = studio.review(result, {"decision": "keep", "omitted_highlight_count": 99})
        self.assertNotIn("omitted_highlight_count", kept["networking"][0])
        exported = studio.export_state(kept)
        self.assertNotIn("omitted_highlight_count", str(exported))
        self.assertNotIn(rejected, str(exported))
        self.assertEqual(studio.export_state(studio.restore_state(exported)), exported)

    def test_all_numeric_failures_return_specific_error_without_accepting_any_card(self):
        response = deepcopy(self.response)
        for item in response["highlights"]:
            item["talking_points"] = ["I led 900 researchers."]
        before = deepcopy(self.state)
        with self.assertLogs("studio", level="WARNING") as logged, self.assertRaises(CoachError) as raised:
            self.draft(response=response)
        self.assertEqual(raised.exception.diagnostic_code, "highlights:no_supported_highlights")
        self.assertIn("couldn’t keep any suggested experience cards", str(raised.exception))
        self.assertNotIn("900", str(raised.exception))
        self.assertNotIn("900", str(logged.output))
        self.assertEqual(self.state, before)

    def test_malformed_or_foreign_source_sibling_still_fails_before_numeric_filter(self):
        for change in ["shape", "foreign_source", "point_count"]:
            response = deepcopy(self.response)
            response["highlights"][0]["talking_points"] = ["I led 900 researchers."]
            if change == "shape":
                response["highlights"][1]["extra"] = "not allowed"
            elif change == "foreign_source":
                response["highlights"][1]["evidence_ids"] = self.provider_highlights[0]["evidence_ids"]
            else:
                response["highlights"][1]["talking_points"] = ["One", "Two", "Three"]
            with self.subTest(change=change), self.assertRaises(CoachError):
                self.draft(response=response)

    def test_omission_count_cannot_be_supplied_by_provider_or_restored(self):
        with self.assertRaises(CoachError) as raised:
            self.draft(response=dict(self.response, omitted_highlight_count=1))
        self.assertEqual(raised.exception.diagnostic_code, "format:shape")
        kept = studio.review(self.draft(), {"decision": "keep"})
        exported = studio.export_state(kept)
        exported["library"]["networking"][0]["omitted_highlight_count"] = 1
        with self.assertRaises(studio.StudioError):
            studio.restore_state(exported)

    def test_review_edits_keep_evidence_and_cards_can_be_removed_including_all(self):
        draft = self.draft()
        edit = deepcopy(self.highlights[:1])
        edit[0]["angle"] = "My edited angle."
        edit[0]["talking_points"] = ["My account of interviewing museum visitors."]
        kept = studio.review(draft, {"decision": "keep", "highlights": edit})
        self.assertEqual(kept["networking"][0]["highlights"], edit)
        self.assertEqual(kept["networking"][0]["authorship"], "user_edited")
        self.assertEqual(kept["networking"][0]["evidence_note"], studio.REVIEW_NOTE)
        empty = studio.review(draft, {"decision": "keep", "highlights": []})
        self.assertEqual(empty["networking"][0]["highlights"], [])
        self.assertEqual(studio.restore_state(studio.export_state(empty))["networking"], empty["networking"])
        changed_evidence = deepcopy(self.highlights)
        changed_evidence[0]["evidence"][0]["quote"] = "I interviewed visitors"
        with self.assertRaises(studio.StudioError):
            studio.review(draft, {"decision": "keep", "highlights": changed_evidence})
        with self.assertRaises(studio.StudioError):
            studio.review(draft, {"decision": "keep", "highlights": [self.highlight(self.first)]})

    def test_roundtrip_and_source_edits_invalidate_even_when_not_in_opening(self):
        kept = studio.review(self.draft(), {"decision": "keep"})
        before = studio.export_state(kept)
        self.assertEqual(studio.export_state(studio.restore_state(before)), before)
        changed = studio.save_experience(kept, {"id": self.second["id"], "title": self.second["title"],
                                                 "details": "I revised the exhibit questions."})
        self.assertEqual(changed["networking"][0]["status"], "needs_review")
        stale_export = studio.export_state(changed)
        self.assertEqual(studio.export_state(studio.restore_state(stale_export)), stale_export)
        promoted = deepcopy(stale_export)
        promoted["library"]["networking"][0]["status"] = "kept"
        with self.assertRaises(studio.StudioError):
            studio.restore_state(promoted)
        bad_id = deepcopy(stale_export)
        bad_id["library"]["networking"][0]["highlights"][0]["evidence"][0]["source_id"] = self.third["id"] + ":details"
        with self.assertRaises(studio.StudioError):
            studio.restore_state(bad_id)

    def test_legacy_exports_stay_exact_and_optional_fields_must_pair(self):
        payload = {key: value for key, value in self.payload.items() if key not in {"include_highlights", "lens"}}
        old = studio.review(self.draft(response=self.base, payload=payload), {"decision": "keep"})
        exported = studio.export_state(old)
        self.assertNotIn("lens", exported["library"]["networking"][0])
        self.assertNotIn("highlights", exported["library"]["networking"][0])
        self.assertEqual(studio.export_state(studio.restore_state(exported)), exported)
        for field, value in [("lens", "Product research"), ("highlights", self.highlights)]:
            modified = deepcopy(exported)
            modified["library"]["networking"][0][field] = value
            with self.assertRaises(studio.StudioError):
                studio.restore_state(modified)

    def test_validation_diagnostics_contain_fixed_codes_only(self):
        bad_quote = deepcopy(self.response)
        bad_quote["highlights"][0]["evidence_ids"] = ["PRIVATE_RESPONSE_SENTINEL"]
        cases = [
            (dict(self.response, extra="PRIVATE_RESPONSE_SENTINEL"), "format:shape"),
            (dict(self.response, text="x" * 1201), "text_bounds:text_bounds"),
            (dict(self.response, questions=[]), "questions:question_count"),
            (dict(self.response, evidence_ids=self.provider_highlights[0]["evidence_ids"]), "opening_evidence:evidence_labels"),
            (dict(self.response, story="I helped 999 volunteers."), "opening_numbers:unsupported_number"),
            (bad_quote, "highlights:evidence_labels"),
        ]
        for response, expected in cases:
            with self.subTest(expected=expected), self.assertLogs("studio", level="WARNING") as logged:
                with self.assertRaises(CoachError) as raised:
                    self.draft(response=response)
            self.assertEqual(raised.exception.diagnostic_code, expected)
            self.assertEqual(len(logged.output), 1)
            self.assertIn("code=" + expected, logged.output[0])
            self.assertNotIn("PRIVATE_RESPONSE_SENTINEL", logged.output[0])
            self.assertNotIn("PRIVATE_RESPONSE_SENTINEL", str(raised.exception))

    def test_sample_highlights_use_no_provider_and_roundtrip_without_personal_edits(self):
        state = studio.new_state("sample")
        first = state["experiences"][0]
        payload = dict(self.payload, selections=[{"source_id": first["id"] + ":details", "quote": first["details"]}])
        with patch("studio._request_json", side_effect=AssertionError("No model in sample")):
            draft = studio.generate(state, payload, {})
        self.assertEqual(len(draft["pending"]["highlights"]), 2)
        with self.assertRaises(studio.StudioError):
            studio.review(draft, {"decision": "keep", "highlights": []})
        kept = studio.review(draft, {"decision": "keep"})
        exported = studio.export_state(kept)
        self.assertEqual(studio.export_state(studio.restore_state(exported)), exported)


if __name__ == "__main__":
    unittest.main()
