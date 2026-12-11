"""Conservatively attribute explicit log-analysis and release actions to their actors."""

import bisect
import re
from collections import Counter, defaultdict
from dataclasses import dataclass

from .mcp_source_assessment import SourceIndex
from .mcp_wire import canonical_references
from .style_rules import normalized_spans, split_sentences

RULE_VERSION = "attribution-1"
STATUSES = ("supported", "actor_conflict", "evidence_needed", "manual_review")
_QUESTION = {
    "supported": None,
    "actor_conflict": "최종 책임자와 본인이 맡은 단계를 각각 확인해 주세요.",
    "evidence_needed": "이 행동을 본인이 맡았음을 보여 주는 이력서 원문은 어디인가요?",
    "manual_review": "같은 업무와 시점인지, 누구와 책임을 나눴는지 확인해 주세요.",
}
_ACTORS = {
    "저는": "self",
    "제가": "self",
    "나는": "self",
    "내가": "self",
    "본인이": "self",
    "본인은": "self",
    "운영팀장": "operations_lead",
    "개발팀장": "development_lead",
    "팀장": "team_lead",
    "책임자": "responsible_person",
    "관리자": "administrator",
    "담당자": "assignee",
    "동료": "colleague",
}
_SUBJECT = re.compile(
    r"(?<![\w])(?P<name>저는|제가|나는|내가|본인이|본인은|"
    r"(?:운영\s*팀장|개발\s*팀장|팀장|책임자|관리자|담당자|동료)(?:님)?(?:은|는|이|가))(?=\s)"
)
_SOLE = re.compile(r"단독(?:으로)?|혼자(?:서)?")
_CAUTION = re.compile(
    r"함께|공동|협의|대신|예정|계획|않|못|아니|아닌|요청|받았|싶|[?？“”\"‘’]"
)
_ENDING = (
    r"(?:(?:을|를|은|는|이|가)?\s*(?:담당|수행|진행)?\s*(?:했|하였)(?:습니다|다|음)"
    r"|(?:을|를|은|는|이|가)?\s*맡았(?:습니다|다|음))"
)
_TASKS = {
    "deployment_approval": (r"(?:(?:최종\s*)?배포|릴리스)", r"승인"),
    "deployment_review": (r"(?:(?:최종\s*)?배포|릴리스)", r"검토"),
    "log_analysis_support": (r"로그\s*분석", r"지원"),
    "log_analysis_lead": (r"로그\s*분석", r"주도|총괄"),
    "log_review": (r"로그(?:\s*분석)?", r"검토"),
}
_PATTERNS = {
    name: (
        re.compile(target),
        re.compile(action),
        re.compile(
            rf"(?P<task>{target})(?:을|를|의)?\s*(?:{action}){_ENDING}[.!。]?\s*$"
        ),
    )
    for name, (target, action) in _TASKS.items()
}
_DATE = r"(?:19|20)\d{2}(?:년(?:\s*\d{1,2}월(?:\s*\d{1,2}일)?)?|[./-]\d{1,2}(?:[./-]\d{1,2})?)"
_CONTEXT = re.compile(
    r"(?:프로젝트명|업무명)\s*[:：]\s*([^.,\n]{1,60})"
    r"|(?<!\w)([가-힣A-Za-z0-9_-]{1,20}\s*(?:프로젝트|시스템|서비스))(?=\s|[에의을를은는]|$)"
    rf"|(?<!\d)({_DATE}(?:\s*[~～–—]\s*{_DATE})?)(?!\d)"
)


@dataclass(frozen=True)
class Event:
    action: str
    actor: str
    scope: tuple
    sole: bool
    clear: bool


def _context_key(text):
    return re.sub(r"\s+", "", text).casefold()


def _update_context(context, match):
    project, period = context
    if match[3]:
        return project, _context_key(match[3])
    return _context_key(match[1] or match[2]), period


def _contexts(text):
    """Keep both the latest named project and period in source coordinates."""
    offsets, labels = [], []
    normalized, project = normalized_spans(text)
    context = ("", "")
    for match in _CONTEXT.finditer(normalized):
        context = _update_context(context, match)
        offsets.append(project(match.start(), match.end())[0])
        labels.append(context)
    return offsets, labels


def _context_at(contexts, offset):
    offsets, labels = contexts
    i = bisect.bisect_right(offsets, offset) - 1
    return labels[i] if i >= 0 else ("", "")


def _events(sentence, context=("", "")):
    actors = []
    for match in _SUBJECT.finditer(sentence):
        actor = re.sub(r"\s+", "", match["name"])
        actors.append(
            _ACTORS.get(actor)
            or _ACTORS.get(re.sub(r"(?:님)?[은는이가]$", "", actor), "unclear")
        )
    actor = actors[0] if len(actors) == 1 else "unclear"
    body = _SOLE.sub("", _SUBJECT.sub("", sentence)).strip()
    found = []
    for action, (target, verb, predicate) in _PATTERNS.items():
        if not (target.search(body) and verb.search(body)):
            continue
        match = predicate.search(body)
        # Retain all preceding qualifiers. For example 2024 and 2025, or
        # a payment and a shipping service, cannot certify the same event.
        scope = (*context, "", False)
        if match:
            prefix = body[: match.start()].strip()
            local = context
            for term in _CONTEXT.finditer(prefix):
                local = _update_context(local, term)
            rest = _CONTEXT.sub(" ", prefix)
            rest = re.sub(r"(?<!\S)(?:에서는|에서|의|에는|에)(?=\s|$)", " ", rest)
            scope = (*local, _context_key(rest), "최종" in match["task"])
        found.append(
            Event(
                action,
                actor,
                scope,
                bool(_SOLE.search(sentence)),
                bool(match and actor != "unclear" and not _CAUTION.search(sentence)),
            )
        )
    if len(found) > 1:
        # A coordinated sentence can assign each verb a different subject.
        return [Event(e.action, e.actor, e.scope, e.sole, False) for e in found]
    return found


class AttributionIndex:
    """Only facts verified against one unambiguous résumé location can certify a role."""

    def __init__(self, facts, resume_text, source_index=None):
        source = source_index or SourceIndex(facts, resume_text)
        bound = {
            fact["text"]: fid
            for fact in facts
            if fact.get("verified")
            and (fid := canonical_references(fact["id"], "factId")) in source.bound_ids
        }
        self._rows = defaultdict(list)
        self._overflow = set()
        contexts = _contexts(resume_text)
        for sentence, (start, end) in source.source_sentences():
            for event in _events(sentence, _context_at(contexts, start)):
                rows = self._rows[event.action]
                if len(rows) >= 120:
                    self._overflow.add(event.action)
                    continue
                rows.append((event, bound.get(sentence), start, end))
        for rows in self._rows.values():
            rows.sort(key=lambda row: (row[2], row[3]))
        self.excluded_fact_ids = set()
        self._approved_actions = {}
        for fact in facts:
            fid = canonical_references(fact["id"], "factId")
            if not _events(fact["text"]):
                continue
            entries = [
                e for rows in self._rows.values() for e, id_, *_ in rows if id_ == fid
            ]
            if not entries or any(
                e.actor != "self" or self._assess(e)[0] != "supported" for e in entries
            ):
                self.excluded_fact_ids.add(fid)
            else:
                self._approved_actions[fid] = entries

    def allows_requirement(self, fact_id, requirement):
        """Match explicit responsibility words before using lexical overlap as proof."""
        requested = set()
        for action, (target, verb, _) in _PATTERNS.items():
            if target.search(requirement) and verb.search(requirement):
                requested.add(action)
        if not requested:
            return True
        entries = self._approved_actions.get(
            canonical_references(fact_id, "factId"), ()
        )
        supported = {
            event.action
            for event in entries
            if (not _SOLE.search(requirement) or event.sole)
            and ("최종" not in requirement or event.scope[-1])
        }
        return requested <= supported

    def _assess(self, claim):
        rows = self._rows[claim.action]
        candidates = [r for r in rows if r[0].scope == claim.scope]
        checked = [r for r in candidates if r[1]]
        refs = [
            {
                "factId": fid,
                "sourceSpan": {"start": start, "end": end},
                "actor": event.actor,
                "action": event.action,
            }
            for event, fid, start, end in checked[:3]
        ]
        if not claim.clear or claim.action in self._overflow:
            return "manual_review", refs
        if not candidates:
            return ("manual_review" if rows else "evidence_needed"), refs
        if not checked:
            return "evidence_needed", refs
        if len(candidates) != 1:
            return "manual_review", refs
        origin = checked[0][0]
        if not origin.clear:
            return "manual_review", refs
        if claim.actor != origin.actor:
            return (
                "actor_conflict" if claim.sole or origin.sole else "manual_review"
            ), refs
        if claim.sole and not origin.sole:
            return "evidence_needed", refs
        return "supported", refs

    def assess(self, answers):
        items = []
        for answer in answers:
            text, project = normalized_spans(answer["text"])
            contexts = _contexts(text)
            for sentence in split_sentences(text):
                events = _events(
                    sentence["text"], _context_at(contexts, sentence["start"])
                )
                for event in events:
                    status, refs = self._assess(event)
                    start, end = project(sentence["start"], sentence["end"])
                    items.append(
                        {
                            "answerId": answer["id"],
                            "claimSpan": {"start": start, "end": end},
                            "draftActor": event.actor,
                            "action": event.action,
                            "status": status,
                            "refs": refs,
                            "question": _QUESTION[status],
                        }
                    )
        return items


def public_attribution(items):
    counts = Counter(item["status"] for item in items)
    status = (
        "no_claims"
        if not items
        else "checked"
        if counts["supported"] == len(items)
        else "review_required"
    )
    ordered = sorted(
        items,
        key=lambda item: (
            STATUSES.index(item["status"])
            if item["status"] != "supported"
            else len(STATUSES),
            item["answerId"],
            item["claimSpan"]["start"],
            item["action"],
        ),
    )
    return {
        "status": status,
        "ruleVersion": RULE_VERSION,
        "counts": {s: counts[s] for s in STATUSES},
        "items": ordered[:12],
        "omittedItems": max(0, len(items) - 12),
    }
