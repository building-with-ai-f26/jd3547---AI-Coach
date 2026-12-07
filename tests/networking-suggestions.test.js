/* Run with node tests/networking-suggestions.test.js. Fictional data; no network. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { suggestDetails, partitionDetails, inferLens, libraryHighlights } = require("../static/networking-suggestions.js");
let passed = 0;
function test(name, run) { run(); passed += 1; console.log("ok - " + name); }
function detail(id, quote, title = "Experience", label = "Experience") {
  return Object.freeze({ source_id: id + ":details", quote, title, label });
}
const clinical = detail("clinic", "Observed orthopedic surgery and discussed patient recovery with the clinical team.", "Orthopedic rotation");
const product = detail("design", "Interviewed customers to test a medical device prototype and refine the product.", "Device design");
const finance = detail("finance", "Built a market model and investment memo for a venture fund.", "Business project");
const fixtures = Object.freeze([clinical, product, finance]);

test("audience context changes the first suggested evidence", () => {
  assert.strictEqual(suggestDetails(fixtures, "Orthopedic surgeons at a conference")[0], clinical);
  assert.strictEqual(suggestDetails(fixtures, "Medtech product leaders; customer discovery")[0], product);
  assert.strictEqual(suggestDetails(fixtures, "Business investors at a venture networking event")[0], finance);
});
test("exact input objects, punctuation, and source references survive unchanged", () => {
  const input = [detail("example", "I may pursue clinical research — outcomes remain unknown.", "Clinical interest")];
  const before = JSON.stringify(input), result = suggestDetails(input, "clinical research");
  assert.strictEqual(result[0], input[0]);
  assert.equal(JSON.stringify(input), before);
  assert.equal(result[0].quote, "I may pursue clinical research — outcomes remain unknown.");
});
test("diversifies over three relevant experiences, at most six details and three per experience", () => {
  const input = [];
  for (let experience = 0; experience < 5; experience += 1) {
    for (let number = 0; number < 5; number += 1) input.push(detail("experience" + experience, `Product prototype design contribution ${number}.`));
  }
  const result = suggestDetails(input, "product design");
  assert.equal(result.length, 6);
  const counts = {};
  result.forEach(item => { const id = item.source_id.split(":")[0]; counts[id] = (counts[id] || 0) + 1; assert.ok(input.includes(item)); });
  assert.equal(Object.keys(counts).length, 3);
  assert.ok(Object.values(counts).every(count => count <= 3));
  assert.equal(suggestDetails(input.slice(0, 5), "product design").length, 3);
});
test("bookkeeping cannot crowd out concrete detail", () => {
  const input = [
    detail("meta", "Source: orthopedic clinical medical hospital surgery file.pdf", "Clinical rotation"),
    detail("dates", "Dates as listed: clinical medical rotation 2024", "Clinical rotation"),
    detail("confirm", "To confirm: orthopedic clinical surgery dates", "Clinical rotation"),
    clinical
  ];
  assert.deepEqual(suggestDetails(input, "orthopedic clinical medical hospital surgery"), [clinical]);
});
test("review notes alone never become suggested talking points", () => {
  const uncertain = detail("pending", "To confirm: dates and clinical responsibilities are not verified.");
  assert.deepEqual(suggestDetails([uncertain], "clinical medicine"), []);
  assert.equal(uncertain.quote, "To confirm: dates and clinical responsibilities are not verified.");
});
test("mixed imported details separate talking points from whole review-note lines", () => {
  const statement = "Supported a team developing a device prototype.";
  const item = Object.freeze({ id: "device", details: [
    statement,
    "Dates as listed in CV: May 2022 - Present.",
    "To confirm: Confirm personal ownership. Grant amount, funder, and recipient are unstated.",
    "Present requires confirmation."
  ].join("\n"), reflection: Object.freeze({ action: "Mapped from CV for review:\nInterviewed users about an unmet clinical need." }) });
  const before = JSON.stringify(item);
  const result = partitionDetails(item, { action: "Your contribution" });
  assert.deepEqual(result.points.map(point => point.quote), [statement, "Interviewed users about an unmet clinical need."]);
  assert.equal(result.notes.length, 4);
  assert.equal(result.notes[1].quote, "To confirm: Confirm personal ownership. Grant amount, funder, and recipient are unstated.");
  assert.equal(result.points[1].source_id, "device:action");
  assert.equal(result.points[1].label, "Your contribution");
  assert.equal(JSON.stringify(item), before);
});
test("substantive uncertainty remains attached to its claim and can be selected", () => {
  const quote = "Supported a preclinical study. The team's grant supported the work; my responsibility for the award is unspecified.";
  const result = partitionDetails({ id: "study", details: quote });
  assert.deepEqual(result.notes, []);
  assert.equal(result.points.length, 1);
  assert.equal(result.points[0].quote, quote);
  assert.strictEqual(suggestDetails(result.points, "clinical research")[0], result.points[0]);
});
test("standalone bookkeeping is separated without removing ordinary reflection", () => {
  const notes = [
    "Grant amount, funder, award recipient, and individual contribution are unstated.",
    "Regulatory exploration does not establish approval, and early commercialization efforts do not establish a launched product."
  ];
  const reflection = "I learned to confirm assumptions before designing a product.";
  const result = partitionDetails({ id: "example", details: notes.join("\n"), reflection: { learning: reflection } }, { learning: "What it meant to you" });
  assert.deepEqual(result.notes.map(item => item.quote), notes);
  assert.deepEqual(result.points.map(item => item.quote), [reflection]);
  assert.deepEqual(suggestDetails(notes.map(quote => detail("example", quote)), "product regulatory grant"), []);
});
test("duplicate source wording is shown once without mutating either saved field", () => {
  const quote = "Interviewed users about an unmet clinical need.";
  const item = Object.freeze({ id: "a", details: quote, reflection: Object.freeze({ action: quote }) });
  const before = JSON.stringify(item), result = partitionDetails(item, { action: "Your contribution" });
  assert.equal(result.points.length, 1);
  assert.equal(result.points[0].source_id, "a:details");
  assert.equal(result.points[0].quote, quote);
  assert.equal(JSON.stringify(item), before);
});
test("long source lines remain bounded exact substrings and note continuations stay notes", () => {
  const value = "Documented prototype testing with users. ".repeat(80);
  const result = partitionDetails({ id: "long", details: value });
  assert.ok(result.points.length > 1);
  [...result.points, ...result.notes].forEach(item => { assert.ok(item.quote.length <= 1100); assert.ok(value.includes(item.quote)); });
  const note = "To confirm: " + value;
  const excluded = partitionDetails({ id: "long", details: note });
  assert.equal(excluded.points.length, 0);
  assert.ok(excluded.notes.length > 1);
  excluded.notes.forEach(item => assert.ok(note.includes(item.quote)));
});
test("generic conference and learning language does not dominate relevance", () => {
  const generic = detail("generic", "I want to learn at conferences and meet people in professional roles and networking opportunities.");
  assert.strictEqual(suggestDetails([generic, product], "Learn about product work at a networking conference")[0], product);
});
test("no-match fallback is limited, diverse, stable, and never empty for valid input", () => {
  const input = [detail("a", "Organized a neighborhood clean-up."), detail("a", "Prepared a volunteer rota."), detail("b", "Catalogued a local art collection."), detail("c", "Helped a community garden."), detail("d", "Translated a brochure.")];
  const result = suggestDetails(input, "astronomy");
  assert.deepEqual(result, [input[0], input[2], input[3]]);
  assert.deepEqual(suggestDetails(input, "astronomy"), result);
  assert.deepEqual(suggestDetails(input, "conference learn roles"), result);
  assert.deepEqual(suggestDetails([input[0]], ""), [input[0]]);
});
test("invalid entries and repeated source quotes are omitted without mutating input", () => {
  const input = Object.freeze([null, {}, { source_id: ":details", quote: "Invalid" }, { source_id: "a:details", quote: " " }, clinical, clinical]);
  assert.deepEqual(suggestDetails(input, "medicine"), [clinical]);
  assert.deepEqual(suggestDetails([], "medicine"), []);
});
test("audience lens inference prioritizes explicit medtech over general medicine", () => {
  assert.equal(inferLens("Medical professionals and medtech product leaders"), "Medtech & industry");
  assert.equal(inferLens("Orthopedic surgeons at a hospital conference"), "Medicine & clinical practice");
  assert.equal(inferLens("Venture capital investors at a networking event"), "Business & investing");
  assert.equal(inferLens("Medical trainees"), "Medicine & clinical practice");
  assert.equal(inferLens("New professional acquaintances"), "Professional background");
  assert.equal(inferLens("Publishing industry leaders"), "Professional background");
});
test("library highlights scan the last entry of a 24-experience library", () => {
  const experiences = Array.from({ length: 23 }, (_, index) => ({ id: "arts" + index, title: "Art collection", details: "Catalogued a local collection of paintings." }));
  experiences.push({ id: "device", title: "Device prototype project", details: product.quote });
  const result = libraryHighlights(experiences, "Medtech product leaders", "Medtech & industry");
  assert.deepEqual(result.map(item => item.experience_id), ["device"]);
  assert.equal(result[0].points[0].source_id, "device:details");
  assert.equal(result[0].points[0].quote, product.quote);
});
test("manual lens controls highlights even when the audience points elsewhere", () => {
  const experiences = [
    { id: "consumer", title: "Product team", details: "Designed consumer product prototypes and tested concepts with customers." },
    { id: "clinic", title: "Orthopedic rotation", details: clinical.quote }
  ];
  const automatic = libraryHighlights(experiences, "Product leaders", "Medtech & industry");
  assert.equal(automatic[0].experience_id, "consumer");
  const clinicalLens = libraryHighlights(experiences, "Product leaders", "Medicine & clinical practice");
  assert.deepEqual(clinicalLens.map(item => item.experience_id), ["clinic"]);
});
test("highlights use exact saved reflection references and never mutate the library", () => {
  const quote = "Supported customer discovery; I do not claim ownership of the resulting product.";
  const experiences = Object.freeze([Object.freeze({ id: "team", title: "Team project", details: "To confirm: dates of product work.", reflection: Object.freeze({ action: quote }) })]);
  const before = JSON.stringify(experiences), result = libraryHighlights(experiences, "Customer discovery", "Medtech & industry");
  assert.equal(result[0].points[0].source_id, "team:action");
  assert.equal(result[0].points[0].quote, quote);
  assert.equal(result[0].points[0].label, "Your contribution");
  assert.equal(JSON.stringify(experiences), before);
  assert.deepEqual(libraryHighlights(experiences, "Customer discovery", "Medtech & industry"), result);
});
test("highlights show at most six experiences and two relevant points each", () => {
  const experiences = Array.from({ length: 12 }, (_, index) => ({ id: "design" + index, title: "Device design", details: [
    "Interviewed users about device prototypes.",
    "Designed product prototypes with engineers.",
    "Observed customer testing of the device."
  ].join("\n") }));
  const result = libraryHighlights(experiences, "Device product design", "Medtech & industry");
  assert.equal(result.length, 6);
  assert.ok(result.every(item => item.points.length === 2));
  assert.equal(new Set(result.map(item => item.experience_id)).size, 6);
});
test("highlights never invent relevance or fall back to review notes", () => {
  const experiences = [
    { id: "notes", title: "Clinical research", details: "To confirm: dates and medical responsibilities." },
    { id: "art", title: "Art collection", details: "Catalogued a collection of paintings." }
  ];
  assert.deepEqual(libraryHighlights(experiences, "Clinical medicine", "Medicine & clinical practice"), []);
  assert.deepEqual(libraryHighlights(experiences, "Astronomy", ""), []);
  assert.deepEqual(libraryHighlights(experiences, "Networking conference", "Professional background"), []);
  assert.deepEqual(libraryHighlights([], "Medicine"), []);
});
test("generic and custom lenses can match audience topics outside the named domains", () => {
  const experiences = [
    { id: "arts", title: "Community project", details: "Helped arrange an exhibition of local paintings." },
    { id: "science", title: "Community project", details: "Organized astronomy nights for local students." }
  ];
  assert.deepEqual(libraryHighlights(experiences, "Astronomy club", "Professional background").map(item => item.experience_id), ["science"]);
  assert.deepEqual(libraryHighlights(experiences, "Astronomy club", "paintings").map(item => item.experience_id), ["arts"]);
});
test("browser global is available without CommonJS or network APIs", () => {
  const browser = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../static/networking-suggestions.js"), "utf8"), browser);
  assert.equal(typeof browser.CareerAtlasSuggestions.suggestDetails, "function");
  assert.equal(typeof browser.CareerAtlasSuggestions.partitionDetails, "function");
  assert.equal(typeof browser.CareerAtlasSuggestions.inferLens, "function");
  assert.equal(typeof browser.CareerAtlasSuggestions.libraryHighlights, "function");
  assert.strictEqual(browser.CareerAtlasSuggestions.suggestDetails([clinical], "ortho")[0], clinical);
});
console.log(`${passed} networking suggestion tests passed.`);
