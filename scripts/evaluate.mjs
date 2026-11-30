// No network or dependency installation. Input text is never printed.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { scoreText } from "../frontend/analysis.js";
import { fitStyleBaseline, styleLabels } from "./style-baseline.mjs";

function diagnostic(row) {
  return scoreText(row.text, { kind: row.kind ?? "self_intro", facts: [
    { id: "F-1", text: row.verified ?? "", verified: true },
    { id: "F-2", text: row.unverified ?? "", verified: false },
  ] });
}

function metrics(rows, synthetic) {
  const [negativeLabel, positiveLabel] = styleLabels(synthetic);
  const eligible = rows.filter(r => !r.abstain && Number.isFinite(r.score));
  const negatives = eligible.filter(row => row.label === negativeLabel).length;
  const positives = eligible.length - negatives;
  const observedMetric = synthetic ? "templateFlagRateAtConcreteFlag05" : "tprAtFpr05";
  const summary = { count: rows.length, abstained: rows.length - eligible.length,
    ...(synthetic ? { concrete: negatives, template: positives } : { humans: negatives, ai: positives }) };
  if (!negatives || !positives) return { ...summary, auroc: null, [observedMetric]: null };
  const groups = new Map();
  for (const row of eligible) {
    const group = groups.get(row.score) ?? { [negativeLabel]: 0, [positiveLabel]: 0 };
    group[row.label]++;
    groups.set(row.score, group);
  }
  let seenPositive = 0, seenNegative = 0, area = 0, bestRate = 0;
  for (const [, g] of [...groups].sort((a, b) => b[0] - a[0])) {
    area += (seenPositive + g[positiveLabel] / 2) * g[negativeLabel];
    seenPositive += g[positiveLabel];
    seenNegative += g[negativeLabel];
    if (seenNegative / negatives <= 0.05) bestRate = seenPositive / positives;
  }
  return { ...summary, auroc: area / (positives * negatives), [observedMetric]: bestRate };
}

const { positionals, values } = parseArgs({ allowPositionals: true,
  options: { "target-fpr": { type: "string", default: "0.05" }, synthetic: { type: "boolean", default: false } } });
if (positionals.length > 1) throw Error("Pass a single labeled JSONL dataset path.");
const [path] = positionals;
const { synthetic } = values;
if (synthetic && !path) throw Error("Pass the synthetic dataset path with --synthetic.");
if (!path) {
  const fixtures = JSON.parse(await readFile(new URL("../tests/fixtures/style-smoke.json", import.meta.url), "utf8"));
  const failures = fixtures.filter(row => {
    const result = diagnostic(row);
    return result.total !== row.total || !result.abstain || result.calibrated ||
      (row.rule && !result.highlights.some(h => h.rule === row.rule));
  }).map(row => row.id);
  console.log(JSON.stringify({ dataset: "synthetic-style-smoke", cases: fixtures.length, passed: fixtures.length - failures.length, failures, modelCalls: 0, calibrated: false }, null, 2));
  if (failures.length) process.exitCode = 1;
} else {
  const segmenter = new Intl.Segmenter("ko", { granularity: "grapheme" });
  const dataset = (await readFile(path, "utf8")).replace(/^\uFEFF/u, "").replace(/\r\n/gu, "\n");
  const labels = styleLabels(synthetic);
  const rows = dataset.split("\n").filter(line => line.trim()).map((line, index) => {
    let row;
    try { row = JSON.parse(line); } catch { throw Error(`Invalid JSON at sample ${index + 1}`); }
    if (!row || typeof row !== "object") throw Error(`Invalid item at sample ${index + 1}`);
    if (!labels.includes(row.label) || typeof row.text !== "string" || !row.text.trim() || !row.source || !row.permission) {
      throw Error(`Invalid label, text, source or permission at row ${index + 1}`);
    }
    const result = diagnostic(row);
    const canonical = row.text.normalize("NFC").trim();
    return { label: row.label, score: result.total, axes: result.axes, abstain: result.abstain, version: result.version,
      length: [...segmenter.segment(canonical)].length, split: row.split, group: row.group,
      contentHash: createHash("sha256").update(canonical.replace(/\s+/gu, " ")).digest("hex") };
  });
  const hasSplits = synthetic || rows.some(row => row.split !== undefined || row.group !== undefined);
  if (hasSplits && new Set(rows.map(row => row.contentHash)).size !== rows.length) throw Error("Remove duplicate sample text before evaluation.");
  const baseline = hasSplits ? fitStyleBaseline(rows, Number(values["target-fpr"]), { synthetic }) : null;
  const bands = [[0, 300], [300, 600], [600, 1000], [1000, Infinity]];
  console.log(JSON.stringify({ date: new Date().toISOString().slice(0, 10), calibrated: false, ruleVersion: rows[0]?.version ?? null,
    evaluationMode: synthetic ? "synthetic-style-contrast" : "authorship-labeled",
    datasetSha256: createHash("sha256").update(dataset).digest("hex"), overall: metrics(rows, synthetic), baseline,
    lengthBands: bands.map(([from, until]) => ({ from, until: Number.isFinite(until) ? until : null, ...metrics(rows.filter(r => r.length >= from && r.length < until), synthetic) })) }, null, 2));
}
