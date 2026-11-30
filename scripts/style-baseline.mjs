const MIN_PER_CLASS_PER_SPLIT = 5;
const splits = ["calibration", "holdout"];

export function styleLabels(synthetic = false) {
  return synthetic ? ["concrete", "template"] : ["human", "ai"];
}

function wilson(successes, total) {
  if (!total) return null;
  const z = 1.96;
  const p = successes / total;
  const divisor = 1 + z ** 2 / total;
  const center = (p + z ** 2 / (2 * total)) / divisor;
  const radius = z * Math.sqrt(p * (1 - p) / total + z ** 2 / (4 * total ** 2)) / divisor;
  return [Math.max(0, center - radius), Math.min(1, center + radius)];
}

function population(rows, synthetic) {
  const [negativeLabel, positiveLabel] = styleLabels(synthetic);
  const eligible = rows.filter(row => !row.abstain && Number.isFinite(row.score));
  return { total: rows.length, abstained: rows.length - eligible.length, synthetic,
    negative: eligible.filter(row => row.label === negativeLabel), positive: eligible.filter(row => row.label === positiveLabel) };
}

function reportCounts({ total, abstained, negative, positive, synthetic }) {
  return { total, abstained, ...(synthetic ? { concrete: negative.length, template: positive.length } :
    { humans: negative.length, ai: positive.length }) };
}

function ranges(rows) {
  const keys = ["total", "pattern", "cliche", "specificity_deficit"];
  return Object.fromEntries(keys.map(key => {
    const scores = rows.map(row => key === "total" ? row.score : row.axes?.[key]).filter(Number.isFinite).toSorted((a, b) => a - b);
    if (!scores.length) return [key, null];
    const median = (scores[Math.floor((scores.length - 1) / 2)] + scores[Math.floor(scores.length / 2)]) / 2;
    return [key, { min: scores[0], median, max: scores.at(-1) }];
  }));
}

function scoreRanges(sample) {
  const [negative, positive] = styleLabels(sample.synthetic);
  return { [negative]: ranges(sample.negative), [positive]: ranges(sample.positive) };
}

function operatingPoint(sample, threshold) {
  return { fp: sample.negative.filter(row => row.score >= threshold).length,
    tp: sample.positive.filter(row => row.score >= threshold).length };
}

function reportPoint(sample, { fp, tp }) {
  const negativeRate = fp / sample.negative.length;
  const positiveRate = tp / sample.positive.length;
  const negativeInterval = wilson(fp, sample.negative.length);
  const positiveInterval = wilson(tp, sample.positive.length);
  const labels = sample.synthetic ? {
    concreteFlagged: fp, templateFlagged: tp, concreteFlagRate: negativeRate, templateFlagRate: positiveRate,
    concreteFlagInterval95: negativeInterval, templateFlagInterval95: positiveInterval,
  } : {
    fp, tp, tn: sample.negative.length - fp, fn: sample.positive.length - tp,
    falsePositiveRate: negativeRate, truePositiveRate: positiveRate,
    falsePositiveInterval95: negativeInterval, truePositiveInterval95: positiveInterval,
  };
  return { ...reportCounts(sample), ...labels, scoreRanges: scoreRanges(sample) };
}

export function fitStyleBaseline(rows, targetFpr = 0.05, { synthetic = false } = {}) {
  if (!Number.isFinite(targetFpr) || targetFpr < 0 || targetFpr > 1) throw Error("Target FPR must be between 0 and 1.");
  const labels = styleLabels(synthetic);
  const groupSplit = new Map();
  for (const row of rows) {
    if (!labels.includes(row.label) || !splits.includes(row.split) || typeof row.group !== "string" || !row.group.trim()) {
      throw Error("Each sample needs a valid label, calibration/holdout split, and nonempty group.");
    }
    const group = row.group.trim().normalize("NFC");
    if (groupSplit.has(group) && groupSplit.get(group) !== row.split) {
      throw Error("A sample group cannot occur in both calibration and holdout.");
    }
    groupSplit.set(group, row.split);
  }
  const [calibration, holdout] = splits.map(split => population(rows.filter(row => row.split === split), synthetic));
  const summary = { [synthetic ? "targetConcreteFlagRate" : "targetFpr"]: targetFpr, minimumPerClassPerSplit: MIN_PER_CLASS_PER_SPLIT };
  if ([calibration, holdout].some(sample => Math.min(sample.negative.length, sample.positive.length) < MIN_PER_CLASS_PER_SPLIT)) {
    return { ...summary, status: "insufficient-samples", threshold: null,
      calibration: { ...reportCounts(calibration), scoreRanges: scoreRanges(calibration) },
      holdout: { ...reportCounts(holdout), scoreRanges: scoreRanges(holdout) } };
  }
  // A threshold above the score range lets the report show that every nontrivial cutoff missed the target.
  let threshold = 101;
  let chosen = operatingPoint(calibration, threshold);
  const candidates = new Set([...calibration.negative, ...calibration.positive].map(row => row.score));
  for (const cutoff of candidates) {
    const next = operatingPoint(calibration, cutoff);
    if (next.fp / calibration.negative.length <= targetFpr && (next.tp > chosen.tp ||
        (next.tp === chosen.tp && (next.fp < chosen.fp || (next.fp === chosen.fp && cutoff > threshold))))) {
      threshold = cutoff;
      chosen = next;
    }
  }
  return { ...summary, status: threshold === 101 ? "no-useful-threshold" : "evaluated", threshold,
    calibration: reportPoint(calibration, chosen), holdout: reportPoint(holdout, operatingPoint(holdout, threshold)) };
}
