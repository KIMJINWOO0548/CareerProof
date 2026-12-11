"""Cross-check an exact text résumé before releasing numerical corrections."""

import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass
from fractions import Fraction

from . import fact_ledger
from . import style_rules as rules
from .mcp_contract import ToolFailure
from .mcp_wire import canonical_references

RULE_VERSION = "source-check-1"
_PRIORITY = (
    "source_conflict",
    "contradicted",
    "indeterminate",
    "not_assessed",
    "supported",
)
_DIRECT_RULES = (
    (
        "percentage",
        rules._percentage_sentences,
        rules._percentage_scope,
        rules._percentage_quantity,
    ),
    ("count", rules._count_sentences, rules._count_scope, rules._count_quantity),
)
_POINTER = r"(?:이|해당|앞선|위)\s*(?:수치|측정값|측정치|시험\s*건수|결과)"
_CORRECTION = re.compile(r"철회|제외|취소|잘못\s*측정|측정\s*오류")
_END = r"(?:했|하였|됐|되었)(?:습니다|다|음)"
_CLEAR_WITHDRAWAL = re.compile(
    rf"^{_POINTER}(?:는|은|를|을|가|이)?\s*"
    r"(?:측정\s*오류로\s*)?(?:(?:개인\s*)?(?:성과|결과)에서\s*)?"
    rf"(?:철회|취소|제외)(?:{_END}|(?:했|하였)(?:고|으며)\s*(?:개인\s*)?"
    rf"(?:성과|결과)에서\s*제외{_END})[.!]?"
)
_DENIAL = re.compile(
    rf"^{_POINTER}(?:는|은|를|을|가|이)?\s*(?:철회|제외|취소)하지\s*않았습니다[.!]?$"
)
_STAT = re.compile(
    r"평균|중앙값|(?<![a-z0-9])p(?:50|90|95|99)(?![a-z0-9])", re.IGNORECASE
)
_LATENCY = re.compile(r"응답\s*시간|지연\s*(?:시간)?|latency", re.IGNORECASE)
_API = re.compile(r"(?<![a-z0-9])API(?![a-z0-9])", re.IGNORECASE)
_TIME = re.compile(
    r"(?<![a-z0-9.,])(?P<n>[+\-−]?[.,]?[0-9][.,0-9]*(?:e[+\-]?[0-9]+)?)"
    r"(?:[ \t]*(?P<u>[a-zμ]+|마이크로초|밀리초|초|분))?",
    re.IGNORECASE,
)
_DECIMAL_INPUT = re.compile(
    r"(?:[0-9]{1,12}|[0-9]{1,3}(?:,[0-9]{3}){1,3})(?:\.[0-9]{1,6})?"
)
_TIME_UNIT = {"ms": 1, "밀리초": 1, "s": 1000, "초": 1000}
_EQUAL_FIELDS = ("text", "source", "section", "period", "page", "technologies")


def _span(start, end):
    return {"start": start, "end": end}


@dataclass(frozen=True)
class _Position:
    start: int
    end: int
    following: tuple | None


def _positions(source):
    """Read the same bullet/label bodies as the ledger, preserving every occurrence."""
    normalized, project = rules.normalized_spans(source)
    positions = defaultdict(list)
    for line in re.finditer(r"[^\n]+", normalized):
        raw = line[0]
        body = fact_ledger.BULLET.sub("", raw.strip()).strip()
        label = re.fullmatch(
            rf"(?:{fact_ledger.DETAIL_FIELD})[:：]\s*(.+)", body, re.IGNORECASE
        )
        if label:
            body = label[1].strip()
        if not body:
            continue
        # Both transformations remove prefixes. rfind avoids matching a value
        # that also occurs in a stripped label (e.g. '설명: 설명').
        offset = line.start() + raw.rfind(body)
        parts = rules.split_sentences(body)
        for i, part in enumerate(parts):
            start, end = offset + part["start"], offset + part["end"]
            next_part = parts[i + 1] if i + 1 < len(parts) else None
            following = None
            if next_part:
                following = (
                    next_part["text"],
                    *project(offset + next_part["start"], offset + next_part["end"]),
                )
            positions[part["text"]].append(_Position(start, end, following))
    return positions, project


def _ref(fact_id, role, bounds):
    ref = {"role": role, "sourceSpan": _span(*bounds)}
    if fact_id:
        ref["factId"] = fact_id
    return ref


def _correction(text):
    if not _CORRECTION.search(text) or _DENIAL.fullmatch(text):
        return None
    if _CLEAR_WITHDRAWAL.fullmatch(text):
        return "withdrawn"
    # An explicitly scoped other event is not a correction to the preceding
    # number. An unclear reference is insufficient to authorize a correction.
    if re.search(_POINTER, text) or text.startswith(("수치", "측정", "결과", "건수")):
        return "ambiguous"
    return None


def _finite_decimal(value):
    """Render a finite rational exactly, without the process decimal context."""
    denom = value.denominator
    twos = fives = 0
    while denom % 2 == 0:
        twos += 1
        denom //= 2
    while denom % 5 == 0:
        fives += 1
        denom //= 5
    if denom != 1:
        return None
    places = max(twos, fives)
    scaled = value.numerator * (10**places // value.denominator)
    digits = str(scaled).zfill(places + 1)
    return digits if not places else digits[:-places] + "." + digits[-places:]


def _scope(kind, value):
    if kind == "percentage" and value and value[1] == "decreased":
        # Treat '응답 시간:' in a labelled row as the same metric name as
        # '응답 시간을' in prose. Preserve the API, actor, statistic and qualifiers.
        prefix = re.sub(
            r"(응답\s*시간|지연\s*시간)(?:[을를이가])?\s*[:：]?$",
            lambda m: re.sub(r"\s+", "", m[1]),
            value[0],
        )
        return (prefix, *value[1:])
    return value


def _latency_measurement(text):
    line, project = rules.normalized_spans(text, compatibility=True)
    api, stat, metric = _API.search(line), _STAT.search(line), _LATENCY.search(line)
    if not (api and stat and metric):
        return None
    # Broadly detect even missing/unsupported units and malformed numbers
    # after the metric name. A second, stricter grammar authorizes arithmetic.
    times = list(_TIME.finditer(line, max(api.end(), stat.end(), metric.end())))
    if len(times) < 2:
        return None
    first, last = times[0], times[-1]
    prefix = line[: first.start()]
    statistic = _STAT.findall(prefix)
    if len(_API.findall(prefix)) != 1 or len(statistic) != 1:
        return None
    between = line[first.end() : last.start()].strip()
    suffix = re.sub(r"^(?:으로|로)\s*", "", line[last.end() :].strip())
    if between in {"→", "->"} and suffix in {"", "."}:
        suffix = "줄였습니다."
    clean_prefix = rules.COUNT_QUALIFIER.sub("", prefix.rstrip())
    clean_prefix = re.sub(r"[+\-−]$", "", clean_prefix).rstrip()
    maybe_qualified = clean_prefix != prefix.rstrip()
    # Use the existing scope/period classifier, including its actor and
    # environment boundaries. Only past-tense reduction is in scope.
    probe = clean_prefix + " 0% " + suffix
    match = next(rules._percentage_sentences(probe), None)
    if match is None:
        return None
    part, claims, _, period = match
    scope = _scope("percentage", rules._percentage_scope(part["text"], claims))
    if scope is None or scope[1] != "decreased":
        return None
    bounds = [project(m.start(), m.end()) for m in (first, last)]
    u1, u2 = (_TIME_UNIT.get((m["u"] or "").lower()) for m in (first, last))
    # An extra statistic, endpoint, approximation or changed load between
    # operands must never silently become a like-for-like measurement.
    if (
        len(times) != 2
        or maybe_qualified
        or between not in {"에서", "→", "->"}
        or u1 is None
        or u1 != u2
        or any(not _DECIMAL_INPUT.fullmatch(m["n"]) for m in times)
    ):
        return scope, period, None, bounds
    before, after = (
        Fraction(m["n"].replace(",", "")) * unit
        for m, unit in ((first, u1), (last, u2))
    )
    if not 0 <= after < before:
        return scope, period, None, bounds
    computed = _finite_decimal((before - after) * 100 / before)
    if computed is None or len(computed) > 40:
        return scope, period, None, bounds
    return (
        scope,
        period,
        {
            "operation": "latency_decrease_percent",
            "unit": "ms",
            "before": _finite_decimal(before),
            "after": _finite_decimal(after),
            "computedPercent": computed,
        },
        bounds,
    )


@dataclass
class _Evidence:
    period: tuple | None
    value: str | None
    condition: str
    refs: list
    calculation: dict | None = None


class SourceIndex:
    """Immutable snapshot for comparing several answers, revisions and form fields."""

    def __init__(self, facts, resume_text):
        self._failure = None
        self._positions = {}
        self.bound_ids = frozenset()
        self.unsafe_measurement_ids = frozenset()
        self._by_scope = defaultdict(list)
        try:
            ledger = fact_ledger.extract_resume_evidence({"text": resume_text})["facts"]
        except ToolFailure as error:
            if (
                error.code != "LIMIT_EXCEEDED"
                or len(resume_text) > fact_ledger.TEXT_LIMIT
            ):
                raise
            # No returned ledger can certify that a truncated record set
            # contained all measurements or their qualifications.
            self._failure = "INCOMPLETE_LEDGER"
            return
        positions, self._project = _positions(resume_text)
        self._positions = positions
        by_id = {f["id"]: f for f in ledger}
        ids_by_text = defaultdict(list)
        for fact in ledger:
            ids_by_text[fact["text"]].append(fact["id"])
        approved = set()
        for supplied in facts:
            if not supplied.get("verified"):
                continue
            fid = canonical_references(supplied["id"], "factId")
            original = by_id.get(fid)
            if original is None or any(
                supplied.get(k) != original.get(k) for k in _EQUAL_FIELDS
            ):
                self._failure = "SNAPSHOT_MISMATCH"
            else:
                approved.add(fid)
        self.bound_ids = frozenset(
            fid
            for fid in approved
            if not self._failure and len(positions[by_id[fid]["text"]]) == 1
        )
        for fact in ledger:
            sentence, fid = fact["text"], fact["id"]
            spots = positions.get(sentence, [])
            if not spots:
                # A synthesized ledger field cannot supply an original range.
                continue
            refs = []
            condition = "valid" if fid in approved else "unconfirmed"
            for pos in spots[:2]:
                refs.append(_ref(fid, "claim", self._project(pos.start, pos.end)))
                if pos.following:
                    following, start, end = pos.following
                    signal = _correction(following)
                    if signal:
                        condition = signal
                        candidates = ids_by_text.get(following, [])
                        refs.append(
                            _ref(
                                candidates[0] if len(candidates) == 1 else None,
                                "correction",
                                (start, end),
                            )
                        )
            if len(spots) != 1:
                condition = "ambiguous"
            self._add_fact(fact, condition, refs, spots[0])
        # Some text (e.g. a preamble before the first section) is not emitted
        # as a fact. A competing statement there may block, never authorize,
        # a correction anchored in the ledger.
        for sentence, spots in positions.items():
            if sentence not in ids_by_text and re.search(r"[0-9０-９]", sentence):
                self._add_fact(
                    {"text": sentence, "period": "", "id": None},
                    "unbound",
                    [],
                    spots[0],
                )
        self.unsafe_measurement_ids = frozenset(
            ref["factId"]
            for (kind, scope), sources in self._by_scope.items()
            for entry in sources
            if self._decision(kind, scope, entry.value, entry.period)["action"]
            != "keep"
            for ref in entry.refs
            if ref["role"] in {"claim", "measurement"}
        )

    def source_sentences(self):
        """Yield ledger sentences and offsets in the original supplied text."""
        for sentence, occurrences in self._positions.items():
            for occurrence in occurrences:
                yield sentence, self._project(occurrence.start, occurrence.end)

    def _add_fact(self, fact, condition, refs, position):
        sentence = fact["text"]
        label = unicodedata.normalize("NFKC", fact["period"]).strip()
        parsed = rules.COUNT_PERIOD_HEADING.fullmatch(label)
        fact_period = (
            rules._period_key(parsed["value"]) if parsed else (None if label else ())
        )
        for kind, sentences, scope_of, quantity_of in _DIRECT_RULES:
            for part, claims, _, period in sentences(sentence):
                scope = _scope(kind, scope_of(part["text"], claims))
                if scope:
                    quantity = quantity_of(part["text"], claims)
                    flag = condition if len(claims) == 1 else "ambiguous"
                    self._by_scope[kind, scope].append(
                        _Evidence(
                            rules._consistent_period(period, fact_period),
                            quantity,
                            flag,
                            refs,
                        )
                    )
        measurement = _latency_measurement(sentence)
        if measurement:
            scope, period, calculation, bounds = measurement
            operands = (
                [
                    _ref(
                        fact["id"],
                        "measurement",
                        self._project(position.start + s, position.start + e),
                    )
                    for s, e in bounds
                ]
                if fact["id"]
                else []
            )
            suffix_refs = [r for r in refs if r["role"] == "correction"]
            self._by_scope["percentage", scope].append(
                _Evidence(
                    rules._consistent_period(fact_period, period),
                    calculation["computedPercent"] + "%" if calculation else None,
                    "ambiguous" if condition == "withdrawn" else condition,
                    operands + suffix_refs,
                    calculation,
                )
            )

    def _decision(self, kind, scope, quantity, period):
        def result(status, reason, action="confirm_source", **extra):
            return {
                "status": status,
                "reasonCode": reason,
                "action": action,
                "refs": [],
                **extra,
            }

        if self._failure:
            return result("indeterminate", self._failure)
        if scope is None or quantity is None or period is None or len(quantity) > 40:
            return result("indeterminate", "UNCLEAR_CLAIM")
        evidence = self._by_scope.get((kind, scope), ())
        matches = [e for e in evidence if e.period == period]
        if any(e.period != period and (not e.period or not period) for e in evidence):
            return result("indeterminate", "UNCLEAR_PERIOD")
        if not matches:
            return result("indeterminate", "SOURCE_REQUIRED")
        withdrawn = next((e for e in matches if e.condition == "withdrawn"), None)
        if withdrawn:
            return result("contradicted", "RETRACTED_SOURCE", refs=withdrawn.refs[:4])
        unclear = next(
            (e for e in matches if e.condition != "valid" or e.value is None), None
        )
        if unclear:
            return result("indeterminate", "AMBIGUOUS_SOURCE", refs=unclear.refs[:4])
        measured = [e for e in matches if e.calculation]
        first = measured[0] if measured else matches[0]
        extra = {"calculation": first.calculation} if measured else {}
        different = next((e for e in matches if e.value != first.value), None)
        if different:
            return result(
                "source_conflict",
                "CONFLICTING_SOURCES",
                refs=(first.refs + different.refs)[:4],
                **extra,
            )
        if len(measured) > 1:
            return result("indeterminate", "MULTIPLE_MEASUREMENTS", refs=first.refs)
        if len(first.value) > 40:
            return result("indeterminate", "SOURCE_PRECISION_LIMIT", refs=first.refs)
        if quantity == first.value:
            return result(
                "supported", "SOURCE_SUPPORTS_CLAIM", "keep", refs=first.refs, **extra
            )
        return result(
            "contradicted",
            "SOURCE_VALUE_DIFFERS",
            "propose_value",
            replacement=first.value,
            refs=first.refs,
            **extra,
        )

    def assess(self, answers):
        items = []
        for answer in answers:
            rows = []
            for kind, sentences, scope_of, quantity_of in _DIRECT_RULES:
                for part, claims, project, period in sentences(answer["text"]):
                    scope = _scope(kind, scope_of(part["text"], claims))
                    decision = self._decision(
                        kind, scope, quantity_of(part["text"], claims), period
                    )
                    if kind == "count" and not rules.COUNT_TOPIC.search(part["text"]):
                        decision = {
                            "status": "not_assessed",
                            "reasonCode": "OUTSIDE_SOURCE_RULES",
                            "action": "confirm_source",
                            "refs": [],
                        }
                    for claim in claims:
                        bounds = project(
                            part["start"] + claim.start(), part["start"] + claim.end()
                        )
                        rows.append({"claimSpan": _span(*bounds), **decision})
            for part, claims, project, _ in rules._unit_sentences(answer["text"]):
                for claim in claims:
                    bounds = project(
                        part["start"] + claim.start(), part["start"] + claim.end()
                    )
                    rows.append(
                        {
                            "claimSpan": _span(*bounds),
                            "status": "not_assessed",
                            "reasonCode": "OUTSIDE_SOURCE_RULES",
                            "action": "confirm_source",
                            "refs": [],
                        }
                    )
            for row in sorted(rows, key=lambda r: r["claimSpan"]["start"]):
                row["answerId"] = answer["id"]
                if "questionId" in answer:
                    row["questionId"] = answer["questionId"]
                items.append(row)
        return items


def assess_source(answers, facts, resume_text):
    return SourceIndex(facts, resume_text).assess(answers)


def public_assessment(items):
    counts = dict.fromkeys(_PRIORITY, 0)
    for row in items:
        counts[row["status"]] += 1
    shown = sorted(items, key=lambda row: _PRIORITY.index(row["status"]))[:3]
    return {
        "ruleVersion": RULE_VERSION,
        "scope": "resume_text",
        "counts": counts,
        "items": shown,
        "omittedItems": len(items) - len(shown),
    }
