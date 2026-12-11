"""Check the declared scope and explicit submission rules for one application."""

import hashlib
import json
import re
import unicodedata
from collections import Counter
from itertools import combinations

from .mcp_contract import ToolFailure, normalize_text
from .mcp_form_comparison import compare_form
from .mcp_privacy import resident_id_findings
from .question_types import QUESTION_LABEL, REQUIREMENT_LABEL, parse_limit
from .style_rules import (
    apply_source_to_checks,
    count_evidence,
    count_text,
    percentage_evidence,
    split_sentences,
    unit_evidence,
)

CHECKS = (
    "char_limit",
    "missing_question",
    "resident_id",
    "blind_info",
    "organization",
    "duplicate",
    "numeric_evidence",
)
FINDING_LIMIT = 10
QUOTE_LIMIT = 500
CLAIM_DETAIL_LIMIT = 3
CLAIM_TOKEN_LIMIT = 80
SOURCES = ("posting", "user_confirmed")
UNITS = (
    ("chars", "자", "minChars", "maxChars"),
    ("bytes", "바이트", "minBytes", "maxBytes"),
    ("lines", "줄", "minLines", "maxLines"),
)
BLIND_PATTERNS = {
    "birth": re.compile(
        r"(?<!\d)(?:19|20)\d{2}년\s*(?:(?:0?[1-9]|1[0-2])월\s*)?생"
        r"|(?:생년월일|나이)\s*[:：]\s*(?:\d{4}[-./]\d{1,2}[-./]\d{1,2}|(?:만\s*)?\d{1,3}\s*세?)"
        r"|(?:저는|제\s*나이는)\s+만\s*\d{1,3}\s*세"
    ),
    "gender": re.compile(
        r"성별\s*[:：]\s*(?:남성?|여성?)\b|저는\s+(?:남성|여성)(?=입니다|으로)"
    ),
    "school": re.compile(
        r"[가-힣A-Za-z0-9]{2,}(?:대학교|고등학교|전문대(?:학교)?)\s*(?:졸업|재학)"
        r"|(?:학교명|출신학교)\s*[:：]\s*[^\r\n.,]{1,60}"
    ),
    "family": re.compile(
        r"(?:가족관계|부모\s*직업)\s*[:：]\s*[^\r\n.,]{1,60}|(?:제|저의)\s+(?:부모님|아버지|어머니|형제|자매)"
    ),
    "region": re.compile(
        r"(?:출신지|본적|고향)\s*[:：]\s*[^\r\n.,]{1,60}|저는\s+[가-힣]{2,12}\s*출신"
    ),
    "physical": re.compile(
        r"(?:키|신장|체중|몸무게)\s*[:：]\s*\d{2,3}(?:\.\d+)?\s*(?:cm|kg|㎝|㎏)",
        re.IGNORECASE,
    ),
    "photo": re.compile(r"(?:증명사진|지원자\s*사진)\s*[:：][ \t]*(?:첨부|제출|포함)"),
}
ORG_LABEL = re.compile(
    r"(?m)^[ \t]*(?:지원\s*(?:회사|기관|기업)|입사\s*희망\s*(?:회사|기관))\s*[:：][ \t]*(?P<name>[^\r\n]{1,80})"
)
ORG_LEGAL = r"(?:[（(]주[）)]|㈜|주식회사|재단법인|사단법인|유한회사)"
ORG_RECIPIENT = re.compile(
    rf"(?<![\w-])(?P<name>(?:{ORG_LEGAL}\s*)?"
    rf"[가-힣A-Za-z0-9][가-힣A-Za-z0-9&.·-]{{1,39}}(?:[ \t]*{ORG_LEGAL})?)"
    r"에\s+(?:지원(?:했|합|하겠|한\s*이유)|입사(?:하고|를\s*희망))"
)
ORG_AFFIX = re.compile(rf"^{ORG_LEGAL}|{ORG_LEGAL}$")
GENERIC_ORG = frozenset(
    {"회사", "귀사", "당사", "기업", "기관", "여기", "해당회사", "해당기업"}
)
ORG_SUFFIXES = ("은행", "공단", "대학교", "재단", "협회", "공사")
TEMPLATE_LINE = re.compile(
    r"^(?:자기소개서|문항|질문|답변|작성\s*요령)\s*(?:\d+\s*)?[:：]"
)


def _role_status(question, selected_role):
    if question["scope"] == "common" and not question.get("role"):
        return "confirmed"
    if question["scope"] == "role":
        role = normalize_text(question.get("role") or "").strip()
        if role and selected_role:
            return "confirmed" if role == selected_role else "other"
    return "unknown"


def _application_mapping(application, answers):
    selected_role = normalize_text(application.get("selectedRole") or "").strip()
    questions = {}
    statuses = {}
    for index, question in enumerate(application["questions"]):
        question_id = question["id"]
        role_status = _role_status(question, selected_role)
        if question_id in questions or role_status == "other":
            raise ToolFailure(
                "QUESTION_MISMATCH",
                f"arguments.application.questions[{index}].id",
                "문항이 중복되었거나 선택한 직무의 문항과 일치하지 않습니다.",
            )
        questions[question_id] = question
        statuses[question_id] = role_status

    by_question = {}
    for index, answer in enumerate(answers):
        question_id = answer.get("questionId")
        if question_id not in questions or question_id in by_question:
            raise ToolFailure(
                "QUESTION_MISMATCH",
                f"arguments.answers[{index}].questionId",
                "등록된 문항과 답변 간 연결이 필요합니다.",
            )
        by_question[question_id] = answer
    return questions, statuses, by_question


def _bind_posting_sources(application, questions, *, inspect_inventory=False):
    posting_text = application.get("postingText")
    if posting_text is None:
        return questions, set(), None

    from .mcp_posting import resolve_posting_question_snapshot

    sources, edition = resolve_posting_question_snapshot(
        posting_text, list(questions.values()), inspect_inventory=inspect_inventory
    )
    bound = {}
    for question_id, question in questions.items():
        if question_id in sources:
            bound[question_id] = dict(question, sources=sources[question_id])
        else:
            # An unmatched source cannot establish posting-derived rules.
            bound[question_id] = dict(question, sources=[])
    return bound, set(sources), edition


def _requirements(question):
    return list(
        dict.fromkeys(source["requirementId"] for source in question.get("sources", []))
    )[:10]


def _current_blind_policy(policy, edition):
    """A posting-sourced rule must agree with the current edition, including its basis."""
    from .mcp_content_guard import project_result

    rules = edition.get("submissionRules", {})
    basis = rules.get("blindBasis")
    mode = rules.get("blindMode")
    kinds = rules.get("blindKinds", [])
    matches = (
        bool(basis)
        and policy.get("blindMode") == mode
        and set(policy.get("blindKinds", [])) == set(kinds)
        and policy.get("quote")
        in (basis, project_result({"blindBasis": basis})["blindBasis"])
    )
    return {**policy, "blindMode": mode, "blindKinds": kinds, "quote": basis}, matches


def _review_posting(
    arguments, questions, rebound, edition, scope, canonical_scope, submission
):
    """Bind the selected question inventory and any content assessment to this edition."""
    from .mcp_submission_pack import posting_context_digest

    app = arguments["application"]
    role = app.get("selectedRole") or ""
    text = app.get("postingText", "")
    title = arguments.get("postingContext", {}).get(
        "postingTitle", edition.get("title")
    )
    canonical = edition.get("questions", [])
    scoped = [q for q in canonical if canonical_scope[q["id"]] == "confirmed"]
    ids = {q["id"] for q in scoped}
    inventory_ok = (
        bool(ids)
        and ids == rebound == set(questions)
        and app["questionSetStatus"] == "confirmed"
        and all(state != "unknown" for state in canonical_scope.values())
        and all(state == "confirmed" for state in scope.values())
    )
    for original in scoped:
        supplied = questions.get(original["id"], {})
        if original["required"] is not None and original["required"] != supplied.get(
            "required"
        ):
            inventory_ok = False
        limit = original.get("limit")
        if limit and any(
            (supplied.get("limit") or {}).get(k) != v
            for k, v in limit.items()
            if k != "quote"
        ):
            inventory_ok = False
    receipt = {
        "inventoryStatus": "confirmed" if inventory_ok else "unverified",
        "contextDigest": posting_context_digest(
            text, title, arguments.get("organization", ""), role
        )
        if text and title
        else None,
    }
    coverage = None
    if options := arguments.get("reviewOptions"):
        from .mcp_question_coverage import assess_question_coverage

        coverage = assess_question_coverage(
            text, scoped, arguments["answers"], {**options, "selectedRole": role}
        )
        receipt["questionCoverageStatus"] = coverage["status"]
        receipt["unresolvedCount"] = coverage["unresolvedCount"]
    submission["postingReview"] = receipt
    if submission["verdict"] == "ready" and (
        not inventory_ok
        or not receipt["contextDigest"]
        or receipt.get("questionCoverageStatus") == "review_required"
    ):
        submission["verdict"] = "needs_fix"
    return coverage


def _canonical_scope(application, canonical, scope, rebound, confirmation):
    """Apply a user's edition-bound selection only to anchored, unlabeled questions."""
    role = normalize_text(application.get("selectedRole") or "").strip()
    statuses = {q["id"]: _role_status(q, role) for q in canonical or []}
    if confirmation is not None:
        from .mcp_question_coverage import confirmed_unscoped_ids

        selected = confirmed_unscoped_ids(
            application.get("postingText", ""), canonical or [], role, confirmation
        )
        if selected is None:
            return dict.fromkeys(statuses, "unknown")
        anchored = {
            q["id"]
            for q in application["questions"]
            if q["id"] in rebound and all("sourceRef" in s for s in q["sources"])
        }
        for q in canonical or []:
            qid = q["id"]
            if q["scope"] == "unscoped":
                statuses[qid] = "confirmed" if qid in selected else "other"
                if qid in scope and qid in anchored:
                    scope[qid] = statuses[qid]
    return statuses


def _finding(question, severity, detail, fix, answer=None, **reference):
    result = {
        "questionId": question["id"],
        "severity": severity,
        "detail": detail,
        "fix": fix,
        **reference,
    }
    if answer:
        result["answerId"] = answer["id"]
    requirement_ids = _requirements(question)
    if requirement_ids:
        result["requirementIds"] = requirement_ids
    return result


def _reference(text, start, end, *, original=None):
    end = min(end, start + QUOTE_LIMIT)
    quote = text[start:end]
    reference = {"quote": quote, "start": start, "end": end}
    if original is not None and quote != original[start:end]:
        reference["redacted"] = True
    return reference


def _confirmed_source(rule):
    return rule.get("source") in SOURCES and bool((rule.get("quote") or "").strip())


def _requirement_basis(question):
    required = question["required"]
    if required is None:
        return None
    if question.get("requiredSource") == "user_confirmed":
        return question["text"]
    for source in question.get("sources", []):
        quote = source["quote"]
        number_label = QUESTION_LABEL.match(quote)
        body = quote[number_label.end() :].strip() if number_label else quote
        marker = REQUIREMENT_LABEL.match(body)
        if marker and ((marker["status"] or marker["bracket"]) == "필수") == required:
            return quote
    return None


def _posted_limit_quote(question, rule, *, rebound):
    source_text = "\n".join(source["quote"] for source in question.get("sources", []))
    posted_rule = parse_limit(source_text)
    if posted_rule is None:
        return None
    fields = ("status", "includeSpaces", "byteEncoding") + tuple(
        name for _, _, lower, upper in UNITS for name in (lower, upper)
    )
    if not rebound:
        fields += ("quote",)
    if all(posted_rule.get(name) == rule.get(name) for name in fields):
        return posted_rule["quote"]
    return None


def _format_findings(question, answer, *, rebound, raw_bytes=False):
    rule = question.get("limit")
    if not rule or not _confirmed_source(rule):
        return [], False
    source_quote = (
        _posted_limit_quote(question, rule, rebound=rebound)
        if rule["source"] == "posting"
        else rule["quote"]
    )
    if not source_quote:
        return [], False
    bounds = [
        (unit, label, rule.get(low), rule.get(high)) for unit, label, low, high in UNITS
    ]
    has_bounds = any(low is not None or high is not None for _, _, low, high in bounds)
    if rule["status"] == "unrestricted":
        return [], not has_bounds
    if rule["status"] != "confirmed" or not has_bounds:
        return [], False
    include_spaces = rule.get("includeSpaces")
    encoding = rule.get("byteEncoding")
    measured = count_text(
        answer["text"],
        {"includeSpaces": include_spaces, "byteEncoding": encoding or "utf8"},
    )
    if raw_bytes and encoding:
        source = (
            answer["text"]
            if include_spaces is not False
            else answer["text"].replace(" ", "")
        )
        try:
            measured["bytes"] = len(source.encode(encoding))
            measured["status"] = "ok"
        except UnicodeEncodeError:
            measured["status"] = "unencodable"
            measured["bytes"] = None
    findings = []
    fully_checked = True
    for unit, label, lower, upper in bounds:
        if lower is None and upper is None:
            continue
        if (
            (unit != "lines" and include_spaces is None)
            or (unit == "bytes" and encoding is None)
            or (lower is not None and upper is not None and lower > upper)
        ):
            fully_checked = False
            continue
        value = measured[unit]
        if value is None:
            continue
        if upper is not None and value > upper:
            difference = value - upper
            detail, fix = (
                f"실측 {value}{label}, 최대 {upper}{label}입니다.",
                f"{difference}{label} 축소가 필요합니다.",
            )
        elif lower is not None and value < lower:
            difference = lower - value
            detail, fix = (
                f"실측 {value}{label}, 최소 {lower}{label}입니다.",
                f"{difference}{label} 이상 보완이 필요합니다.",
            )
        else:
            continue
        findings.append(
            _finding(
                question,
                "blocking",
                detail,
                fix,
                answer,
                sourceQuote=source_quote[:QUOTE_LIMIT],
            )
        )
    if encoding == "cp949" and measured["status"] == "unencodable":
        findings.append(
            _finding(
                question,
                "blocking",
                "명시된 CP949 인코딩으로 표현할 수 없는 문자가 있습니다.",
                "지원 양식에서 허용되는 문자로 대체가 필요합니다.",
                answer,
                sourceQuote=source_quote[:QUOTE_LIMIT],
            )
        )
    return findings, fully_checked


def _resident_findings(question, answer, safe):
    findings = []
    for start, end, high_confidence in resident_id_findings(answer["text"]):
        detail = (
            "주민등록번호 형식이 확인됐습니다."
            if high_confidence
            else "개인식별번호로 보이는 표기의 확인이 필요합니다."
        )
        findings.append(
            _finding(
                question,
                "blocking" if high_confidence else "warning",
                detail,
                "개인식별번호에 해당하면 삭제가 필요합니다.",
                answer,
                redacted=True,
                **_reference(safe, start, end),
            )
        )
    return findings


def _blind_findings(question, answer, safe, policy):
    findings = []
    for kind in dict.fromkeys(policy["blindKinds"]):
        for match in BLIND_PATTERNS[kind].finditer(safe):
            findings.append(
                _finding(
                    question,
                    "warning",
                    "확인한 블라인드 정책의 적용 대상일 수 있습니다.",
                    "공고의 블라인드 표기 기준과 삭제 대상인지 확인이 필요합니다.",
                    answer,
                    sourceQuote=policy["quote"][:QUOTE_LIMIT],
                    **_reference(
                        safe, match.start(), match.end(), original=answer["text"]
                    ),
                )
            )
    return findings


def _company_name(name):
    normalized = unicodedata.normalize("NFKC", name).casefold()
    return ORG_AFFIX.sub("", "".join(normalized.split()).strip(".!?"))


def _addressee_findings(question, answer, safe, names):
    findings_by_span = {}
    observed = False
    for pattern in (ORG_LABEL, ORG_RECIPIENT):
        for match in pattern.finditer(safe):
            shown = match["name"].rstrip(" \t.!?")
            name = _company_name(shown)
            if not name or name in GENERIC_ORG or name in names:
                continue
            if pattern is ORG_RECIPIENT and not (
                ORG_AFFIX.search(unicodedata.normalize("NFKC", shown))
                or any(
                    len(name) > len(suffix) and name.endswith(suffix)
                    for suffix in ORG_SUFFIXES
                )
            ):
                continue
            observed = True
            if not names:
                continue
            start = match.start("name")
            end = start + len(shown)
            if shown != answer["text"][start:end]:
                continue
            findings_by_span[(start, end)] = _finding(
                question,
                "warning",
                "지원 대상으로 적은 이름이 확인된 채용 기관명과 다릅니다.",
                "지원 회사명 또는 공식 별칭인지 확인이 필요합니다.",
                answer,
                **_reference(safe, start, end),
            )
    return list(findings_by_span.values()), observed


def _record_sentences(index, question, answer, safe):
    seen = set()
    for part in split_sentences(safe):
        sentence = part["text"]
        key = "".join(unicodedata.normalize("NFKC", sentence).casefold().split())
        if (
            len(key) < 25
            or not part["prose"]
            or TEMPLATE_LINE.match(sentence)
            or key in seen
            or sentence != answer["text"][part["start"] : part["end"]]
        ):
            continue
        seen.add(key)
        index.setdefault(key, []).append((question, answer, safe, part))


def _duplicates(index):
    for occurrences in index.values():
        for first, second in combinations(occurrences, 2):
            question, answer, safe, part = first
            other_question, other_answer, other_text, other_part = second
            yield _finding(
                question,
                "warning",
                "서로 다른 문항에 실질 문장이 중복되어 있습니다.",
                "문항별 경험의 적절성 확인과 다른 관점 또는 사례가 필요합니다.",
                answer,
                related={
                    "questionId": other_question["id"],
                    "answerId": other_answer["id"],
                    **_reference(other_text, other_part["start"], other_part["end"]),
                },
                **_reference(safe, part["start"], part["end"]),
            )


def _numeric_findings(question, answer, safe, numeric, *, metric=False):
    findings = []
    for check in numeric["checks"]:
        if check["status"] == "matched":
            continue
        ids = list(dict.fromkeys(item["factId"] for item in check["evidence"]))[:10]
        if check["status"] == "mismatch":
            detail = f"확인한 사실은 {check['replacement']}입니다."
            fix = "시험 대상·기간의 일치 여부와 수치 확인이 필요합니다."
        else:
            detail = "시험 건수의 근거를 현재 확인된 사실로 대조하기 어렵습니다."
            fix = "시험 대상, 횟수, 기간에 대응하는 확인된 사실이 필요합니다."
        if metric or not check["claim"].endswith("건"):
            if check["status"] != "mismatch":
                detail = "현재 확인된 사실에서 같은 범위의 수치를 확인하기 어렵습니다."
            fix = "측정 대상·단위·기간과 원문 수치의 확인이 필요합니다."
        reference = _reference(safe, check["start"], check["end"])
        if ids:
            reference["factIds"] = ids
        findings.append(_finding(question, "warning", detail, fix, answer, **reference))
    return findings


def _claim_coverage(claims):
    counts = Counter(claim["status"] for claim in claims)
    priority = ("mismatch", "review_required", "matched")
    details = []
    for status in priority:
        for claim in claims:
            if claim["status"] != status or len(claim["claim"]) > CLAIM_TOKEN_LIMIT:
                continue
            if len(claim.get("replacement", "")) > CLAIM_TOKEN_LIMIT:
                continue
            details.append(
                dict(
                    claim,
                    evidence=[
                        {key: value for key, value in item.items() if key != "quote"}
                        for item in claim["evidence"][:CLAIM_DETAIL_LIMIT]
                        if len(item["quantity"]) <= CLAIM_TOKEN_LIMIT
                    ],
                )
            )
            if len(details) == CLAIM_DETAIL_LIMIT:
                break
        if len(details) == CLAIM_DETAIL_LIMIT:
            break
    return {
        "status": next((status for status in priority if counts[status]), "no_claims"),
        "checked": len(claims),
        "matched": counts["matched"],
        "mismatches": counts["mismatch"],
        "pending": counts["review_required"],
        "checks": details,
        "omittedChecks": len(claims) - len(details),
    }


def _verdict(blocking, warnings, complete):
    return (
        "blocked" if blocking else "needs_fix" if warnings or not complete else "ready"
    )


def _group_check(check_id, findings, status, question_order):
    ordered = sorted(
        findings,
        key=lambda item: (
            item["severity"] != "blocking",
            question_order[item["questionId"]],
            item.get("start", -1),
        ),
    )
    if ordered:
        status = "fail" if ordered[0]["severity"] == "blocking" else "warn"
    return {
        "id": check_id,
        "status": status,
        "findings": ordered[:FINDING_LIMIT],
        "omittedFindings": max(0, len(ordered) - FINDING_LIMIT),
    }


def audit_submission(arguments, safe_texts, source_index=None, source_items=()):
    application = arguments["application"]
    form = arguments.get("formCheck")
    review_posting = "reviewOptions" in arguments or "postingContext" in arguments
    questions, scope, answers = _application_mapping(application, arguments["answers"])
    questions, rebound, edition = _bind_posting_sources(
        application, questions, inspect_inventory=form is not None or review_posting
    )
    canonical = edition.get("questions", []) if edition is not None else None
    canonical_scope = _canonical_scope(
        application,
        canonical,
        scope,
        rebound,
        arguments.get("reviewOptions", {}).get("confirmedScope"),
    )
    question_set = application["questionSetStatus"]
    policy = application["policy"]
    policy_matches = True
    if review_posting and policy["source"] == "posting":
        policy, policy_matches = _current_blind_policy(policy, edition or {})
    blind_mode = policy.get("blindMode")
    blind_kinds = policy.get("blindKinds", [])
    scan_blind_policy = (
        isinstance(blind_mode, bool)
        and _confirmed_source(policy)
        and blind_mode == bool(blind_kinds)
    )
    blind_known = scan_blind_policy and policy_matches
    names = {
        _company_name(name)
        for name in [
            arguments.get("organization", ""),
            *policy.get("organizationAliases", []),
        ]
    } - {""}
    facts = [fact for fact in application.get("facts", []) if fact["verified"]]
    if source_index is not None:
        facts = [fact for fact in facts if fact["id"] in source_index.bound_ids]
    findings = {check_id: [] for check_id in CHECKS}
    checked = []
    claims = []
    sentence_index = {}
    mapping_known = question_set == "confirmed" and bool(questions)
    format_known = mapping_known
    numeric_applicable = False
    org_applicable = bool(names)

    for question_id, question in questions.items():
        answer = answers.get(question_id)
        scoped = scope[question_id] == "confirmed"
        required = question["required"]
        requirement_basis = _requirement_basis(question)
        mapping_known &= scoped and bool(requirement_basis)
        if answer is None:
            if not (scoped and required is False and requirement_basis):
                format_known = False
            if scoped and required is True and requirement_basis:
                findings["missing_question"].append(
                    _finding(
                        question,
                        "blocking",
                        "필수 문항의 답변이 없습니다.",
                        "해당 문항의 답변이 필요합니다.",
                        sourceQuote=requirement_basis[:QUOTE_LIMIT],
                    )
                )
            continue

        length_findings, format_checked = (
            _format_findings(question, answer, rebound=question_id in rebound)
            if scoped
            else ([], False)
        )
        findings["char_limit"].extend(length_findings)
        format_known &= format_checked
        if format_checked:
            checked.append(question_id)
        safe = safe_texts[answer["id"]]
        findings["resident_id"].extend(_resident_findings(question, answer, safe))
        if scan_blind_policy and blind_mode:
            findings["blind_info"].extend(
                _blind_findings(question, answer, safe, policy)
            )
        org_findings, observed = _addressee_findings(question, answer, safe, names)
        findings["organization"].extend(org_findings)
        org_applicable |= observed
        _record_sentences(sentence_index, question, answer, safe)
        counts = count_evidence(safe, facts)
        percentages = percentage_evidence(safe, facts)
        units = unit_evidence(safe, facts)
        if source_index is not None:
            items = [item for item in source_items if item["answerId"] == answer["id"]]
            for result in (counts, percentages, units):
                result["checks"] = apply_source_to_checks(
                    safe, result["checks"], items, facts
                )
            findings["numeric_evidence"].extend(
                _numeric_findings(question, answer, safe, percentages, metric=True)
            )
            numeric_applicable |= bool(percentages["checks"])
        findings["numeric_evidence"].extend(
            _numeric_findings(question, answer, safe, counts)
        )
        numeric_applicable |= bool(counts["checks"])
        findings["numeric_evidence"].extend(
            _numeric_findings(question, answer, safe, units, metric=True)
        )
        numeric_applicable |= bool(units["checks"])
        for row in units["checks"]:
            token = unicodedata.normalize("NFKC", row["claim"])
            kind = "duration" if token.endswith(("년", "개월")) else "metric"
            claims.append(
                dict(row, kind=kind, questionId=question_id, answerId=answer["id"])
            )
        for kind, result in (("test_count", counts), ("percentage", percentages)):
            claims.extend(
                dict(row, kind=kind, questionId=question_id, answerId=answer["id"])
                for row in result["checks"]
            )

    findings["duplicate"].extend(_duplicates(sentence_index))
    statuses = {
        "char_limit": "pass" if format_known else "unknown",
        "missing_question": "pass" if mapping_known else "unknown",
        "resident_id": "pass",
        "blind_info": ("pass" if blind_mode else "not_applicable")
        if blind_known
        else "unknown",
        "organization": ("pass" if names else "unknown")
        if org_applicable
        else "not_applicable",
        "duplicate": "pass" if len(answers) > 1 else "not_applicable",
        "numeric_evidence": "pass" if numeric_applicable else "not_applicable",
    }
    question_order = {question_id: index for index, question_id in enumerate(questions)}
    checks = [
        _group_check(check_id, findings[check_id], statuses[check_id], question_order)
        for check_id in CHECKS
    ]
    blocking = sum(
        item["severity"] == "blocking" for group in findings.values() for item in group
    )
    warnings = sum(len(group) for group in findings.values()) - blocking
    complete = (
        mapping_known
        and format_known
        and blind_known
        and all(item["status"] != "unknown" for item in checks)
    )
    digest_input = {
        key: value for key, value in arguments.items() if key != "formCheck"
    }
    if source_index is not None:
        from .mcp_source_assessment import RULE_VERSION

        digest_input["sourceRuleVersion"] = RULE_VERSION
    reviewed_digest = hashlib.sha256(
        json.dumps(
            digest_input,
            sort_keys=True,
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode("utf-8")
    ).hexdigest()
    submission = {
        "verdict": _verdict(blocking, warnings, complete),
        "formatVerdict": _verdict(
            blocking, warnings - len(findings["numeric_evidence"]), complete
        ),
        "claimCoverage": _claim_coverage(claims),
        "counts": {
            "blocking": blocking,
            "warnings": warnings,
            "passedChecks": sum(item["status"] == "pass" for item in checks),
        },
        "coverage": {
            "questionSetStatus": question_set,
            "requiredMapping": "confirmed" if mapping_known else "unknown",
            "formatPolicy": "confirmed" if format_known else "unknown",
            "blindPolicy": "confirmed" if blind_known else "unknown",
            "targetQuestionIds": [
                question_id
                for question_id in questions
                if scope[question_id] == "confirmed"
            ],
            "checkedQuestionIds": checked,
        },
        "checks": checks,
        "reviewedDigest": reviewed_digest,
    }
    comparison = None
    if form is not None:
        scoped = {qid for qid in questions if scope[qid] == "confirmed"}
        eligible = {qid for qid in scoped if _requirement_basis(questions[qid])}
        expected = dict.fromkeys(qid for qid in questions if qid in scoped)
        inventory_confirmed = question_set == "confirmed"
        if canonical is not None:
            canonical_ids = [
                question["id"]
                for question in canonical
                if canonical_scope[question["id"]] == "confirmed"
            ]
            expected.update(dict.fromkeys(canonical_ids))
            inventory_confirmed &= (
                bool(canonical_ids)
                and set(canonical_ids) == rebound == scoped
                and all(state != "unknown" for state in canonical_scope.values())
            )

        def measure(qid, text):
            failures, checked_format = _format_findings(
                questions[qid],
                {"id": qid, "text": text},
                rebound=qid in rebound,
                raw_bytes=True,
            )
            return "blocked" if failures else "pass" if checked_format else "unknown"

        comparison = compare_form(
            form,
            questions=questions,
            expected=expected,
            eligible=eligible,
            answers=answers,
            safe_texts=safe_texts,
            facts=facts,
            claims=claims,
            reviewed_digest=reviewed_digest,
            measure=measure,
            inventory_confirmed=inventory_confirmed,
            source_index=source_index,
        )
    from .mcp_submission_pack import bind_export_review

    coverage = (
        _review_posting(
            arguments,
            questions,
            rebound,
            edition or {},
            scope,
            canonical_scope,
            submission,
        )
        if review_posting
        else None
    )
    bind_export_review(arguments, submission, questions=questions, checked=checked)
    return submission, comparison, coverage
