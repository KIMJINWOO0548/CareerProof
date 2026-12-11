"""Evidence-bound edit proposals and a read-only final submission report."""

import hashlib
import json
import re
from collections import Counter

from .mcp_content_guard import project_result
from .mcp_contract import ToolFailure, normalize_text
from .mcp_wire import canonical_references, public_reference
from .style_rules import _trim_candidates, count_text, numeric_evidence


def _short_digest(value):
    encoded = json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()[:32]


def _source_digest(source_check):
    from .mcp_source_assessment import RULE_VERSION

    return _short_digest([RULE_VERSION, source_check["resumeText"]])


def posting_context_digest(text, title, company, role):
    """Identify the supplied edition and the metadata used when reviewing it."""
    return _short_digest(
        ["posting-review-1", *(normalize_text(s) for s in (text, title, company, role))]
    )


def export_binding(answers, company, role, submission):
    """Identify reviewed final texts and stable decision fields, even after compacting."""
    coverage = submission["claimCoverage"]
    return _short_digest(
        [
            "submission-pack-1",
            *(
                [
                    submission["attributionReview"],
                    canonical_references(
                        submission["reviewedDigest"], "reviewedDigest"
                    ),
                ]
                if "attributionReview" in submission
                else []
            ),
            *(
                [
                    submission["postingReview"],
                    canonical_references(
                        submission["reviewedDigest"], "reviewedDigest"
                    ),
                ]
                if "postingReview" in submission
                else []
            ),
            *(
                [submission["exportSourceDigest"]]
                if "exportSourceDigest" in submission
                else []
            ),
            company,
            role,
            sorted((a["id"], a.get("questionId", ""), a["text"]) for a in answers),
            submission["verdict"],
            submission["formatVerdict"],
            submission["counts"],
            submission["coverage"],
            submission.get("exportFactsDigest"),
            submission.get("exportLimits"),
            canonical_references(coverage["checks"]),
            [
                coverage[k]
                for k in ("status", "checked", "matched", "mismatches", "pending")
            ],
        ]
    )


def _facts_digest(facts):
    return _short_digest(sorted(facts, key=lambda fact: fact["id"]))


def bind_export_review(arguments, submission, *, questions, checked):
    """Attach bounded length policies and source identity from the actual review."""
    application = arguments["application"]
    limits = {}
    for qid in checked:
        rule = questions[qid].get("limit") or {}
        limits[qid] = {
            key: rule[key]
            for key in (
                "minChars",
                "maxChars",
                "minBytes",
                "maxBytes",
                "minLines",
                "maxLines",
                "byteEncoding",
                "includeSpaces",
            )
            if rule.get(key) is not None
        }
    submission["exportLimits"] = limits
    submission["exportFactsDigest"] = _facts_digest(application.get("facts", []))
    if "sourceCheck" in arguments:
        submission["exportSourceDigest"] = _source_digest(arguments["sourceCheck"])
    submission["exportBinding"] = export_binding(
        arguments["answers"],
        arguments.get("organization", ""),
        application.get("selectedRole", ""),
        submission,
    )


_WITHDRAWN = re.compile(
    r"(?:수치|측정값|측정\s*결과|측정\s*오류|성과)[^.!?\n]{0,55}"
    r"(?:철회했|철회하였|제외했|제외하였|철회됨|제외됨)"
)
_PLACEHOLDERS = {"근거 확인 중입니다.", "성과 근거 확인 중입니다."}


def _verified(facts):
    return sorted((f for f in facts if f["verified"]), key=lambda f: f["id"])


def _withdrawn(facts, source=""):
    # Without a source-line association, a retracted measurement cannot justify a value.
    return bool(_WITHDRAWN.search(source)) or any(
        _WITHDRAWN.search(f["text"]) for f in facts
    )


def _hint_matches(hint, arguments):
    start, end = hint.get("start", -1), hint.get("end", -1)
    return (
        hint.get("answerId", arguments["answerId"]) == arguments["answerId"]
        and hint.get("questionId") in (None, arguments.get("questionId"))
        and 0 <= start < end <= len(arguments["text"])
        and hint.get("quote") == arguments["text"][start:end]
        and not hint.get("redacted")
    )


def _proposals(arguments, verified, checks):
    from .submission_audit import BLIND_PATTERNS

    text = arguments["text"]
    for check in checks:
        if check["status"] == "mismatch" and check.get("replacement"):
            ids = [item["factId"] for item in check["evidence"]]
            yield (
                "unverified_claim",
                check["start"],
                check["end"],
                check["replacement"],
                ids,
            )

    by_id = {f["id"]: f for f in verified}
    for hint in arguments.get("findings", []):
        if not _hint_matches(hint, arguments):
            continue
        start, end, quote = hint["start"], hint["end"], hint["quote"]
        if (
            hint.get("reasonType") == "missing_evidence"
            and quote in _PLACEHOLDERS
            and text.strip() == quote
            and len(hint.get("factIds", [])) == 1
        ):
            fact_id = hint["factIds"][0]
            if fact_id in by_id:
                yield "missing_evidence", start, end, by_id[fact_id]["text"], [fact_id]
        elif (
            any(pattern.fullmatch(quote) for pattern in BLIND_PATTERNS.values())
            and not text[text.rfind("\n", 0, start) + 1 : start].strip()
            and re.match(r"^[ \t]*(?:\r?\n|$)", text[end:])
        ):
            remainder = text[:start] + text[end:]
            kept_ids = [f["id"] for f in verified if f["text"] in remainder]
            if kept_ids:
                yield "blind_risk", start, end, "", kept_ids

    limits = arguments.get("limit", {})
    counts = count_text(text, limits)
    style_issues = arguments.get("styleIssues", [])
    for candidate in _trim_candidates(text, limits, counts, verified):
        start, end = candidate["start"], candidate["end"]
        # Retain line breaks and spacing around a removed standalone boilerplate sentence.
        while start < end and text[start].isspace():
            start += 1
        while start < end and text[end - 1].isspace():
            end -= 1
        if (
            style_issues
            and counts["status"] != "over"
            and not any(
                _hint_matches(issue, arguments)
                and start <= issue["start"] < issue["end"] <= end
                for issue in style_issues
            )
        ):
            continue
        retained = [
            f["id"]
            for f in verified
            if f["text"] in text[:start] or f["text"] in text[end:]
        ]
        if retained:
            reason = "char_limit" if counts["status"] == "over" else "ai_tone"
            yield reason, start, end, "", retained


def _patches(arguments, verified, checks):
    text = arguments["text"]
    patches = []
    if any(fact["verified"] for fact in arguments["facts"]):
        priority = {
            "unverified_claim": 0,
            "blind_risk": 1,
            "missing_evidence": 2,
            "char_limit": 3,
            "ai_tone": 4,
        }
        proposals = sorted(
            _proposals(arguments, verified, checks),
            key=lambda p: (priority[p[0]], p[1], p[2], p[3], p[4]),
        )
        for reason, start, end, after, ids in proposals:
            before = text[start:end]
            shown = project_result({"before": before, "after": after})
            if (
                not ids
                or before == after
                or shown.get("projectedFields")
                or any(start < p["end"] and p["start"] < end for p in patches)
            ):
                continue
            cited = sorted(set(ids))
            patch_key = [
                arguments["answerId"],
                arguments.get("questionId"),
                text,
                start,
                end,
                after,
                cited,
            ]
            patches.append(
                {
                    "patchId": "p-" + _short_digest(patch_key),
                    "reasonType": reason,
                    "start": start,
                    "end": end,
                    "before": before,
                    "after": after,
                    "citedFactIds": cited,
                    "charDelta": len(after) - len(before),
                    "unverifiedClaimsAdded": 0,
                }
            )
            if len(patches) == 5:
                break
    return patches


def _source_review(arguments, answers):
    """Use the same source and span decisions for proposal, defense and export."""
    from .mcp_source_assessment import SourceIndex
    from .style_rules import COUNT_CLAIM, MEASUREMENT, apply_source_to_checks

    facts = arguments.get("facts", [])
    index = SourceIndex(facts, arguments["sourceCheck"]["resumeText"])
    verified = [fact for fact in _verified(facts) if fact["id"] in index.bound_ids]
    grouped = {answer["id"]: [] for answer in answers}
    for item in index.assess(answers):
        grouped[item["answerId"]].append(item)
    checks_by_answer = {}
    for answer in answers:
        text = answer["text"]
        checks_by_answer[answer["id"]] = apply_source_to_checks(
            text,
            numeric_evidence(text, verified)["checks"],
            grouped[answer["id"]],
            verified,
        )
    # Whole-sentence insertions and quotes can bring along a second claim.
    # In source mode numeric edits only use the independently approved span.
    prose = [
        fact
        for fact in verified
        if not MEASUREMENT.search(fact["text"])
        and not COUNT_CLAIM.search(fact["text"])
        and not _WITHDRAWN.search(fact["text"])
    ]
    return prose, checks_by_answer


def _verified_patches_for(arguments):
    answer = {"id": arguments["answerId"], "text": arguments["text"]}
    if "questionId" in arguments:
        answer["questionId"] = arguments["questionId"]
    if "sourceCheck" in arguments:
        verified, by_answer = _source_review(arguments, [answer])
        checks = by_answer[answer["id"]]
    else:
        verified = (
            []
            if _withdrawn(arguments["facts"], arguments.get("resumeText", ""))
            else _verified(arguments["facts"])
        )
        checks = (
            numeric_evidence(arguments["text"], verified)["checks"] if verified else []
        )
    if not arguments.get("attributionCheck"):
        return _patches(arguments, verified, checks)

    from .mcp_attribution import AttributionIndex

    index = AttributionIndex(arguments["facts"], arguments["sourceCheck"]["resumeText"])
    eligible = [fact for fact in verified if fact["id"] not in index.excluded_fact_ids]
    unresolved = [
        item["claimSpan"]
        for item in index.assess([answer])
        if item["status"] != "supported"
    ]
    return [
        patch
        for patch in _patches(arguments, eligible, checks)
        if not index.excluded_fact_ids.intersection(patch["citedFactIds"])
        and not any(
            patch["start"] < span["end"] and span["start"] < patch["end"]
            for span in unresolved
        )
    ]


def propose_verified_patches(arguments):
    patches = _verified_patches_for(arguments)
    result = {"answerId": arguments["answerId"], "patches": patches}
    if "questionId" in arguments:
        result["questionId"] = arguments["questionId"]
    if "selection" in arguments:
        from .mcp_patch_selection import select_patches

        result["selectionResult"] = select_patches(
            arguments, arguments["selection"], patches
        )
    return result


def _answer_metrics(answer, limits):
    text = answer["text"]
    counts = count_text(text, limits)
    # Character and line counts follow the committee counter. Form byte limits
    # apply to the raw form value (including CRLF) in the selected encoding.
    byte_text = text if limits.get("includeSpaces", True) else text.replace(" ", "")
    try:
        limit_bytes = len(byte_text.encode(limits.get("byteEncoding", "utf8")))
    except UnicodeEncodeError:
        limit_bytes = None
    values = {"chars": counts["chars"], "bytes": limit_bytes, "lines": counts["lines"]}
    remaining = {}
    over = limit_bytes is None
    for unit, value in values.items():
        limit = limits.get("max" + unit.capitalize())
        remaining[unit] = None if limit is None or value is None else limit - value
        over |= remaining[unit] is not None and remaining[unit] < 0
        minimum = limits.get("min" + unit.capitalize())
        over |= minimum is not None and value is not None and value < minimum
    row = {
        "answerId": answer["id"],
        "charCount": counts["chars"],
        "utf8Bytes": len(text.encode("utf-8")),
        "remaining": remaining,
        "exceedsLimit": over,
    }
    if "questionId" in answer:
        row["questionId"] = answer["questionId"]
    return row


_DEFENSE_OUTLINES = {
    "tech_1": ("사용한 기술과 맡은 업무", "검증 방식과 결과"),
    "tech_2": ("비교한 대안과 제약", "선택 기준과 결과"),
    "tech_3": ("기술이 담당한 기능", "실패 조건과 확인 방법"),
    "peer_1": ("팀의 역할 분담", "직접 담당한 작업과 검토자"),
    "peer_2": ("의견이 달랐던 지점", "합의 기준과 작업 변화"),
    "peer_3": ("측정 대상과 기간", "방법과 본인 역할"),
    "hr_1": ("가치가 드러난 상황", "직접 한 행동과 결과"),
    "hr_2": ("공고에 명시된 업무", "지원 동기에 연결되는 경험"),
    "exec_2": ("계획과 기한", "목표 달성 확인 기준"),
    "exec_3": ("경험에서 배운 점", "다음 작업에 적용한 방법"),
}


def _reviewed_numbers(answer, coverage):
    """Read only visible, bound rows for this exact answer and claim span."""
    rows = []
    for check in coverage["checks"]:
        if (
            check.get("answerId") != answer["id"]
            or check.get("questionId") != answer.get("questionId")
            or check.get("status") not in ("matched", "mismatch", "review_required")
        ):
            continue
        start, end = check.get("start"), check.get("end")
        if (
            type(start) is not int
            or type(end) is not int
            or not 0 <= start < end <= len(answer["text"])
            or answer["text"][start:end] != check.get("claim")
        ):
            continue
        evidence = check.get("evidence")
        if not isinstance(evidence, list) or not all(
            isinstance(item, dict)
            and isinstance(item.get("factId"), str)
            and isinstance(item.get("quantity"), str)
            for item in evidence
        ):
            continue
        if check["status"] in ("mismatch", "matched") and not evidence:
            continue
        rows.append(check)
    return rows


def _defense_pack(
    arguments, verified, numeric_by_answer, review_matches, pending_roles=()
):
    if not review_matches:
        return []
    from .rubric_review import DEFENSE_TEMPLATES

    answers = {a["id"]: a for a in arguments["answers"]}
    candidates = []
    for item in pending_roles:
        candidates.append(
            (
                -1,
                item["answerId"],
                item["claimSpan"]["start"],
                {
                    "answerId": item["answerId"],
                    "question": item["question"],
                    "citedFactIds": sorted(
                        {ref["factId"] for ref in item["refs"] if ref.get("factId")}
                    ),
                    "answerOutline": [
                        "원문에 기록된 담당자",
                        "본인이 수행한 단계",
                        "확인할 업무 기록",
                    ],
                },
            )
        )
    for answer_id, checks in numeric_by_answer.items():
        for check in checks:
            status = check["status"]
            claim = check["claim"]
            if len(claim) > 80:
                continue
            ids = sorted({ev["factId"] for ev in check["evidence"]})
            source_value = " · ".join(
                sorted({ev["quantity"] for ev in check["evidence"]})
            )
            if status == "review_required":
                question = f"이 답안의 {claim}를 어느 측정 기록에서 확인할 수 있나요?"
                outline = ["측정 대상과 기간", "본인 역할", "추가 근거 확인 필요"]
                ids = []
            elif status == "mismatch":
                question = (
                    f"초안의 {claim}와 확인된 {source_value}가 다른 이유는 무엇인가요?"
                )
                outline = [
                    "서로 다른 측정 범위인지 확인",
                    "본인이 수행한 작업",
                    f"원문에 기록된 값 {source_value}",
                ]
            else:
                question = (
                    f"{claim}의 측정 대상과 본인이 수행한 작업을 어떻게 확인했나요?"
                )
                outline = [
                    "측정 대상과 기간",
                    "본인이 수행한 작업",
                    f"원문에 기록된 값 {source_value}",
                ]
            if "facts" not in arguments:
                outline[-1] = (
                    "이전 검토의 근거 ID와 원문 재확인"
                    if ids
                    else "이전 검토의 미확인 기록 점검"
                )
            candidates.append(
                (
                    2 if status == "matched" else 0,
                    answer_id,
                    check["start"],
                    {
                        "answerId": answer_id,
                        "question": question,
                        "citedFactIds": ids,
                        "answerOutline": outline,
                    },
                )
            )
            # The same answer may contain an unresolved claim after a matched claim.
            # The bounded selection below ranks all of them before choosing a question.

    for supplied in arguments.get("defenseQuestions", []):
        answer_id = supplied["answerId"]
        original = answers.get(answer_id, {}).get("text", "")
        start, end = supplied["start"], supplied["end"]
        if not 0 <= start < end <= len(original) or supplied.get("redacted"):
            continue
        if any(
            item["answerId"] == answer_id
            and start < item["claimSpan"]["end"]
            and item["claimSpan"]["start"] < end
            for item in pending_roles
        ):
            continue
        quote = original[start:end]
        if "quote" in supplied and supplied["quote"] != quote:
            continue
        criterion = supplied.get("criterionId")
        template = DEFENSE_TEMPLATES.get(criterion)
        if (
            not template
            or not template[0].search(quote)
            or supplied["question"] != template[1]
        ):
            continue
        cited = {f["id"] for f in verified if f["text"] in quote}
        for check in numeric_by_answer[answer_id]:
            if (
                check["status"] == "matched"
                and start <= check["start"] < check["end"] <= end
            ):
                cited.update(ev["factId"] for ev in check["evidence"])
        outline = [
            *_DEFENSE_OUTLINES[criterion],
            "확인된 원문 근거" if cited else "추가 근거 확인 필요",
        ]
        candidates.append(
            (
                1,
                answer_id,
                start,
                {
                    "answerId": answer_id,
                    "criterionId": criterion,
                    "question": template[1],
                    "citedFactIds": sorted(cited),
                    "answerOutline": outline,
                },
            )
        )
    seen, pack = set(), []
    for _, answer_id, _, entry in sorted(
        candidates, key=lambda row: (row[0], row[1], row[2], row[3]["question"])
    ):
        key = (answer_id, entry["question"])
        if key in seen:
            continue
        seen.add(key)
        if "questionId" in answers[answer_id]:
            entry["questionId"] = answers[answer_id]["questionId"]
        pack.append(entry)
        if len(pack) == 5:
            break
    return pack


def _markdown(
    arguments,
    verdict,
    metrics,
    summary,
    defense,
    status,
    posting_status,
    attribution_status,
):
    # Indented literal blocks preserve user wording and prevent active Markdown.
    def literal(value):
        return "\n".join("    " + line for line in re.split(r"\r\n?|\n", value))

    submission = arguments["submission"]
    coverage = submission["claimCoverage"]
    lines = [
        "# 제출 전 점검",
        "",
        literal(
            " · ".join(
                arguments[k] for k in ("companyName", "postingTitle", "selectedRole")
            )
        ),
        "",
        "**최종 판정** " + verdict,
        (
            f"위원회 검토 시점의 규격 {submission['formatVerdict'].upper()} · "
            f"수치 근거 대조 {coverage['status']} ({coverage['checked']}건)"
        ),
        "정성적 경험과 자격의 사실 여부는 지원자의 원문 확인 대상입니다.",
        {
            "current": "최종 답안이 위원회 검토본과 일치합니다.",
            "unbound": "검토본 연결 정보가 없습니다.",
            "stale": "최종 답안 또는 지원 정보의 재검토가 필요합니다.",
        }[status],
    ]
    if posting_status is not None:
        receipt = submission.get("postingReview", {})
        lines.append(
            {
                "current": "공고 원문·제목과 검토한 공고판이 일치합니다.",
                "changed": "현재 공고 원문·제목·지원 대상이 바뀌어 위원회 재검토가 필요합니다.",
                "unverified": "검토한 공고판과 현재 원문의 연결을 확인할 수 없습니다.",
            }[posting_status]
        )
        if receipt.get("contextDigest"):
            lines.append(f"검토 공고판 참조 {receipt['contextDigest']}")
        if receipt.get("inventoryStatus") == "unverified":
            lines.append("현재 공고의 문항 목록과 규격 재확인이 필요합니다.")
        if "questionCoverageStatus" in receipt:
            coverage_label = (
                "확인 완료"
                if receipt["questionCoverageStatus"] == "checked"
                else "재확인 필요"
            )
            lines.append(
                f"검토 시점 문항 내용 대조 {coverage_label} · 확인 대기 {receipt['unresolvedCount']}건"
            )
    if attribution_status is not None:
        lines.append(
            {
                "checked": "본인 역할과 원문 주체 대조 완료.",
                "no_claims": "본인 역할 대조 범위에 해당하는 주장 없음.",
                "review_required": "본인 기여 또는 승인 주체 확인 필요.",
                "unverified": "본인 기여에 사용한 답안·원문·사실의 재검토 필요.",
            }[attribution_status]
        )
    lines.extend(["", "## 문항별 최종본"])
    for answer, row in zip(arguments["answers"], metrics):
        lines.extend(
            [
                "",
                literal(answer.get("questionId", answer["id"])),
                "",
                f"{row['charCount']}자 · UTF-8 {row['utf8Bytes']}바이트",
                "잔여 한도 "
                + " · ".join(
                    f"{label} {n if n is not None else '미지정'}"
                    for label, n in zip(
                        ("글자", "바이트", "줄"), row["remaining"].values()
                    )
                ),
                "",
                literal(answer["text"]),
            ]
        )
    lines.extend(
        [
            "",
            "## 수정 요약",
            "",
            f"현재 답안의 검증된 수정 후보 {summary['candidateCount']}건",
            *(
                [
                    f"현재 최종본에 연결된 수락 수정 {summary['acceptedCount']}건 · 재확인할 선택 기록 {len(summary['unverifiedAnswerIds'])}개"
                ]
                if "acceptedCount" in summary
                else []
            ),
            "",
            "## 면접 준비",
        ]
    )
    for entry in defense:
        lines.extend(
            [
                "",
                literal(entry["question"]),
                "",
                literal(" · ".join(entry["answerOutline"])),
                literal(
                    "근거 "
                    + ", ".join(
                        public_reference("factId", fid) for fid in entry["citedFactIds"]
                    )
                )
                if entry["citedFactIds"]
                else "추가 근거 확인 필요",
            ]
        )
    return "\n".join(lines)


def _check_accepted_selections(arguments, current):
    from .mcp_patch_selection import verify_accepted_selection
    from .mcp_posting import _posting_source_id

    records = arguments["acceptedSelections"]
    if sum(len(record["baseText"]) for record in records) > 40_000:
        raise ToolFailure("LIMIT_EXCEEDED", "arguments.acceptedSelections")
    answers = {a["id"]: a for a in arguments["answers"]}
    facts = {f["id"]: f for f in arguments["facts"]}
    seen, unverified = set(), []
    accepted = 0
    posting = arguments.get("postingContext", {}).get("postingText")
    posting_digest = _posting_source_id(normalize_text(posting)) if posting else None
    for record in records:
        receipt = record["receipt"]
        aid = receipt["answerId"]
        if aid in seen:
            raise ToolFailure("DUPLICATE_ID", "arguments.acceptedSelections")
        seen.add(aid)
        answer = answers.get(aid)
        ids = record.get("factIds", list(facts))
        if (
            not current
            or not answer
            or receipt.get("questionId") != answer.get("questionId")
            or not set(ids) <= facts.keys()
            or ("postingDigest" in record and record["postingDigest"] != posting_digest)
        ):
            unverified.append(aid)
            continue
        proposal = {
            "answerId": aid,
            "text": record["baseText"],
            "facts": [facts[fid] for fid in ids],
            **({"questionId": answer["questionId"]} if "questionId" in answer else {}),
            **{
                k: record[k]
                for k in ("findings", "styleIssues", "limit")
                if k in record
            },
            **{
                k: arguments[k]
                for k in ("sourceCheck", "attributionCheck", "resumeText")
                if k in arguments
            },
        }
        if verify_accepted_selection(
            record, proposal, answer["text"], _verified_patches_for
        ):
            accepted += len(receipt["patchIds"])
        else:
            unverified.append(aid)
    return {"acceptedCount": accepted, "unverifiedAnswerIds": sorted(unverified)}


def export_submission_pack(arguments):
    answers, submission = arguments["answers"], arguments["submission"]
    binding = export_binding(
        answers, arguments["companyName"], arguments["selectedRole"], submission
    )
    stamp = submission.get("exportBinding")
    current = stamp == binding
    status = "current" if current else ("stale" if stamp else "unbound")
    posting_status = None
    receipt = submission.get("postingReview")
    context = arguments.get("postingContext")
    if receipt is not None or context is not None:
        expected = (receipt or {}).get("contextDigest")
        if not expected or not context:
            posting_status = "unverified"
        else:
            actual = posting_context_digest(
                context["postingText"],
                arguments["postingTitle"],
                arguments["companyName"],
                arguments["selectedRole"],
            )
            posting_status = "current" if actual == expected else "changed"
        if posting_status != "current":
            current, status = False, "stale" if stamp else "unbound"
    verdict = submission["verdict"].upper()
    facts = arguments.get("facts", [])
    if (
        current
        and "facts" in arguments
        and submission.get("exportFactsDigest") != _facts_digest(facts)
    ):
        current, status = False, "stale"
    metrics = []
    limits_by_id = {}
    for answer in answers:
        original_limits = submission.get("exportLimits", {}).get(
            answer.get("questionId"), {}
        )
        overrides = answer.get("limits", {})
        if current and any(original_limits.get(k) != v for k, v in overrides.items()):
            current, status = False, "stale"
        limits = {**original_limits, **overrides}
        limits_by_id[answer["id"]] = limits
        row = _answer_metrics(answer, limits)
        if overrides and _answer_metrics(answer, original_limits)["exceedsLimit"]:
            row["exceedsLimit"] = True
        metrics.append(row)
    source_check = arguments.get("sourceCheck")
    source_stamp = submission.get("exportSourceDigest")
    actual_source = _source_digest(source_check) if source_check else None
    if actual_source != source_stamp:
        current, status = False, "stale" if stamp else "unbound"
    attribution_status = None
    pending_roles = []
    excluded_role_ids = set()
    role_receipt = submission.get("attributionReview")
    if role_receipt or arguments.get("attributionCheck"):
        attribution_status = "unverified"
        if (
            current
            and role_receipt
            and arguments.get("attributionCheck")
            and "facts" in arguments
        ):
            from .mcp_attribution import AttributionIndex, public_attribution

            index = AttributionIndex(facts, source_check["resumeText"])
            role_items = index.assess(answers)
            report = public_attribution(role_items)
            pending_roles = [
                item for item in role_items if item["status"] != "supported"
            ]
            if (
                role_receipt["status"] == report["status"]
                and role_receipt["ruleVersion"] == report["ruleVersion"]
                and role_receipt["unresolvedCount"] == len(pending_roles)
            ):
                attribution_status = report["status"]
                excluded_role_ids = index.excluded_fact_ids
        if attribution_status == "unverified":
            current, status = False, "stale" if stamp else "unbound"
    withdrawn = not source_check and _withdrawn(facts, arguments.get("resumeText", ""))
    if source_check and "facts" in arguments:
        verified, numeric_by_answer = _source_review(arguments, answers)
    else:
        verified = [] if withdrawn else _verified(facts)
        numeric_by_answer = {}
    if excluded_role_ids:
        verified = [fact for fact in verified if fact["id"] not in excluded_role_ids]
    counts = Counter()
    for answer in answers:
        if answer["id"] not in numeric_by_answer:
            checks = []
            if "facts" in arguments and not source_stamp:
                checks = numeric_evidence(answer["text"], verified)["checks"]
            elif current:
                checks = _reviewed_numbers(answer, submission["claimCoverage"])
            numeric_by_answer[answer["id"]] = checks
        checks = numeric_by_answer[answer["id"]]
        if attribution_status is not None:
            checks = [
                check
                for check in checks
                if not any(e["factId"] in excluded_role_ids for e in check["evidence"])
                and not any(
                    item["answerId"] == answer["id"]
                    and check["start"] < item["claimSpan"]["end"]
                    and item["claimSpan"]["start"] < check["end"]
                    for item in pending_roles
                )
            ]
            numeric_by_answer[answer["id"]] = checks
        if not current and (
            source_stamp or source_check or posting_status or attribution_status
        ):
            continue
        patches = _patches(
            {
                "answerId": answer["id"],
                "text": answer["text"],
                "facts": facts,
                "limit": limits_by_id[answer["id"]],
            },
            verified,
            checks,
        )
        counts.update(
            p["reasonType"]
            for p in patches
            if not any(
                item["answerId"] == answer["id"]
                and p["start"] < item["claimSpan"]["end"]
                and item["claimSpan"]["start"] < p["end"]
                for item in pending_roles
            )
        )
    if any(row["exceedsLimit"] for row in metrics) or submission["counts"]["blocking"]:
        verdict = "BLOCKED"
    elif verdict == "READY" and (
        not current
        or submission["formatVerdict"] != "ready"
        or submission["counts"]["warnings"]
        or submission["claimCoverage"]["status"] in {"mismatch", "review_required"}
        or any(
            check["status"] != "matched"
            for checks in numeric_by_answer.values()
            for check in checks
        )
        or withdrawn
        or attribution_status in ("unverified", "review_required")
    ):
        verdict = "NEEDS_FIX"
    summary = {
        "candidateCount": sum(counts.values()),
        "byReason": dict(sorted(counts.items())),
    }
    if "acceptedSelections" in arguments:
        summary.update(_check_accepted_selections(arguments, current))
    defense = _defense_pack(
        arguments, verified, numeric_by_answer, current, pending_roles
    )
    result = {
        "finalVerdict": verdict,
        "reviewStatus": status,
        "answerMetrics": metrics,
        "patchSummary": summary,
        "interviewDefensePack": defense,
        "markdownSummary": _markdown(
            arguments,
            verdict,
            metrics,
            summary,
            defense,
            status,
            posting_status,
            attribution_status,
        ),
    }
    if posting_status is not None:
        result["postingContextStatus"] = posting_status
        if receipt and "questionCoverageStatus" in receipt:
            result["questionCoverageStatus"] = receipt["questionCoverageStatus"]
    if attribution_status is not None:
        result["attributionStatus"] = attribution_status
    return result
