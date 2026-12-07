/* Run with node tests/networking-suggestions.test.js. Fictional data; no network. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { suggestDetails } = require("../static/networking-suggestions.js");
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
test("uncertainty is preserved even when it is the only available evidence", () => {
  const uncertain = detail("pending", "To confirm: dates and clinical responsibilities are not verified.");
  assert.strictEqual(suggestDetails([uncertain], "clinical medicine")[0], uncertain);
  assert.equal(uncertain.quote, "To confirm: dates and clinical responsibilities are not verified.");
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
test("browser global is available without CommonJS or network APIs", () => {
  const browser = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../static/networking-suggestions.js"), "utf8"), browser);
  assert.equal(typeof browser.CareerAtlasSuggestions.suggestDetails, "function");
  assert.strictEqual(browser.CareerAtlasSuggestions.suggestDetails([clinical], "ortho")[0], clinical);
});
console.log(`${passed} networking suggestion tests passed.`);
