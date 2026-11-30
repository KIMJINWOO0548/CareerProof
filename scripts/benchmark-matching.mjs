import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { module: { type: "string" }, dataset: { type: "string" }, fixture: { type: "string" } } });
const datasets = { development: "matching-benchmark.json", challenge: "matching-challenge.json" };
if (values.fixture && values.dataset) throw new Error("Choose --fixture or --dataset");
const dataset = values.dataset ?? "development";
if (!Object.hasOwn(datasets, dataset)) throw new Error("--dataset must be development or challenge");
const modulePath = values.module ? pathToFileURL(resolve(values.module)) : new URL("../frontend/research.js", import.meta.url);
const { matchRequirements, parseJobDescription } = await import(modulePath.href);
const fixturePath = values.fixture ? resolve(values.fixture) : new URL("../tests/fixtures/" + datasets[dataset], import.meta.url);
const fixtureBytes = await readFile(fixturePath);
const fixture = JSON.parse(fixtureBytes.toString("utf8"));
const classes = ["covered", "weak", "missing"];
if (!Array.isArray(fixture?.cases) || !fixture.cases.length) throw new Error("An evaluation fixture must contain cases");
const matrix = Object.fromEntries(classes.map(label => [label, Object.fromEntries(classes.map(prediction => [prediction, 0]))]));
const failures = [];
const ids = new Set();
for (const [index, example] of fixture.cases.entries()) {
  if (!example || typeof example.id !== "string" || !example.id || ids.has(example.id) ||
    typeof example.jd !== "string" || !Array.isArray(example.facts) || example.facts.some(fact => typeof fact !== "string") ||
    !classes.includes(example.expected) || (example.verified !== undefined && typeof example.verified !== "boolean")) {
    throw new Error(`Invalid evaluation case at index ${index}`);
  }
  ids.add(example.id);
  const workspace = {
    facts: example.facts.map((text, i) => ({ id: `f${i}`, text, source: "synthetic fixture", verified: example.verified !== false })),
    questions: [], research: { jdText: `자격요건\n${example.jd}` },
  };
  const results = matchRequirements(workspace, parseJobDescription(workspace.research.jdText).requirements);
  if (results.length !== 1 || !classes.includes(results[0].status)) throw new Error(`Expected one requirement result: ${example.id}`);
  const [result] = results;
  matrix[example.expected][result.status]++;
  if (result.status !== example.expected) failures.push({ id: example.id, expected: example.expected, actual: result.status });
}
const perClass = Object.fromEntries(classes.map(label => {
  const tp = matrix[label][label];
  const predicted = classes.reduce((sum, actual) => sum + matrix[actual][label], 0);
  const support = classes.reduce((sum, predictedLabel) => sum + matrix[label][predictedLabel], 0);
  const precision = predicted ? tp / predicted : 0;
  const recall = support ? tp / support : 0;
  return [label, { precision, recall, f1: precision + recall ? 2 * precision * recall / (precision + recall) : 0, support }];
}));
const unsupported = fixture.cases.filter(row => row.expected !== "covered").length;
console.log(JSON.stringify({
  dataset: fixture.description, module: modulePath.href, cases: fixture.cases.length,
  fixtureSha256: createHash("sha256").update(fixtureBytes).digest("hex"),
  confusionMatrix: { rows: "expected", columns: "predicted", values: matrix }, perClass,
  macroF1: classes.reduce((sum, label) => sum + perClass[label].f1, 0) / classes.length,
  unsupportedFalselyCovered: { numerator: matrix.weak.covered + matrix.missing.covered, denominator: unsupported }, failures,
}, null, 2));
