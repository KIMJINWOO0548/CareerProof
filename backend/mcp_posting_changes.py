"""Compare question inventories for two supplied, immutable text snapshots."""

import hashlib
import json
import re
from collections import Counter, defaultdict

from .mcp_contract import ToolFailure
from .style_rules import _draft_digest, count_text

_NOTICE = re.compile(
    r"(?m)^[ \t]*(?:채용[ \t]*)?공고[ \t]*(?:번호[ \t]*[:：][ \t]*"
    r"([^\n]{1,80})|제[ \t]*(\d{4}[ \t]*[-－][ \t]*\d+)[ \t]*호)[ \t]*$"
)
_STOP = {
    "작성",
    "설명",
    "자신",
    "경험",
    "기술",
    "서술",
    "지원자",
    "대해",
    "대하",
    "구체",
}
_CONFIRM_FIELD = "arguments.comparison.confirmation"


def _key(value):
    return " ".join(value.casefold().split())


def _roles(posting):
    return {_key(r["role"]) for r in posting["requirements"] if r["role"]}


def _notice_numbers(text):
    numbers = set()
    for label, identifier in _NOTICE.findall(text):
        value = _key(label or identifier)
        ordinal = re.fullmatch(r"(?:제\s*)?(\d{4})\s*[-－]\s*(\d+)\s*호?", value)
        numbers.add("-".join(ordinal.groups()) if ordinal else value)
    return numbers


def _identity(old, new, old_text, new_text, options):
    organizations = [_key(item["organization"]) for item in (old, new)]
    roles = [_roles(item) for item in (old, new)]
    selected_role = _key(options.get("selectedRole", ""))
    notices = [_notice_numbers(text) for text in (old_text, new_text)]
    if (
        all(organizations)
        and organizations[0] != organizations[1]
        or all(roles)
        and roles[0].isdisjoint(roles[1])
        or selected_role
        and any(found and selected_role not in found for found in roles)
        or all(notices)
        and notices[0] != notices[1]
    ):
        return "different"
    if old_text == new_text or (
        len(notices[0]) == 1 and notices[0] == notices[1] and all(organizations)
    ):
        return "matched"
    return (
        "user_confirmed"
        if options.get("samePostingConfirmed")
        else "confirmation_needed"
    )


def _core(card):
    prompt = card["text"]
    limit = card["limit"] or {}
    # Only remove the parsed trailing policy. A number in the actual question
    # can change its meaning, even if the rest of the sentence is identical.
    quote = limit.get("quote")
    if quote and quote in prompt:
        prefix, _, tail = prompt.rpartition(quote)
        if not tail.strip(" \t.,;()[]（）［］") and prefix.strip():
            prompt = prefix.rstrip(" \t.,;([（［")
    # Preserve meaningful operators in technologies (C++/C#, .NET) and
    # internal punctuation. Only sentence-final decoration is presentation.
    return _key(prompt.rstrip(" .!?。！？"))


def _keywords(core):
    words = set()
    for word in re.findall(r"\w+", core):
        word = re.sub(
            r"(?:에서는|에서|으로|에게|하고|이며|이나|을|를|은|는|이|가|의|과|와)$",
            "",
            word,
        )
        if len(word) >= 2 and not any(word.startswith(prefix) for prefix in _STOP):
            words.add(word)
    return words


def _policy(card):
    return {
        k: v for k, v in (card["limit"] or {}).items() if k not in {"quote", "source"}
    }


def _index_questions(posting, selected_role):
    rows = {}
    for card in posting["questions"]:
        role = _key(card["role"])
        if role and selected_role and role != selected_role:
            continue
        core = _core(card)
        rows[card["id"]] = {
            "card": card,
            "scope": (card["scope"], role),
            "core": core,
            "terms": _keywords(core),
            "ref": card["sources"][0].get("sourceRef"),
        }
    return rows


def _candidates(old, new):
    # Reserve all exact matches before looking at shared topics; do not let a
    # new question with similar wording claim an unchanged question's answer.
    exact = defaultdict(list)
    for oid, row in old.items():
        exact[row["scope"], row["core"]].append(oid)
    matches = {nid: exact[row["scope"], row["core"]][:] for nid, row in new.items()}
    reserved = {oid for ids in matches.values() for oid in ids}
    for nid, row in new.items():
        if matches[nid]:
            continue
        for oid, prior in old.items():
            if oid in reserved or row["scope"] != prior["scope"]:
                continue
            shared = row["terms"] & prior["terms"]
            shortest = min(len(row["terms"]), len(prior["terms"]))
            if len(shared) >= 2 and len(shared) * 3 >= shortest * 2:
                matches[nid].append(oid)
    return matches


def _answers(options, old):
    answers = {}
    ids = set()
    total = 0
    for index, answer in enumerate(options.get("previousAnswers", [])):
        qid = answer["questionId"]
        location = f"arguments.comparison.previousAnswers[{index}]"
        if qid not in old:
            raise ToolFailure("QUESTION_MISMATCH", location + ".questionId")
        if qid in answers or answer["id"] in ids:
            raise ToolFailure("DUPLICATE_ID", location)
        if not answer["id"].strip():
            raise ToolFailure("INVALID_ARGUMENT", location + ".id")
        answers[qid] = answer
        ids.add(answer["id"])
        total += len(answer["text"])
    if total > 40_000:
        raise ToolFailure("LIMIT_EXCEEDED", "arguments.comparison.previousAnswers")
    return answers


def _change_item(old_ids, new_id, old, new, usage, answers):
    row = new[new_id]
    item = {"oldId": None, "newId": new_id, "newRef": row["ref"]}
    if not old_ids:
        return dict(item, changes=["added"], action="write_answer")
    if len(old_ids) != 1 or usage[old_ids[0]] > 1:
        return dict(
            item, changes=["ambiguous"], action="confirm_pair", candidateOldIds=old_ids
        )
    old_id = old_ids[0]
    prior = old[old_id]
    item.update(oldId=old_id, oldRef=prior["ref"])
    changes = []
    if old_id != new_id:
        changes.append("moved")
    if prior["core"] != row["core"]:
        changes.append("wording_changed")
    old_rule, new_rule = _policy(prior["card"]), _policy(row["card"])
    if old_rule != new_rule:
        changes.append("limit_changed")
    if prior["card"]["required"] != row["card"]["required"]:
        changes.append("required_changed")
        item["oldRequired"] = prior["card"]["required"]
        item["newRequired"] = row["card"]["required"]
    for name, rule in (("oldMaxChars", old_rule), ("newMaxChars", new_rule)):
        if "maxChars" in rule:
            item[name] = rule["maxChars"]
    if (
        old_id in answers
        and "maxChars" in new_rule
        and new_rule.get("status") == "confirmed"
    ):
        count = count_text(answers[old_id]["text"], new_rule)["chars"]
        item["excessChars"] = max(0, count - new_rule["maxChars"])
    confident = prior["ref"] and row["ref"] and "wording_changed" not in changes
    return dict(
        item,
        changes=changes or ["unchanged"],
        action="review_copy" if confident else "confirm_pair",
    )


def _accepted_links(
    confirmation,
    digests,
    identity,
    candidates,
    answers,
    old,
    new,
    *,
    multiple_roles,
    selected_role,
):
    if not confirmation:
        return []
    if identity not in {"matched", "user_confirmed"} or any(
        digests[k] != confirmation[k] for k in digests
    ):
        raise ToolFailure("QUESTION_MISMATCH", _CONFIRM_FIELD)
    links = []
    old_used, new_used = set(), set()
    for pair in confirmation["pairs"]:
        oid, nid = pair["oldId"], pair["newId"]
        if (
            oid not in candidates.get(nid, [])
            or oid not in answers
            or not old[oid]["ref"]
            or not new[nid]["ref"]
            or multiple_roles
            and not selected_role
            or (multiple_roles or not selected_role)
            and old[oid]["card"]["scope"] == "unscoped"
        ):
            raise ToolFailure("QUESTION_MISMATCH", _CONFIRM_FIELD + ".pairs")
        if oid in old_used or nid in new_used:
            raise ToolFailure("DUPLICATE_ID", _CONFIRM_FIELD + ".pairs")
        old_used.add(oid)
        new_used.add(nid)
        answer = answers[oid]
        links.append(
            {
                "oldId": oid,
                "newId": nid,
                "answerId": answer["id"],
                "answerDigest": _draft_digest(answer["text"]),
            }
        )
    return sorted(links, key=lambda link: int(link["newId"][1:]))


def compare_postings(
    old_posting,
    new_posting,
    old_text,
    new_text,
    previous_digest,
    current_digest,
    options,
    *,
    parsed_company,
):
    from .mcp_question_coverage import requested_elements

    role = _key(options.get("selectedRole", ""))
    old = _index_questions(old_posting, role)
    new = _index_questions(new_posting, role)
    answers = _answers(options, old)
    identity = _identity(old_posting, new_posting, old_text, new_text, options)
    if (
        parsed_company
        and old_posting["organization"]
        and _key(parsed_company) != _key(old_posting["organization"])
    ):
        identity = "different"
    review = [
        "careerproof:posting-comparison:v1",
        previous_digest,
        current_digest,
        role,
        new_posting["title"],
        new_posting["organization"],
        new_posting["sourceUrl"],
        old_posting["sourceUrl"],
        [[k, v["id"], _draft_digest(v["text"])] for k, v in sorted(answers.items())],
    ]
    digests = {
        "previousDigest": previous_digest,
        "currentDigest": current_digest,
        "previewDigest": hashlib.sha256(
            json.dumps(review, ensure_ascii=False, separators=(",", ":")).encode()
        ).hexdigest(),
    }
    candidates = (
        _candidates(old, new) if identity != "different" else dict.fromkeys(new, ())
    )
    usage = Counter(oid for ids in candidates.values() for oid in ids)
    items = [
        _change_item(candidates[nid], nid, old, new, usage, answers) for nid in new
    ]
    items.extend(
        {
            "oldId": oid,
            "newId": None,
            "oldRef": row["ref"],
            "changes": ["removed"],
            "action": "keep_original",
        }
        for oid, row in old.items()
        if oid not in usage
    )
    return {
        **digests,
        "identity": identity,
        "items": items,
        "currentQuestions": [
            {"id": nid, "requestedElements": requested_elements(row["card"], new_text)}
            for nid, row in new.items()
        ],
        "previous": {
            "title": old_posting["title"],
            "organization": old_posting["organization"],
            "sourceUrl": old_posting["sourceUrl"],
            "questions": [
                {
                    "id": oid,
                    "requestedElements": requested_elements(row["card"], old_text),
                    "sourceRefs": [
                        source["sourceRef"]
                        for source in row["card"]["sources"]
                        if "sourceRef" in source
                    ],
                }
                for oid, row in old.items()
            ],
        },
        "answerLinks": _accepted_links(
            options.get("confirmation"),
            digests,
            identity,
            candidates,
            answers,
            old,
            new,
            multiple_roles=any(
                len(_roles(post)) > 1 for post in (old_posting, new_posting)
            ),
            selected_role=role,
        ),
    }
