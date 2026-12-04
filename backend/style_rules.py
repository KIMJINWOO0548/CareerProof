"""Deterministic Korean AI-style diagnosis for the MCP server.

The browser workbench scores drafts with ``frontend/analysis.js`` (rule set
``ko-rules-3``). The MCP container has no Node runtime, so this module ports the
same rule vocabulary, the same 30/30/40 axes and the same bounded text counter
to Python. Nothing here is learned or random: the same text always yields the
same score.

Two porting notes are recorded in ``LIMITS`` and returned with every result:
sentence segmentation uses line breaks and sentence-final punctuation instead of
ICU's ``Intl.Segmenter``, and grapheme counting merges combining marks/ZWJ
sequences instead of full UAX #29 segmentation. Korean prose is unaffected in
practice; an abbreviation followed by a period may split differently.
"""

import math
import re
import unicodedata

VERSION = "ko-rules-3-py"
LIMITS = (
    "문장 분할은 줄바꿈과 문장부호 기준이며 브라우저의 ICU 문장 분할과 미세하게 다를 수 있습니다.",
    "글자 수는 결합 문자와 이모지 연결열을 합쳐 세는 근사 계산입니다.",
)
KINDS = ("self_intro", "career_desc")

_EMOJI = re.compile(
    "[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F\u20E3\U0001F1E6-\U0001F1FF]"
)
_REGIONAL = range(0x1F1E6, 0x1F1FF + 1)
_SKIN = range(0x1F3FB, 0x1F3FF + 1)


def graphemes(text):
    """Group code points the way a reader sees one character (approximation)."""
    clusters = []
    join_next = False
    for char in text:
        point = ord(char)
        if clusters and (
            unicodedata.combining(char)
            or point in (0xFE0E, 0xFE0F, 0x20E3)
            or point in _SKIN
        ):
            clusters[-1] += char
            continue
        if clusters and char == "\u200d":
            clusters[-1] += char
            join_next = True
            continue
        if join_next:
            clusters[-1] += char
            join_next = False
            continue
        if (
            clusters
            and point in _REGIONAL
            and len(clusters[-1]) == 1
            and ord(clusters[-1]) in _REGIONAL
        ):
            clusters[-1] += char
            continue
        clusters.append(char)
    return clusters


def count_text(text, rule=None):
    """Port of ``countText``: characters, bytes, logical lines and limit status."""
    if not isinstance(text, str):
        raise TypeError("text must be a string")
    rule = rule or {}
    logical = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = len(logical.split("\n")) if logical else 0
    if rule.get("normalize") == "NFC":
        logical = unicodedata.normalize("NFC", logical)
    if rule.get("includeSpaces") is False:
        logical = logical.replace(" ", "")
    newline = {"count_1": "\n", "count_2": "\r\n", "strip": ""}.get(
        rule.get("newline") or "count_1", "\n"
    )
    chars = 0
    forbidden_emoji = None
    for segment in graphemes(logical):
        if segment == "\n":
            chars += len(newline)
            continue
        width = len(segment) if rule.get("charUnit") == "utf16" else 1
        if _EMOJI.search(segment):
            if rule.get("emojiPolicy") == "count_1":
                width = 1
            if rule.get("emojiPolicy") == "count_2":
                width = 2
            if rule.get("emojiPolicy") == "forbid" and forbidden_emoji is None:
                forbidden_emoji = segment
        chars += width
    encoded = logical.replace("\n", newline)
    unsupported = None
    if rule.get("byteEncoding") == "cp949":
        try:
            size = len(encoded.encode("cp949"))
        except UnicodeEncodeError as error:
            unsupported = error.object[error.start:error.end]
            size = None
    else:
        size = len(encoded.encode("utf-8"))
    violations = []
    if forbidden_emoji:
        violations.append(f"규칙에서 허용하지 않는 이모지({forbidden_emoji})가 있습니다.")
    if unsupported and rule.get("maxBytes") is not None:
        violations.append(f"CP949로 표현할 수 없는 문자({unsupported})가 있습니다.")
    ratio = 0.0
    for value, limit, unit in (
        (chars, rule.get("maxChars"), "자"),
        (size, rule.get("maxBytes"), "바이트"),
        (lines, rule.get("maxLines"), "줄"),
    ):
        if limit is None or value is None:
            continue
        ratio = max(ratio, value / limit)
        if value > limit:
            violations.append(f"{value - limit}{unit} 초과했습니다.")
    if violations:
        status = "over"
    elif ratio == 1:
        status = "full"
    elif ratio >= 0.9:
        status = "near"
    else:
        status = "ok"
    return {
        "chars": chars,
        "bytes": size,
        "lines": lines,
        "violations": violations,
        "status": status,
        "ratio": ratio,
        "unsupported": unsupported,
    }


def _round(value):
    return math.floor(value + 0.5)


STOCK_PHRASES = re.compile(
    r"이를 통해|이러한 경험을 (?:통해|바탕으로)|이를 바탕으로|끊임없(?:이|는)|최선을 다하|귀사의 발전에 기여"
)
END_FORM = re.compile(
    r"(했습니다|하였습니다|됐습니다|되었습니다|하겠습니다|합니다|됩니다|입니다|있습니다|습니다)"
    r"[.!?。！？…\"'”’」』)\]]*$"
)
EQUIVALENT_ENDINGS = {"하였습니다": "했습니다", "되었습니다": "됐습니다"}
FORMAT_SYMBOLS = re.compile(r"[·→•]|^\s*[-*]\s", re.MULTILINE)
FALLING_RESULT = re.compile(r"단축|감소|줄[였이]|낮[췄춘추]")
RISING_RESULT = re.compile(r"증가|늘[렸리]|높[였이]")
SPECIFICITY = (
    (
        "action",
        (
            re.compile(r"구현|개발"),
            re.compile(r"설계"),
            re.compile(r"분석|조사"),
            re.compile(r"연동|연결"),
            re.compile(r"수정|조정|개선"),
            re.compile(r"재현"),
            re.compile(r"측정"),
            re.compile(r"정리"),
            re.compile(r"작성"),
        ),
        "직접 수행한 행동은 무엇인가요?",
    ),
    (
        "role",
        (re.compile(r"제가|저는|담당|맡[아았은]|역할|기여 범위|팀원으로"),),
        "본인이 맡은 범위를 확인할 수 있나요?",
    ),
    (
        "constraint",
        (
            re.compile(r"제약|한계"),
            re.compile(r"오류|결함|에러|버그"),
            re.compile(r"실패"),
            re.compile(r"충돌"),
            re.compile(r"타임아웃|시간 초과"),
            re.compile(r"병목"),
            re.compile(r"문제|원인"),
        ),
        "어떤 제약이나 시행착오가 있었나요?",
    ),
    (
        "result",
        (
            re.compile(r"검증|확인|점검"),
            re.compile(r"통과"),
            re.compile(r"측정"),
            re.compile(r"테스트|시험|검사"),
            FALLING_RESULT,
            RISING_RESULT,
        ),
        "결과나 검증 방법을 뒷받침할 근거가 있나요?",
    ),
)
GENERIC_CUES = set(
    (
        "제가 저는 직접 당시 위해 통해 해당 대해 관련 이러 그러 가장 새로 함께 스스로 우리 이후 이전 바탕 "
        "프로젝트 업무 경험 팀원 역할 담당 책임 수행 참여 진행 기여 활동 활용 사용 기록 작성 도입 확인 "
        "성공 성과 결과 성장 공유 완료 실행 개발 구현 적용 해결 개선 노력 기술 역량 지원 상황 과정 부분 목적 "
        "정리 관리 분석 검토 계획 비교 점검 준비 학습 진행 기획 설계 협업 방법 사례 내용 기간 시간 사용 방식 "
        "i we a an and or of the to for my our in on by as is was with from at project team work done ms s mb gb kb"
    ).split()
)
CUE_ALIASES = {"시험": "테스트", "에러": "오류", "버그": "결함", "문서화": "문서"}
LATIN_TOKENS = re.compile(r"[A-Za-z][A-Za-z0-9]*(?:(?:[._/-][A-Za-z0-9]+)|(?:[+#]+[0-9]*))*")
PARTICLE = re.compile(
    r"(?:으로부터|에게서|에서도|에서는|으로는|에서|에게|부터|까지|처럼|으로|에는|과의|와의|은|는|이|가|을|를|에|로|와|과|도|만|의)$"
)
ACTION_ENDING = re.compile(
    r"(?:하였습니다|했습니다|하겠습니다|하였으며|했으며|하였고|합니다|하였다|했다|했어요|하며|하여|해서|하고|했고|하는|하던|했던|하기|했을|한|해)$"
)
NON_PROSE = re.compile(r"^\s*(?:[-*+•·]\s|\d+[.)]\s|>|[\"“‘「『])")
MEASUREMENT = re.compile(
    r"(?<![a-z\d.,])[-+−]?\d+(?:,\d{3})*(?:\.\d+)?(?:[ \t]*(?:%p|%|ms|µs|μs|s|fps|qps|MB|GB|KB|퍼센트|밀리초|초|시간|개월|년|만\s*건|건|회|명|개|배))?(?![a-z\d])",
    re.IGNORECASE,
)
# JavaScript's \\b is ASCII-only; Python's \\b treats Hangul as a word character.
METRIC_NAME = re.compile(r"(?<![a-z0-9])p\d{2}(?:\.\d+)?(?![a-z0-9])", re.IGNORECASE)
SCOPE_STOP = re.compile(
    r"^(?:동료|팀원|팀이|팀은|본인|측정|응답|속도|지연|수치|시간|기준|처리|작성|인사이트|역량)$"
)
OTHER_SUBJECT = re.compile(r"(?:^|\s)(?:동료|팀원|다른\s*(?:팀|개발자))(?:들)?(?:가|은|는|이)(?=\s|$)")
SELF_SUBJECT = re.compile(r"(?:^|\s)(?:제가|저는|본인이)(?=\s|$)")
TEAM_SUBJECT = re.compile(r"(?:^|\s)(?:저희\s+)?팀(?:이|은|에서)(?=\s|$)")
_SUBJECT = r"제가|저는|본인이|동료|팀원|다른\s*(?:팀|개발자)|팀(?:이|은|에서)"
CLAUSE_BOUNDARY = re.compile(
    r"[;；]\s*|[,，]\s*(?=" + _SUBJECT + r")|(?<=고)\s+(?=" + _SUBJECT + r")"
    r"|(?<=며)\s+(?=" + _SUBJECT + r")|(?<=지만)\s+(?=" + _SUBJECT + r")"
)
CONNECTOR = re.compile(r"^(또한|특히|뿐만\s+아니라)(?=[\s,，]|$)")
ABSTRACT_PHRASE = re.compile(r"인사이트(?:를|의)?\s*(?:도출|발굴)|역량(?:을|의)?\s*(?:함양|제고)")
THROUGH_PHRASE = re.compile(r"(?<![\w·-])[\w][\w·-]*[을를][ \t]+통해(?=[ \t])")
OBJECT_PARTICLE = re.compile(r"[^\W_][을를](?=[\s,，]|$)")
SENTENCE_END = re.compile(r"[.!?。！？…]+[\"'”’」』)\]]*")
KOREAN_CUE = re.compile(r"^[가-힣]{2,}$")
IDENTIFIER = re.compile(r"[a-z][A-Z]|[a-z\d]_[a-z\d]")


def latin_words(text):
    return LATIN_TOKENS.findall(unicodedata.normalize("NFKC", text))


def content_cues(text):
    normalized = unicodedata.normalize("NFKC", text)
    cues = {
        word.lower()
        for word in latin_words(normalized)
        if word.lower() not in GENERIC_CUES
    }
    for matched in re.findall(r"[가-힣]+", normalized):
        stem = ACTION_ENDING.sub("", PARTICLE.sub("", matched))
        if re.match(r"^(?:배우|배웠|있습니|있었|했습니|합니|하였|했으며|됩니다|위하|이러한|그래서)", stem):
            continue
        if len(stem) >= 2 and stem not in GENERIC_CUES:
            cues.add(CUE_ALIASES.get(stem, stem))
    return cues


def _sentence_spans(line):
    spans = []
    start = 0
    for match in SENTENCE_END.finditer(line):
        end = match.end()
        if end < len(line) and not line[end].isspace():
            continue
        spans.append((start, end))
        start = end
    if start < len(line):
        spans.append((start, len(line)))
    return spans


def split_sentences(text):
    parts = []
    paragraph = 0
    for line in re.finditer(r"[^\r\n]+|(?:\r\n|[\r\n])+", text):
        raw = line.group(0)
        if not raw.strip():
            if raw not in ("\r\n", "\n", "\r"):
                paragraph += 1
            continue
        prose = not NON_PROSE.match(raw)
        for start, end in _sentence_spans(raw):
            segment = raw[start:end]
            body = segment.strip()
            if not body:
                continue
            lead = len(segment) - len(segment.lstrip())
            offset = line.start() + start + lead
            parts.append(
                {
                    "text": body,
                    "start": offset,
                    "end": offset + len(body),
                    "paragraph": paragraph,
                    "prose": prose,
                }
            )
        if not prose:
            paragraph += 1
    return parts


def canonical(text):
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", text)).strip()


def _actor_of(text):
    self_subject = bool(SELF_SUBJECT.search(text))
    if OTHER_SUBJECT.search(text):
        return "mixed" if self_subject else "other"
    return "team" if not self_subject and TEAM_SUBJECT.search(text) else "self"


def observations(parts):
    rows = []
    for part in parts:
        for raw in CLAUSE_BOUNDARY.split(part["text"]):
            text = canonical(raw)
            korean = [
                word
                for word in content_cues(text)
                if KOREAN_CUE.match(word) and not SCOPE_STOP.match(word)
            ]
            identifiers = [
                word for word in latin_words(text) if IDENTIFIER.search(word)
            ]
            scope = list(
                dict.fromkeys([*korean, *(word.lower() for word in identifiers)])
            )
            topics = [
                word
                for word in scope
                if not any(pattern.search(word) for _, patterns, _ in SPECIFICITY for pattern in patterns)
            ]
            amounts = [
                re.sub(r"[\s,]", "", value.lower()).replace("−", "-")
                for value in MEASUREMENT.findall(unicodedata.normalize("NFKC", text))
            ]
            metrics = [value.lower() for value in METRIC_NAME.findall(text)]
            direction = (
                "falling"
                if FALLING_RESULT.search(text)
                else "rising" if RISING_RESULT.search(text) else None
            )
            qualifier = (
                "negative"
                if re.search(r"하지\s*않|못했|미수행", text)
                else "planned" if re.search(r"할\s*계획|착수\s*예정|할\s*예정", text) else None
            )
            rows.append(
                {
                    "text": text,
                    "scope": scope,
                    "topics": topics,
                    "amounts": amounts,
                    "metrics": metrics,
                    "actor": _actor_of(text),
                    "direction": direction,
                    "qualifier": qualifier,
                }
            )
    return rows


def agrees_with_fact(draft, fact):
    if (
        draft["actor"] == "mixed"
        or draft["actor"] != fact["actor"]
        or draft["qualifier"] != fact["qualifier"]
        or (draft["direction"] and fact["direction"] and draft["direction"] != fact["direction"])
        or any(metric not in fact["metrics"] for metric in draft["metrics"])
    ):
        return False
    if draft["amounts"] and (
        len(draft["amounts"]) != len(fact["amounts"])
        or any(a != b for a, b in zip(draft["amounts"], fact["amounts"]))
    ):
        return False
    shared_scope = [word for word in fact["scope"] if word in draft["scope"]]
    if shared_scope and fact["text"] in draft["text"]:
        return True
    shared_topics = len([word for word in fact["topics"] if word in draft["topics"]])
    if draft["amounts"]:
        return shared_topics >= max(1, min(len(fact["topics"]), 2))
    return shared_topics > 0 or len(shared_scope) >= 2


def covered_axes(parts, facts):
    by_cue = {}
    for fact in facts:
        if fact.get("verified") is not True or not isinstance(fact.get("text"), str):
            continue
        for proof in observations(split_sentences(fact["text"])):
            proof["id"] = fact["id"]
            for cue in proof["scope"]:
                by_cue.setdefault(cue, []).append(proof)
    axes = set()
    fact_ids = set()
    for draft in observations(parts):
        candidates = []
        seen = set()
        for cue in draft["scope"]:
            for proof in by_cue.get(cue, []):
                if id(proof) not in seen:
                    seen.add(id(proof))
                    candidates.append(proof)
        for fact in candidates:
            if not agrees_with_fact(draft, fact):
                continue
            for axis, cues, _ in SPECIFICITY:
                if axis == "result" and fact["amounts"] and not draft["amounts"]:
                    continue
                if any(
                    cue.search(draft["text"]) and cue.search(fact["text"])
                    for cue in cues
                ):
                    axes.add(axis)
                    fact_ids.add(fact["id"])
    return axes, fact_ids


def _ending_of(part):
    if not part["prose"]:
        return None
    match = END_FORM.search(part["text"])
    if not match:
        return None
    return EQUIVALENT_ENDINGS.get(match.group(1), match.group(1))


def has_concrete_outcome(text):
    outcome = any(
        re.search(r"[a-z가-힣%]", amount, re.IGNORECASE)
        for amount in MEASUREMENT.findall(text)
    ) or bool(FALLING_RESULT.search(text) or RISING_RESULT.search(text) or re.search(r"통과|해결|사라졌", text))
    return bool(outcome and any(cue.search(text) for cue in SPECIFICITY[0][1]))


def mark_paragraph_style(parts, add, pattern_hits, cliche_hits):
    paragraphs = {}
    for index, part in enumerate(parts):
        if not part["prose"]:
            continue
        paragraphs.setdefault(part["paragraph"], []).append((index, part))
    for paragraph in paragraphs.values():
        openers = {}
        for index, part in paragraph:
            phrase = CONNECTOR.match(part["text"])
            if phrase:
                key = canonical(phrase.group(0))
                openers.setdefault(key, []).append(
                    {"index": index, "end": part["start"] + len(phrase.group(0))}
                )
            phrases = list(ABSTRACT_PHRASE.finditer(part["text"]))
            if not phrases:
                continue
            following = ""
            position = [i for i, item in enumerate(paragraph) if item[0] == index][0]
            if position + 1 < len(paragraph):
                following = paragraph[position + 1][1]["text"]
            if has_concrete_outcome(f"{part['text']} {following}"):
                continue
            for match in phrases:
                start = part["start"] + match.start()
                add(
                    start,
                    start + len(match.group(0)),
                    "abstract_phrase",
                    "어떤 행동이나 결과를 뜻하는지 구체적으로 써 보세요.",
                )
            cliche_hits.add(index)
        for hits in openers.values():
            repeated = set()
            for index in range(len(hits) - 2):
                if hits[index + 2]["index"] - hits[index]["index"] <= 4:
                    for hit in hits[index : index + 3]:
                        repeated.add(hit["index"])
            positions = {item[0]: item[1] for item in paragraph}
            for index in repeated:
                pattern_hits.add(index)
                part = positions[index]
                end = next(hit["end"] for hit in hits if hit["index"] == index)
                add(
                    part["start"],
                    end,
                    "repeated_connector",
                    "가까운 문장에서 같은 접속 표현으로 시작합니다.",
                )
        if len(paragraph) < 5:
            continue
        lengths = [len(graphemes(part["text"])) for _, part in paragraph]
        mean = sum(lengths) / len(lengths)
        variance = sum((value - mean) ** 2 for value in lengths) / len(lengths)
        if mean and math.sqrt(variance) / mean <= 0.15:
            for index, _ in paragraph:
                pattern_hits.add(index)
            add(
                paragraph[0][1]["start"],
                paragraph[-1][1]["end"],
                "uniform_sentence_lengths",
                "문장 길이가 비슷하게 이어집니다. 내용에 맞게 문장을 나누거나 이어 보세요.",
            )


def score_text(text, kind="self_intro", facts=None):
    """Port of ``scoreText``. Uncalibrated local feedback, never a pass estimate."""
    facts = facts or []
    parts = split_sentences(text)
    result = {
        "total": None,
        "axes": {"pattern": None, "cliche": None, "specificity_deficit": None},
        "highlights": [],
        "questions": [],
        "factIds": [],
        "abstain": True,
        "calibrated": False,
        "confidence": "low",
        "version": VERSION,
    }
    if not parts or kind not in KINDS:
        return result

    def add(start, end, rule, reason):
        result["highlights"].append(
            {
                "start": start,
                "end": end,
                "rule": rule,
                "reason": reason,
                "quote": text[start:end],
            }
        )

    pattern_hits = set()
    cliche_hits = set()
    for index, part in enumerate(parts):
        for match in STOCK_PHRASES.finditer(part["text"]):
            add(
                part["start"] + match.start(),
                part["start"] + match.end(),
                "cliche_phrase",
                "자주 쓰이는 표현입니다. 연결되는 행동이나 근거를 확인하세요.",
            )
            cliche_hits.add(index)
        through = list(THROUGH_PHRASE.finditer(part["text"])) if part["prose"] else []
        if through:
            last = through[-1]
            if len(through) > 1 and OBJECT_PARTICLE.search(
                part["text"][last.end():]
            ):
                add(
                    part["start"] + through[0].start(),
                    part["start"] + last.end(),
                    "nested_through",
                    "수단을 나타내는 표현이 한 문장에 겹칩니다. 수행한 일을 동사로 직접 써 보세요.",
                )
                cliche_hits.add(index)
        if kind == "self_intro" and len(FORMAT_SYMBOLS.findall(part["text"])) >= 3:
            pattern_hits.add(index)
            add(
                part["start"],
                part["end"],
                "symbol_density",
                "한 문장에 열거 기호가 여러 번 나타납니다.",
            )
    start = 0
    while start < len(parts):
        ending = _ending_of(parts[start])
        end = start + 1
        while (
            ending
            and end < len(parts)
            and parts[end]["paragraph"] == parts[start]["paragraph"]
            and _ending_of(parts[end]) == ending
        ):
            end += 1
        if end - start >= 3:
            for index in range(start, end):
                pattern_hits.add(index)
            add(
                parts[start]["start"],
                parts[end - 1]["end"],
                "repeated_ending",
                "세 문장 이상이 같은 종결 표현으로 끝납니다.",
            )
        start = end

    axes_found, fact_ids = covered_axes(parts, facts)
    result["factIds"] = [fact["id"] for fact in facts if fact.get("id") in fact_ids]
    missing = [row for row in SPECIFICITY if row[0] not in axes_found]
    result["questions"] = [row[2] for row in missing]
    result["abstain"] = count_text(text.strip(), {"normalize": "NFC"})["chars"] < 300
    if not result["abstain"]:
        mark_paragraph_style(parts, add, pattern_hits, cliche_hits)
    pattern = 30 * len(pattern_hits) / len(parts)
    cliche = 30 * len(cliche_hits) / len(parts)
    deficit = 40 * len(missing) / len(SPECIFICITY)
    result["axes"] = {
        "pattern": round(pattern * 10) / 10,
        "cliche": round(cliche * 10) / 10,
        "specificity_deficit": deficit,
    }
    result["total"] = _round(pattern + cliche + deficit)
    result["highlights"].sort(key=lambda item: (item["start"], item["end"]))
    result["confidence"] = "low" if result["abstain"] else "unassessed"
    return result
