"""Compare explicit Korean essay requests to evidence in the submitted answers."""

import hashlib
import json
import re

from .mcp_contract import COMPACT_QUOTES, ToolFailure, normalize_text
from .mcp_privacy import mask_identifiers
from .mcp_wire import canonical_references

RULE_VERSION = "question-coverage-1"

# The request and the evidence use different vocabularies. Merely repeating
# the question or promising a future action cannot establish an answer.
_REQUESTS = {
    "other_view": re.compile(
        r"(?:상대(?:방)?|동료|팀원)(?:의|이|가|은|는)?\s*(?:(?:어떤|제시한|주장한)\s*)?(?:의견|입장|주장|제안)"
    ),
    "agreement_basis": re.compile(
        r"(?:최종\s*)?(?:합의|조율|의사\s*결정)(?:에\s*(?:사용한|이른)|한|의)?\s*(?:기준|근거)|어떤\s*기준으로\s*합의"
    ),
    "failure_event": re.compile(
        r"실패(?:한|했던|를\s*겪은)?\s*(?:경험|사례|상황|이유|원인)|실패와"
    ),
    "recurrence_prevention": re.compile(
        r"재발\s*(?:을\s*)?(?:방지(?:를\s*위한|하기\s*위한)?|막기\s*위한)\s*(?:절차|방안|대책|조치|과정)?"
    ),
}
_ANSWER_RULES = {
    "other_view": re.compile(
        r"(?:상대(?:방)?|동료|팀원|담당자)(?:은|는|이|가)\s+.{2,100}?(?:제안|우선|선호|주장|요청|반대|중시|원했|원한다)"
    ),
    "agreement_basis": re.compile(
        r".{2,45}?(?:을|를)\s*(?:판단\s*)?기준(?:으로|으로\s*삼아)|(?:비용|영향도|위험도|안전성|일정|신뢰성|속도|긴급도)\s*(?:을|를)?\s*(?:우선|비교|고려)"
    ),
    "failure_event": re.compile(
        r"(?:자료|검수|일정|기록|배포|인계|설계|검증|처리|요구사항|시험|테스트|작업|출시|목표|납기|일자|서비스|재료|계약|행사|예산).{0,65}?(?:누락|실패|지연|중단|미달|빠뜨|빠졌|놓쳤|넘겼|놓치|못했)"
    ),
    "recurrence_prevention": re.compile(
        r"(?:체크\s*리스트|확인\s*표|점검\s*표|이중\s*(?:검토|검증)|자동\s*(?:검증|점검)|재검토\s*절차|교차\s*검토|검수\s*단계).{0,65}?(?:도입|추가|마련|적용|검토|바꾸|바꿨|바꾸었|운영|의무화|만들|만들었)"
    ),
}
_DECIDED = re.compile("합의|결정|채택|선택|정했|정하였|조율")
_COMPLETED = re.compile("했|됐|였|았|었|졌|놓쳤|넘겼|바꿨|했습|했다|했다가")
_NOT_EVIDENCE = re.compile(
    r"겠습|예정|계획입니다|하지\s*않|하지\s*못|한\s*적(?:이|은)?\s*없|(?<![가-힣])안\s*했"
    r"|(?:실패|누락|지연|의견|제안|합의|도입)(?:은|는|이|가|한\s*일이)?\s*없|해\s*주세요|하세요|하십시오|[?？]"
)
_REQUEST_FRAMING = re.compile(
    r"자세히|구체적으로|각각|함께|대하여|대해|무엇이었으며|무엇이었는지|어떠했는지"
    r"|설명|서술|작성|기술|제시|소개|적어|적고|쓰고|써|하고|해|하세|하십"
    r"|주세요|주십시오|시오|주시기|바랍니다|요|및"
    r"|공백\s*(?:포함|제외)|(?:최대|최소)?\s*[\d,]+\s*(?:자|줄|바이트)\s*(?:이내|이상)?"
    r"|[을를은는이가의와과도]|[\s.,:：?!？;·~()/（）\[\]]+"
)
_EARLIER_REQUEST = re.compile(
    r"(?:[가-힣](?:와|과)|또는|및)\s*$|(?:작성|설명|적|서술|제시)하고|[,;]"
)
_SENTENCE = re.compile(r"[^.!?。！？\r\n]+[.!?。！？]*")


def _span(safe_text, start, end):
    span = {"start": start, "end": end}
    if not COMPACT_QUOTES and end - start <= 80:
        span["quote"] = safe_text[start:end]
    return span


def _requests(posting, question):
    sources = question.get("sources") or []
    if not sources or not (ref := sources[0].get("sourceRef")):
        return {}, True
    offset = ref["start"]
    prompt = posting[offset : ref["end"]]
    if prompt != sources[0]["quote"]:
        return {}, True
    elements = {}
    ambiguous = posting.count(prompt) > 1
    matches_by_position = []
    for name, pattern in _REQUESTS.items():
        matches = list(pattern.finditer(prompt))
        if matches:
            m = matches[0]
            elements[name] = _span(posting, offset + m.start(), offset + m.end())
            ambiguous |= len(matches) > 1
            matches_by_position.extend(m.span() for m in matches)
    if matches_by_position:
        matches_by_position.sort()
        first = matches_by_position[0][0]
        ambiguous |= bool(_EARLIER_REQUEST.search(prompt[:first]))
        # Only recognised connective/request/limit language may remain between
        # or after the supported objects. An unfamiliar third request is manual.
        cursor = first
        for start, end in matches_by_position:
            ambiguous |= bool(_REQUEST_FRAMING.sub("", prompt[cursor:start]))
            cursor = end
        ambiguous |= bool(_REQUEST_FRAMING.sub("", prompt[cursor:]))
    return dict(sorted(elements.items(), key=lambda kv: kv[1]["start"])), ambiguous


def requested_elements(question, posting_text):
    elements, _ = _requests(normalize_text(posting_text), question)
    return [
        {"id": name, "start": span["start"], "end": span["end"]}
        for name, span in elements.items()
    ]


def _answer_evidence(text, safe, prompts):
    evidence = {}
    for sentence in _SENTENCE.finditer(text):
        sample = sentence[0].strip()
        if not sample or _NOT_EVIDENCE.search(sample) or not _COMPLETED.search(sample):
            continue
        if any(sample.rstrip(".。") in prompt for prompt in prompts):
            continue
        for name, pattern in _ANSWER_RULES.items():
            if name in evidence or not pattern.search(sample):
                continue
            if name == "agreement_basis" and not _DECIDED.search(sample):
                continue
            start = sentence.start() + len(sentence[0]) - len(sentence[0].lstrip())
            evidence[name] = _span(safe, start, start + len(sample))
    return evidence


def confirmed_unscoped_ids(
    posting_text, all_canonical_questions, selected_role, confirmation
):
    """Validate the complete user selection against this edition's unlabeled rows."""
    from .mcp_posting import _posting_source_id

    role = normalize_text(selected_role or "").strip()
    if (
        not confirmation
        or not role
        or role != normalize_text(confirmation["selectedRole"]).strip()
    ):
        return None
    normalized = normalize_text(posting_text)
    digest = _posting_source_id(normalized)
    if canonical_references(confirmation["postingDigest"], "postingDigest") != digest:
        return None
    chosen = set(confirmation["questionIds"])
    if len(chosen) != len(confirmation["questionIds"]):
        return None
    anchored = set()
    for q in all_canonical_questions:
        if q["id"] not in chosen or q["scope"] != "unscoped" or q.get("role"):
            continue
        sources = q.get("sources", [])
        if sources and all(
            (ref := source.get("sourceRef"))
            and canonical_references(ref["sourceId"], "sourceId") == digest
            and ref["view"] == "provided_text"
            and 0 <= ref["start"] < ref["end"] <= len(normalized)
            and normalized[ref["start"] : ref["end"]] == source["quote"]
            for source in sources
        ):
            anchored.add(q["id"])
    return chosen if anchored == chosen else None


def _review_key(posting_hash, question, answer, selected_role, confirmed_scope):
    values = [
        RULE_VERSION,
        posting_hash,
        question["id"],
        question.get("role"),
        question.get("scope"),
        question.get("required"),
        selected_role,
        answer.get("id"),
        answer.get("text"),
    ]
    if question["scope"] == "unscoped":
        values.append(sorted(confirmed_scope))
    return hashlib.sha256(
        json.dumps(values, ensure_ascii=False, separators=(",", ":")).encode()
    ).hexdigest()[:32]


def _manual_check(row, declarations, text):
    """Stale confirmations have no authority over a new draft."""
    elements = {item["id"]: item for item in row["elements"]}
    seen = set()
    for declaration in declarations:
        if declaration["reviewKey"] != row["reviewKey"]:
            continue
        element_id = declaration.get("elementId")
        element = elements.get(element_id)
        decision = declaration["decision"]
        if element_id in seen or (element_id is not None and element is None):
            raise ToolFailure(
                "INVALID_ARGUMENT", "arguments.reviewOptions.confirmations"
            )
        seen.add(element_id)
        if element is None:
            if row["status"] not in ("not_assessed", "ambiguous") or not text.strip():
                raise ToolFailure(
                    "INVALID_ARGUMENT", "arguments.reviewOptions.confirmations"
                )
            row["manualStatus"] = decision
        else:
            if decision == "confirmed":
                start, end = declaration.get("start", -1), declaration.get("end", -1)
                if not (
                    0 <= start < end <= len(text) and text[start:end].strip(" *\t\r\n")
                ):
                    raise ToolFailure(
                        "INVALID_ARGUMENT", "arguments.reviewOptions.confirmations"
                    )
                element["answer"] = _span(text, start, end)
            element["manualStatus"] = decision


def _needs_review(row):
    if row["manualStatus"] == "missing" or (
        row["status"] in ("ambiguous", "not_assessed")
        and row["manualStatus"] != "confirmed"
    ):
        return True
    return any(
        e["manualStatus"] == "missing"
        or (e["status"] != "addressed" and e["manualStatus"] != "confirmed")
        for e in row["elements"]
    )


def _swaps(questions, rows, answers, evidence, confirmed_scope):
    from .style_rules import count_text

    # Both directions must be unique among ALL full matches (also those that
    # happen to be in a correct slot already). Partial matches are not moves.
    eligible = [
        r
        for q, r in zip(questions, rows)
        if (q["scope"] == "role" or q["id"] in confirmed_scope)
        and r["elements"]
        and r["status"] != "ambiguous"
    ]
    limits = {q["id"]: q.get("limit") or {} for q in questions}
    targets = {}
    for row in eligible:
        required = {e["id"] for e in row["elements"]}
        targets[row["questionId"]] = [
            qid
            for qid in answers
            if qid != row["questionId"] and required <= evidence[qid].keys()
        ]
    by_id = {r["questionId"]: r for r in eligible}
    candidates = []
    for row in eligible:
        left = row["questionId"]
        if len(targets[left]) != 1:
            continue
        right = targets[left][0]
        if targets.get(right) != [left] or left >= right:
            continue
        if any(
            left in sources or right in sources
            for qid, sources in targets.items()
            if qid not in (left, right)
        ):
            continue
        pair = [row, by_id[right]]
        if any(
            e["status"] == "addressed" or e["manualStatus"] != "unconfirmed"
            for r in pair
            for e in r["elements"]
        ):
            continue
        refs = []
        for dest, source in zip(pair, (right, left)):
            for elem in dest["elements"]:
                span = evidence[source][elem["id"]]
                refs.append(
                    {
                        "questionId": dest["questionId"],
                        "answerId": answers[source]["id"],
                        "elementId": elem["id"],
                        "start": span["start"],
                        "end": span["end"],
                    }
                )
        candidates.append(
            {
                "questionIds": [left, right],
                "answerIds": [answers[left]["id"], answers[right]["id"]],
                "lengthsAfter": [
                    count_text(
                        answers[right]["text"],
                        {"includeSpaces": limits[left].get("includeSpaces")},
                    )["chars"],
                    count_text(
                        answers[left]["text"],
                        {"includeSpaces": limits[right].get("includeSpaces")},
                    )["chars"],
                ],
                "missingAfter": [0, 0],
                "evidence": refs,
            }
        )
    return candidates


def assess_question_coverage(
    posting_text, questions, answers, options, *, confirmed_scope=None
):
    """Assess canonical questions from the current snapshot and selected role."""
    posting = normalize_text(posting_text)
    posting_hash = hashlib.sha256(posting.encode()).hexdigest()
    if confirmed_scope is None:
        confirmed_scope = (
            confirmed_unscoped_ids(
                posting,
                questions,
                options.get("selectedRole"),
                options.get("confirmedScope"),
            )
            or set()
        )
    by_id = {answer["questionId"]: answer for answer in answers}
    prompts = [q["text"] for q in questions]
    safe = {qid: mask_identifiers(a["text"]) for qid, a in by_id.items()}
    evidence = {
        qid: _answer_evidence(a["text"], safe[qid], prompts) for qid, a in by_id.items()
    }
    rows = []
    unresolved = 0
    for question in questions:
        qid = question["id"]
        answer = by_id.get(qid, {})
        requests, ambiguous = _requests(posting, question)
        elements = []
        for name, request in requests.items():
            match = evidence.get(qid, {}).get(name)
            elements.append(
                {
                    "id": name,
                    "request": request,
                    "answer": match,
                    "status": "addressed" if match else "needs_input",
                    "manualStatus": "unconfirmed",
                }
            )
        status = (
            "not_assessed"
            if not elements
            else "ambiguous"
            if ambiguous
            else ("addressed" if all(e["answer"] for e in elements) else "needs_input")
        )
        row = {
            "questionId": qid,
            "answerId": answer.get("id"),
            "status": status,
            "reviewKey": _review_key(
                posting_hash,
                question,
                answer,
                options.get("selectedRole") or "",
                confirmed_scope,
            ),
            "manualStatus": "unconfirmed",
            "totalElements": len(elements),
            "omittedElements": 0,
            "elements": elements,
        }
        _manual_check(
            row,
            [c for c in options.get("confirmations", []) if c["questionId"] == qid],
            safe.get(qid, ""),
        )
        if question.get("required") is not False or answer.get("text", "").strip():
            unresolved += int(_needs_review(row))
        rows.append(row)
    swaps = _swaps(questions, rows, by_id, evidence, confirmed_scope)
    focus = options.get("focusElementIds")
    for row in rows:
        if focus:
            if not set(focus) <= {e["id"] for e in row["elements"]}:
                raise ToolFailure(
                    "QUESTION_MISMATCH", "arguments.reviewOptions.focusElementIds"
                )
            row["elements"] = [e for e in row["elements"] if e["id"] in focus]
        else:
            row["elements"] = row["elements"][:3]
        row["omittedElements"] = row["totalElements"] - len(row["elements"])
    return {
        "status": "review_required"
        if unresolved or swaps or not questions
        else "checked",
        "unresolvedCount": unresolved,
        "totalQuestions": len(rows),
        "omittedQuestions": max(0, len(rows) - 3),
        "items": rows[:3],
        "swapCandidates": swaps[:5],
        "totalSwaps": len(swaps),
    }


def focused_coverage(text, options):
    from .mcp_posting import import_job_posting

    posting = options["postingText"]
    questions = import_job_posting({"text": posting})["questions"]
    role = normalize_text(options.get("selectedRole") or "").strip()
    confirmed_scope = confirmed_unscoped_ids(
        posting, questions, role, options.get("confirmedScope")
    )
    if "confirmedScope" in options and confirmed_scope is None:
        raise ToolFailure("QUESTION_MISMATCH", "arguments.reviewOptions.confirmedScope")
    confirmed_scope = confirmed_scope or set()
    selected = [
        q
        for q in questions
        if q["id"] == options["focusQuestionId"]
        and (
            q["scope"] == "common"
            or q["scope"] == "role"
            and q["role"] == role
            or q["id"] in confirmed_scope
        )
    ]
    if not selected:
        raise ToolFailure(
            "QUESTION_MISMATCH", "arguments.reviewOptions.focusQuestionId"
        )
    answer = {"id": options["answerId"], "questionId": selected[0]["id"], "text": text}
    return assess_question_coverage(
        posting, selected, [answer], options, confirmed_scope=confirmed_scope
    )
