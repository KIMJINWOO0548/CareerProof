"""Compare supplied form values against a user-selected application baseline."""

import json
from collections import defaultdict
from hashlib import sha256

from .mcp_contract import ToolFailure, normalize_text
from .style_rules import _number_spans, apply_source_to_checks, numeric_evidence

RULE_VERSION = "form-comparison-1"
DETAIL_LIMIT = 3


def _span(start, end):
    return {"start": start, "end": end}


def _select(form, reviewed_digest):
    ordered = sorted(
        form["keep"],
        key=lambda item: (
            item["questionId"],
            item["answerId"],
            item["start"],
            item["end"],
            item["factId"],
        ),
    )
    payload = {
        "reviewedDigest": reviewed_digest,
        "ruleVersion": RULE_VERSION,
        "keep": ordered,
        "blankQuestionIds": sorted(form.get("blankQuestionIds", [])),
    }
    serialized = json.dumps(
        payload, sort_keys=True, ensure_ascii=False, separators=(",", ":")
    )
    return {
        "baseReviewedDigest": reviewed_digest,
        "ruleVersion": RULE_VERSION,
        "selectionDigest": sha256(serialized.encode("utf-8")).hexdigest(),
    }


def _group_claims(text, checks):
    by_span = {(row["start"], row["end"]): row for row in checks}
    grouped = defaultdict(list)
    for span, scope, period, quantity, _, _ in _number_spans(text, by_span):
        if scope is not None and period is not None:
            grouped[(scope, period)].append((span, quantity, by_span[span]))
    return grouped


def _contains_fact(check, fact_id):
    return any(item["factId"] == fact_id for item in check["evidence"])


def _kept_claims(form, baseline, prior_claims):
    selections = defaultdict(dict)
    for index, item in enumerate(form["keep"]):
        qid, aid, fid = (item[key] for key in ("questionId", "answerId", "factId"))
        span = (item["start"], item["end"])
        target = baseline.get(qid)
        field = f"arguments.formCheck.keep[{index}]"
        if target is None or target["id"] != aid:
            raise ToolFailure("QUESTION_MISMATCH", field)
        claim = prior_claims.get(qid, {}).get(span)
        if (
            span in selections[qid]
            or len(selections[qid]) >= DETAIL_LIMIT
            or claim is None
            or claim["status"] != "matched"
            or not _contains_fact(claim, fid)
        ):
            raise ToolFailure("INVALID_ARGUMENT", field)
        selections[qid][span] = fid
    return selections


def _entry_values(form, questions):
    entries = {}
    for index, entry in enumerate(form.get("entries", [])):
        qid = entry["questionId"]
        if qid not in questions or qid in entries:
            raise ToolFailure(
                "QUESTION_MISMATCH", f"arguments.formCheck.entries[{index}].questionId"
            )
        entries[qid] = entry["value"]
    return entries


def _changed_spans(before, after):
    start = 0
    limit = min(len(before), len(after))
    while start < limit and before[start] == after[start]:
        start += 1
    suffix = 0
    while suffix < limit - start and before[-1 - suffix] == after[-1 - suffix]:
        suffix += 1
    return _span(start, len(before) - suffix), _span(start, len(after) - suffix)


def _swaps(baseline, entries):
    by_value = defaultdict(list)
    for qid, answer in baseline.items():
        if answer["text"]:
            by_value[answer["text"]].append(qid)
    exchanges = {}
    for qid, value in entries.items():
        if qid not in baseline or value == baseline[qid]["text"]:
            continue
        candidates = by_value[value]
        original = baseline[qid]["text"]
        if len(candidates) == 1 and len(by_value[original]) == 1:
            (other,) = candidates
            if entries.get(other) == original:
                exchanges[qid] = other
    return exchanges


def _selected_result(fid, span, matches, provided):
    result = {"factId": fid, "baselineSpan": _span(*span), "status": "review_required"}
    if not provided:
        result["status"] = "not_provided"
    elif len(matches) == 1:
        current_span, _, check = matches[0]
        if _contains_fact(check, fid):
            result["currentSpan"] = _span(*current_span)
            result["status"] = check["status"]
            value = check.get("replacement")
            if value and len(value) <= 80:
                result["replacement"] = value
    return result


def _claim_changes(
    current, prior, selected, facts, *, safe_base, source_index, answer_id, question_id
):
    if not prior:
        return [], []
    previous = _group_claims(safe_base, prior)
    checks = numeric_evidence(current, facts)["checks"] if current is not None else []
    if current is not None and source_index is not None:
        items = source_index.assess(
            [{"id": answer_id, "questionId": question_id, "text": current}]
        )
        checks = apply_source_to_checks(current, checks, items, facts)
    observed = _group_claims(current, checks) if current is not None else {}
    evidence = []
    changes = []
    for scope, before_rows in previous.items():
        after_rows = observed.get(scope, [])
        for span, _, check in before_rows:
            if span in selected:
                evidence.append(
                    _selected_result(
                        selected[span], span, after_rows, current is not None
                    )
                )
            if current is None:
                continue
            if not after_rows:
                changes.append({"status": "withdrawn", "baselineSpan": _span(*span)})
            elif check.get("replacement") and len(before_rows) == len(after_rows) == 1:
                after_span, after_value, after_check = after_rows[0]
                if (
                    after_check["status"] == "matched"
                    and after_value == check["replacement"]
                ):
                    changes.append(
                        {
                            "status": "corrected",
                            "baselineSpan": _span(*span),
                            "currentSpan": _span(*after_span),
                            "factId": after_check["evidence"][0]["factId"],
                        }
                    )
    # An ambiguous prior scope can be matched by older helpers. Its selection
    # still requires review when we cannot trace it with the same scope rules.
    evaluated = {
        (item["baselineSpan"]["start"], item["baselineSpan"]["end"])
        for item in evidence
    }
    for span, fid in selected.items():
        if span not in evaluated:
            evidence.append(_selected_result(fid, span, [], current is not None))
    evidence.sort(
        key=lambda row: (row["status"] == "matched", row["baselineSpan"]["start"])
    )
    changes.sort(key=lambda row: row["baselineSpan"]["start"])
    return evidence, changes[:DETAIL_LIMIT]


def _different_entry(qid, baseline, value, swaps):
    if value is None:
        return {"questionId": qid, "status": "not_provided"}
    if baseline is None:
        return {"questionId": qid, "status": "unmapped"}
    if value == baseline:
        return None

    if not value:
        status = "empty"
    elif qid in swaps:
        status = "swapped"
    elif normalize_text(value) == normalize_text(baseline):
        status = "representation_changed"
    elif baseline.startswith(value):
        status = "truncated"
    else:
        status = "changed"
    before, after = _changed_spans(baseline, value)
    result = {
        "questionId": qid,
        "status": status,
        "baselineSpan": before,
        "currentSpan": after,
    }
    if status == "swapped":
        result["otherQuestionId"] = swaps[qid]
    return result


def compare_form(
    form,
    *,
    questions,
    expected,
    eligible,
    answers,
    safe_texts,
    facts,
    claims,
    reviewed_digest,
    measure,
    inventory_confirmed,
    source_index=None,
):
    entries = _entry_values(form, questions)
    selected_keys = _select(form, reviewed_digest)
    baselining = form["mode"] == "baseline"
    counts = {
        "target": len(expected),
        "provided": 0,
        "changed": 0,
        "identical": 0,
        "unconfirmedEvidence": 0,
    }
    output = {
        **selected_keys,
        "status": "baseline",
        "counts": counts,
        "items": [],
        "omittedItems": 0,
    }
    if not baselining and any(
        form[key] != value for key, value in selected_keys.items()
    ):
        return {
            **output,
            **{key: form[key] for key in selected_keys},
            "status": "stale",
        }

    baseline = {qid: answers[qid] for qid in eligible if qid in answers}
    blank = set(form.get("blankQuestionIds", []))
    for qid in blank:
        if (
            qid not in eligible
            or questions[qid]["required"] is not False
            or qid in answers
        ):
            raise ToolFailure(
                "QUESTION_MISMATCH", "arguments.formCheck.blankQuestionIds"
            )
    prior = defaultdict(dict)
    for claim in claims:
        prior[claim["questionId"]][(claim["start"], claim["end"])] = claim
    selections = _kept_claims(form, baseline, prior)
    if baselining:
        return output

    swaps = _swaps(baseline, entries)
    issues = []
    for qid in dict.fromkeys([*questions, *expected]):
        target = baseline.get(qid)
        before = target["text"] if target else "" if qid in blank else None
        current = entries.get(qid)
        if qid in expected and current is not None:
            counts["provided"] += 1
        item = _different_entry(qid, before, current, swaps)
        if item is None:
            counts["identical"] += 1
            continue
        if before is not None and current is not None:
            counts["changed"] += 1
            item["format"] = {
                "baseline": measure(qid, before) if target else "pass",
                "current": measure(qid, current),
            }
        if target:
            aid = target["id"]
            item["answerId"] = aid
            evidence, changes = _claim_changes(
                current,
                prior[qid].values(),
                selections[qid],
                facts,
                safe_base=safe_texts[aid],
                source_index=source_index,
                answer_id=aid,
                question_id=qid,
            )
            counts["unconfirmedEvidence"] += sum(
                row["status"] != "matched" for row in evidence
            )
            if evidence:
                item["evidence"] = evidence
            if changes:
                item["claimChanges"] = changes
        issues.append(item)

    fully_mapped = (
        inventory_confirmed
        and bool(expected)
        and len(questions) == len(baseline) + len(blank)
    )
    if not fully_mapped or counts["provided"] != counts["target"]:
        output["status"] = "partial"
    else:
        output["status"] = "changed" if counts["changed"] else "identical"
    priority = {
        "swapped": 0,
        "truncated": 1,
        "empty": 1,
        "changed": 2,
        "representation_changed": 3,
        "unmapped": 4,
        "not_provided": 5,
    }
    issues.sort(
        key=lambda item: (
            item.get("format", {}).get("current") != "blocked",
            not any(
                row["status"] in ("mismatch", "review_required")
                for row in item.get("evidence", [])
            ),
            priority[item["status"]],
        )
    )
    output.update(
        items=issues[:DETAIL_LIMIT], omittedItems=max(0, len(issues) - DETAIL_LIMIT)
    )
    return output
