"""Classify application questions and retain explicitly stated length policies."""

import re

# The order is the final tie-breaker after score and first observed cue.
TYPE_RULES = (
    (
        "ai_digital",
        ("task", "judgment", "fix", "result", "apply"),
        {
            "AI 활용": 5,
            "생성형 AI": 5,
            "AI": 3,
            "인공지능": 3,
            "생성형": 3,
            "LLM": 2,
            "챗GPT": 2,
            "디지털": 2,
            "데이터": 1,
            "자동화": 1,
        },
    ),
    (
        "challenge",
        ("problem", "trial", "choice", "result", "growth"),
        {
            "도전": 2,
            "실패": 2,
            "극복": 2,
            "시행착오": 2,
            "역경": 2,
            "난관": 2,
            "어려움": 1,
        },
    ),
    (
        "collaboration",
        ("role", "conflict", "action", "agreement", "result"),
        {
            "협업": 2,
            "갈등": 2,
            "조율": 2,
            "팀워크": 2,
            "공동의 목표": 2,
            "동료": 1,
            "의견": 1,
            "팀": 1,
        },
    ),
    (
        "personality",
        ("strength", "action", "weakness", "complement"),
        {
            "장단점": 3,
            "보완해야 할 약점": 3,
            "성격": 2,
            "강점": 2,
            "약점": 2,
        },
    ),
    (
        "decision",
        ("options", "criteria", "tradeoff", "result", "reflect"),
        {
            "의사결정": 3,
            "의사 결정": 3,
            "트레이드오프": 3,
            "선택 기준": 3,
            "판단": 2,
            "선택": 1,
            "기준": 1,
        },
    ),
    (
        "motivation",
        ("company", "role", "link", "plan"),
        {
            "지원동기": 5,
            "지원 동기": 5,
            "지원한 이유": 4,
            "왜 지원": 4,
            "회사 선택": 3,
            "회사선택": 3,
            "입사하고 싶": 2,
        },
    ),
    (
        "aspiration",
        ("goal", "concrete", "plan", "link"),
        {
            "포부": 4,
            "입사 후": 3,
            "성장하고 싶": 2,
            "기여하겠": 2,
            "목표": 1,
        },
    ),
    (
        "business_understanding",
        ("business", "problem", "proposal", "feasibility"),
        {
            "사업 개선 방안": 4,
            "사업": 2,
            "시장": 2,
            "산업": 2,
            "경쟁": 2,
            "전략": 2,
            "이슈": 1,
            "개선 방안": 2,
            "제안": 1,
        },
    ),
    (
        "company_fit",
        ("company", "values", "action", "fit"),
        {
            "우리 회사": 3,
            "당사": 3,
            "귀사": 3,
            "적합": 3,
            "적합하다고 생각하는 이유": 4,
            "회사 이해": 3,
            "가치관": 1,
        },
    ),
    (
        "values_fit",
        ("value", "action", "result", "consistency"),
        {
            "인재상": 2,
            "핵심가치": 2,
            "핵심 가치": 2,
            "가치관": 2,
            "부합": 2,
            "일치": 1,
        },
    ),
    (
        "job_competency",
        ("situation", "action", "choice", "result", "link"),
        {
            "직무 역량": 3,
            "필요한 역량": 2,
            "갖추기 위해": 2,
            "갖추기 위한": 2,
            "전문성": 2,
            "직무 수행": 2,
            "직무 관련": 2,
            "관련 경험": 1,
            "프로젝트": 1,
        },
    ),
    (
        "growth",
        ("background", "turning", "action", "learning", "apply"),
        {
            "성장 과정": 3,
            "성장과정": 3,
            "자라": 2,
            "가정": 2,
            "학창": 2,
            "계기": 1,
            "배경": 1,
        },
    ),
    ("other", ("problem", "action", "result"), {}),
)


def _cue_pattern(phrase):
    pattern = re.escape(phrase)
    if phrase[0].isascii():
        pattern = rf"(?<![A-Za-z0-9]){pattern}"
    if phrase[-1].isascii():
        pattern = rf"{pattern}(?![A-Za-z0-9])"
    return re.compile(pattern, re.IGNORECASE)


TYPE_PATTERNS = tuple(
    (
        kind,
        elements,
        tuple((_cue_pattern(phrase), weight) for phrase, weight in cues.items()),
    )
    for kind, elements, cues in TYPE_RULES
)


def classify_question(text):
    ranked = []
    for priority, (kind, elements, cues) in enumerate(TYPE_PATTERNS):
        matches = [
            (match.start(), match.end(), weight, match[0])
            for pattern, weight in cues
            for match in pattern.finditer(text)
        ]
        matches.sort(key=lambda item: (-(item[1] - item[0]), item[0]))
        selected = []
        seen = set()
        for start, end, weight, phrase in matches:
            key = "".join(phrase.casefold().split())
            if key in seen or any(
                start < last and first < end for first, last, *_ in selected
            ):
                continue
            selected.append((start, end, weight, phrase))
            seen.add(key)
        selected.sort()
        score = sum(item[2] for item in selected)
        first = selected[0][0] if selected else len(text)
        ranked.append(
            (-score, first, priority, kind, elements, [item[3] for item in selected])
        )
    ranked.sort()
    strongest, runner_up = ranked[:2]
    score, second_score = -strongest[0], -runner_up[0]
    if score < 2:
        # Other is always an explicit fallback, independent of tie positions.
        kind, elements, _ = TYPE_RULES[-1]
        basis = strongest[5]
    else:
        _, _, _, kind, elements, basis = strongest
    confidence = (
        "low"
        if score < 2
        else "high"
        if score >= 4 and score >= 2 * second_score
        else "medium"
    )
    return {
        "type": kind,
        "secondaryTypes": [
            item[3] for item in ranked if item[3] != kind and item[0] < 0
        ][:2],
        "typeBasis": basis,
        "confidence": confidence,
        "suggestedElements": list(elements),
    }


NUMBER = r"(?:[0-9]{1,3}(?:,[0-9]{3}){1,2}|[0-9]{1,9})"
UNIT = r"(?:글자|자|바이트|bytes?|줄|행)"
BOUND = re.compile(
    rf"(?<![\d,.+\-])(?:(?P<qualifier>최대|최소)[ \t]*)?"
    rf"(?P<value>{NUMBER})[ \t]*"
    rf"(?:(?:(?P<lower_unit>{UNIT})[ \t]*)?[~～∼–\-][ \t]*(?P<upper>{NUMBER})[ \t]*)?"
    rf"(?P<unit>{UNIT})(?![A-Za-z])"
    r"(?:[ \t]*(?P<relation>이내|이상|이하|내외|미만|초과))?",
    re.IGNORECASE,
)
SPACE_RULE = re.compile(r"공백\s*(포함|제외)")
ENCODING = re.compile(
    r"(?<![A-Za-z0-9])(?:CP[- ]?949|UTF[- ]?8)(?![A-Za-z0-9])", re.IGNORECASE
)
NO_LIMIT = re.compile(r"(?:글자\s*수|분량|자수|문자\s*수)?\s*제한\s*없(?:음|습니다)")
DIMENSIONS = {"글자": "Chars", "자": "Chars", "줄": "Lines", "행": "Lines"}
UNIT_MAXIMUM = {"Chars": 100_000, "Bytes": 300_000, "Lines": 2_000}


def _limit_context(text, match):
    following = text[match.end() :]
    if following.startswith("의"):
        return False
    if match["qualifier"] or match["upper"] or match["relation"]:
        return True
    trailing = following.lstrip()
    return (
        not trailing
        or trailing[0] in ")]）］,.·/("
        or bool(SPACE_RULE.match(trailing) or ENCODING.match(trailing))
    )


def _edges(match):
    value = int(match["value"].replace(",", ""))
    unit = DIMENSIONS.get(match["unit"], "Bytes")
    if match["upper"]:
        upper = int(match["upper"].replace(",", ""))
        lower_unit = (
            DIMENSIONS.get(match["lower_unit"], "Bytes")
            if match["lower_unit"]
            else unit
        )
        if (
            lower_unit == unit
            and not match["qualifier"]
            and not match["relation"]
            and 0 <= value <= upper
        ):
            return {f"min{unit}": value, f"max{unit}": upper}
        return {}
    qualifiers = {"최대": "max", "최소": "min", None: None}
    relations = {
        "이내": ("max", 0),
        "이하": ("max", 0),
        "이상": ("min", 0),
        "미만": ("max", -1),
        "초과": ("min", 1),
        None: (None, 0),
    }
    qualifier = qualifiers[match["qualifier"]]
    relation, adjustment = relations.get(match["relation"], (None, 0))
    if match["relation"] == "내외" or qualifier and relation and qualifier != relation:
        return {}
    edge = relation or qualifier
    if edge and value + adjustment >= 0:
        return {edge + unit: value + adjustment}
    return {}


def parse_limit(text):
    """Read the explicit bounds; return a report requiring confirmation if ambiguous."""
    matches = [match for match in BOUND.finditer(text) if _limit_context(text, match)]
    unlimited = NO_LIMIT.search(text)
    if unlimited and unlimited[0].strip() == "제한 없음":
        prefix = text[: unlimited.start()].rstrip()
        if prefix and prefix[-1] not in "([（［":
            unlimited = None
    if not matches:
        if unlimited:
            return {
                "source": "posting",
                "quote": unlimited[0].strip(),
                "status": "unrestricted",
            }
        return None
    spaces = list(SPACE_RULE.finditer(text))
    encodings = list(ENCODING.finditer(text))
    spans = [*matches, *spaces, *encodings]
    quote = text[
        min(match.start() for match in spans) : max(match.end() for match in spans)
    ]
    result = {"source": "posting", "quote": quote, "status": "unconfirmed"}
    bounds = {}
    conflicts = set()
    consistent = unlimited is None
    units = {DIMENSIONS.get(match["unit"], "Bytes") for match in matches}
    for match in matches:
        edges = _edges(match)
        consistent = consistent and bool(edges)
        for key, value in edges.items():
            if not 1 <= value <= UNIT_MAXIMUM[key[3:]] or (
                key in bounds and bounds[key] != value
            ):
                conflicts.add(key)
            bounds[key] = value
    for unit in units:
        if bounds.get(f"min{unit}", 0) > bounds.get(f"max{unit}", float("inf")):
            conflicts.update((f"min{unit}", f"max{unit}"))
    if units & {"Chars", "Bytes"}:
        space_values = {match[1] == "포함" for match in spaces}
        result["includeSpaces"] = (
            next(iter(space_values)) if len(space_values) == 1 else None
        )
        consistent = consistent and result["includeSpaces"] is not None
    if "Bytes" in units:
        encoding_values = {
            "cp949" if match[0].casefold().startswith("cp") else "utf8"
            for match in encodings
        }
        result["byteEncoding"] = (
            next(iter(encoding_values)) if len(encoding_values) == 1 else None
        )
        consistent = consistent and result["byteEncoding"] is not None
    if consistent and not conflicts:
        result["status"] = "confirmed"
    if unlimited is None:
        result.update(
            {key: value for key, value in bounds.items() if key not in conflicts}
        )
    return result


QUESTION_LABEL = re.compile(
    r"^(?:q\s*[0-9]{1,2}|(?:제\s*)?[0-9]{1,2}\s*번\s*(?:문항|질문)|(?:문항|질문)\s*[0-9]{1,2})\s*(?:[:：.)\]]\s*|\s+|$)",
    re.IGNORECASE,
)
REQUIREMENT_LABEL = re.compile(
    r"^(?P<status>필수|선택)(?:\s*(?:문항|항목))?\s*[:：]\s*|^\[(?P<bracket>필수|선택)]\s*"
)
QUESTION_PROMPT = re.compile(
    r"(?:작성|기술|설명|서술|제시|소개|말씀|답변|대답|적어|써|쓰)[\s\w]{0,18}"
    r"(?:세요|시오|바랍니다|주세요|주십시오|바람)[.!?]?\s*(?:[\[(（]|$)"
    r"|[?？]\s*(?:[\[(（]|$)",
)
QUESTION_GUIDANCE = re.compile(
    r"^(?:※|참고|유의|안내|작성\s*요령|(?:다음|아래)\s*(?:각\s*)?문항(?:에|은|을))"
)
LIMIT_CONTINUATION = re.compile(
    rf"^[\s(（\[［]*(?:글자\s*수|자수|분량|제한|최대|최소|{NUMBER}|공백|UTF[- ]?8|CP[- ]?949)",
    re.IGNORECASE,
)


def question_cards(items):
    """Create cards only from recognized prompt rows and adjacent policy lines."""
    previous_block, previous_card, previous_limit_text = None, None, ""
    cards = []
    for item, common, numbered, block, source_ref in items:
        quote = item["text"]
        label = QUESTION_LABEL.match(quote)
        text = quote[label.end() :].strip() if label else quote
        required_label = REQUIREMENT_LABEL.match(text)
        if required_label:
            text = text[required_label.end() :].strip()
        source = {"requirementId": item["id"], "quote": quote}
        if source_ref is not None:
            source["sourceRef"] = source_ref
        prompt = bool(QUESTION_PROMPT.search(text))
        if (
            not numbered
            and not label
            and not prompt
            and previous_card
            and block == previous_block
            and LIMIT_CONTINUATION.match(text)
        ):
            limit_text = f"{previous_limit_text}\n{text}"
            limit = parse_limit(limit_text)
            if (
                limit
                and len(limit["quote"]) <= 2000
                and not any(
                    old["requirementId"] == source["requirementId"]
                    and old["quote"] == quote
                    for old in previous_card["sources"]
                )
            ):
                previous_limit_text = limit_text
                previous_card["limit"] = limit
                previous_card["sources"].append(source)
                continue
        previous_card = None
        if not text or QUESTION_GUIDANCE.match(text):
            continue
        limit = parse_limit(text)
        classification = classify_question(text)
        if not (
            numbered
            or label
            or required_label
            or prompt
            or (limit and classification["type"] != "other")
        ):
            continue
        if required_label:
            required = (required_label["status"] or required_label["bracket"]) == "필수"
        else:
            required = None
        role = item["role"]
        scope = "common" if common else "role" if role else "unscoped"
        card = {
            "id": f"q{len(cards) + 1}",
            "text": text,
            **classification,
            "limit": limit,
            "scope": scope,
            "role": role,
            "required": required,
            "sources": [source],
        }
        cards.append(card)
        if len(cards) > 60:
            break
        previous_block, previous_card, previous_limit_text = block, card, text
    return cards
