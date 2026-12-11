"""Explain confirmed month-level career and credential conditions in the supplied posting."""

import re
from collections import defaultdict
from datetime import date

from .mcp_contract import ToolFailure, normalize_text
from .mcp_posting import _posting_source_id, import_job_posting

_MONTH = (
    r"(?P<{0}year>(?:19|20)\d{{2}})\s*(?:[./-]|년)\s*(?P<{0}month>1[0-2]|0?[1-9])\s*월?"
)
_PERIOD = re.compile(
    _MONTH.format("from")
    + r"\s*(?:[~～–—-]|부터)\s*(?:"
    + _MONTH.format("to")
    + r"|(?P<open>현재|재직\s*중))"
)
_CUTOFF_LABEL = re.compile(r"(?:경력\s*)?산정\s*기준일\s*[:：]")
_CUTOFF = re.compile(
    r"(?:경력\s*)?산정\s*기준일\s*[:：]\s*((?:19|20)\d{2})\s*[./년-]\s*(\d{1,2})\s*[./월-]\s*(\d{1,2})\s*일?(?![\d])"
)
_POLICY = re.compile(
    r"(?:양끝\s*월|시작\s*월과\s*종료\s*월)\s*(?:모두\s*)?포함\s*[,·/]?\s*(?:겹치는\s*달|중복\s*기간|중복\s*월)\s*(?:은\s*)?(?:1회|한\s*번)(?:만)?(?:\s*(?:산정|인정|계산))?"
)
_SPECIAL = re.compile(
    r"시간제|환산|일\s*단위|심사위원|별도\s*(?:심사|산정|인정)|일할|월\s*미만\s*절사|중복\s*(?:기간\s*)?(?:합산|인정)|시작\s*월\s*제외"
)
_THRESHOLD = re.compile(r"(?<![.\d])(\d{1,3})\s*(년|개월)\s*이상")
# Only simple single predicates are supported. Extra clauses need human interpretation.
_PERIOD_PREFIX = re.compile(
    r"(?:[가-힣A-Za-z0-9.+#/-]+\s+)*(?:(?:실무|개발|관련)\s*)?경력\s*"
)
_PERIOD_SUFFIX = re.compile(
    r"(?:(?:의\s*)?(?:관련\s*|실무\s*)?경력)?\s*(?:보유(?:한\s*자|자)?|필수|우대)?"
)
_CREDENTIAL = re.compile(
    r"(?P<name>정보처리기사|정보처리산업기사|정보보안기사|정보보안산업기사|SQLD|SQLP|ADsP|ISTQB)(?:\s*(?:자격증?|인증))?\s*(?:보유(?:자)?|소지(?:자)?|취득(?:자)?|필수|우대)?",
    re.IGNORECASE,
)
_JOIN = re.compile(r"\s+(또는|혹은|및|그리고)\s+")
_CERT_POSITIVE = re.compile(
    r"(?:저는\s+|제가\s+|본인은\s+)?(?P<name>정보처리기사|정보처리산업기사|정보보안기사|정보보안산업기사|SQLD|SQLP|ADsP|ISTQB)(?:\s*(?:자격증?|인증))?(?:을|를)?\s*(?:보유|소지|취득)(?:했습니다|하고\s*있습니다|함|하였다|했다)?[.。]?",
    re.IGNORECASE,
)


def _as_of(posting):
    matches = {(int(y), int(m), int(d)) for y, m, d in _CUTOFF.findall(posting)}
    if len(matches) == 1 and len(_CUTOFF.findall(posting)) == len(
        _CUTOFF_LABEL.findall(posting)
    ):
        try:
            return date(*matches.pop())
        except ValueError:
            pass
    return None


def _policy_source(posting, options):
    policy_lines = [
        line.strip()
        for line in posting.splitlines()
        if re.match(r"\s*(?:경력\s*)?산정\s*(?:방식|방법|규칙)\s*[:：]", line)
    ]
    if policy_lines:
        clauses = [
            re.split("[:：]", line, maxsplit=1)[1].strip().rstrip(".")
            for line in policy_lines
        ]
        if all(_POLICY.fullmatch(clause) for clause in clauses):
            return "posting"
        return "unknown"
    return (
        "user_confirmed"
        if options.get("countingPolicy") == "user_confirmed"
        else "unknown"
    )


def _rule(text):
    if _SPECIAL.search(text) or any(
        mark in text for mark in (",", ";", "(", ")", "·", "중 하나", "중 택", "혹은/")
    ):
        return None
    clauses = _JOIN.split(text.strip().rstrip("."))
    if len(clauses) not in (1, 3):
        return None
    logic = "any" if len(clauses) == 3 and clauses[1] in {"또는", "혹은"} else "all"
    months, credential = None, None
    for clause in clauses[::2]:
        cert = _CREDENTIAL.fullmatch(clause)
        if cert and credential is None:
            credential = cert["name"]
            continue
        threshold = _THRESHOLD.search(clause)
        if not threshold or months is not None:
            return None
        prefix, suffix = (
            clause[: threshold.start()].strip(),
            clause[threshold.end() :].strip(),
        )
        if (
            prefix
            and not _PERIOD_PREFIX.fullmatch(prefix)
            or not _PERIOD_SUFFIX.fullmatch(suffix)
        ):
            return None
        if not prefix and "경력" not in suffix and len(clauses) == 1:
            return None
        if re.search(r"학사|학위|졸업|자격증|이상|또는|포함|미만|초과|[\d/]", prefix):
            return None
        months = int(threshold[1]) * (12 if threshold[2] == "년" else 1)
        if not 0 < months <= 1200:
            return None
    return logic, months, credential


def _month(year, month):
    return int(year) * 12 + int(month) - 1


def _iso_month(index):
    year, month = divmod(index, 12)
    return f"{year:04d}-{month + 1:02d}"


def _interval(fact, selection, cutoff):
    if not fact or not fact["verified"] or fact["section"] != "experience":
        return None
    match = _PERIOD.fullmatch(fact["period"].strip())
    if not match or match["open"] and cutoff is None:
        return None
    first = _month(match["fromyear"], match["frommonth"])
    last = (
        _month(cutoff.year, cutoff.month)
        if match["open"]
        else _month(match["toyear"], match["tomonth"])
    )
    if cutoff:
        last = min(last, _month(cutoff.year, cutoff.month))
    start = (
        _month(*selection["startMonth"].split("-"))
        if "startMonth" in selection
        else first
    )
    end = _month(*selection["endMonth"].split("-")) if "endMonth" in selection else last
    return (start, end + 1) if first <= start <= end <= last else None


def _period_totals(selections, by_id, cutoff):
    refs, spans, pending = [], [], False
    for selection in selections:
        interval = _interval(by_id.get(selection["factId"]), selection, cutoff)
        if interval is None:
            pending = True
            continue
        start, end = interval
        spans.append(interval)
        refs.append(
            {
                "factId": selection["factId"],
                "startMonth": _iso_month(start),
                "endMonth": _iso_month(end - 1),
            }
        )
    # Half-open integer spans distinguish adjacent months from overlaps.
    counted, through = 0, 0
    for start, end in sorted(spans):
        counted += max(0, end - max(start, through))
        through = max(through, end)
    overlap = sum(end - start for start, end in spans) - counted
    refs.sort(key=lambda r: (r["startMonth"], r["endMonth"], r["factId"]))
    return refs, counted, overlap, pending


def _credential_ids(name, facts):
    return sorted(
        fact["id"]
        for fact in facts
        if fact["verified"]
        and (match := _CERT_POSITIVE.fullmatch(fact["text"].strip()))
        and name.casefold() == match["name"].casefold()
    )[:10]


def _row(requirement, source, source_id, policy, cutoff, selections, facts, complete):
    text = requirement["text"]
    start = source.find(text)
    unique = start >= 0 and source.find(text, start + 1) < 0
    row = {
        "requirementId": requirement["id"],
        "importance": "preferred"
        if requirement["category"] == "preferred"
        else "required",
        "basis": {
            "sourceId": source_id,
            "quote": text,
            "start": start if unique else None,
            "end": start + len(text) if unique else None,
        },
        "logic": None,
        "requiredMonths": None,
        "countedMonths": None,
        "overlapMonths": None,
        "remainingMonths": None,
        "asOf": cutoff.isoformat() if cutoff else None,
        "policySource": policy,
        "periodRefs": [],
        "credential": None,
        "credentialFactIds": [],
        "status": "manual_review",
    }
    rule = _rule(text)
    if not rule or not unique:
        return row
    logic, months, credential = rule
    row.update(logic=logic, requiredMonths=months, credential=credential)
    branches = []
    if months is not None:
        if policy == "unknown":
            branches.append("manual_review")
        else:
            refs, counted, overlap, pending = _period_totals(
                selections, {f["id"]: f for f in facts}, cutoff
            )
            row.update(
                periodRefs=refs,
                countedMonths=counted,
                overlapMonths=overlap,
                remainingMonths=max(0, months - counted),
            )
            branches.append(
                "met"
                if counted >= months
                else "shortfall"
                if complete and not pending
                else "needs_evidence"
            )
    if credential:
        row["credentialFactIds"] = _credential_ids(credential, facts)
        branches.append("met" if row["credentialFactIds"] else "needs_evidence")
    if all(b == "met" for b in branches) or (logic == "any" and "met" in branches):
        row["status"] = "met"
    elif "manual_review" in branches:
        row["status"] = "manual_review"
    elif "needs_evidence" in branches:
        row["status"] = "needs_evidence"
    else:
        row["status"] = "shortfall"
    return row


def eligibility_report(options, requirements, selected_role, facts):
    from .requirement_match import _requirement_scope

    source = normalize_text(options["postingText"])
    current = import_job_posting({"text": source})
    canonical, scope, _ = _requirement_scope(current["requirements"], selected_role)
    if scope["scope"] != "ready":
        return {"status": "manual_review", "rows": []}
    inputs = {r["id"]: r for r in requirements}
    rows = []
    periods = defaultdict(list)
    for selection in options["periods"]:
        periods[selection["requirementId"]].append(selection)
    policy, cutoff = _policy_source(source, options), _as_of(source)
    # Conflicting or incomplete cutoff declarations cannot govern closed periods either.
    if (_CUTOFF_LABEL.search(source) and cutoff is None) or _SPECIAL.search(source):
        policy = "unknown"
    source_id = _posting_source_id(source)
    for item in canonical:
        if item["category"] not in {"qualifications", "preferred"}:
            continue
        rid = item["id"]
        selected = periods.pop(rid, [])
        row = _row(
            item,
            source,
            source_id,
            policy,
            cutoff,
            selected,
            facts,
            options.get("historyComplete", False),
        )
        if inputs.get(rid) != item:
            # The caller's old/current inventory cannot certify this clause.
            row.update(
                status="manual_review",
                periodRefs=[],
                credentialFactIds=[],
                countedMonths=None,
                overlapMonths=None,
                remainingMonths=None,
            )
        rows.append(row)
    if periods:
        raise ToolFailure("INVALID_ARGUMENT", "arguments.eligibility.periods")
    required = [r["status"] for r in rows if r["importance"] == "required"]
    status = next(
        (s for s in ("manual_review", "shortfall", "needs_evidence") if s in required),
        "met" if required else "manual_review",
    )
    return {"status": status, "rows": rows}
