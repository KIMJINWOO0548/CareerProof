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

import hashlib
import math
import re
import unicodedata
from bisect import bisect_left, bisect_right
from decimal import Context, Decimal

from .mcp_contract import ToolFailure, normalize_text

VERSION = "ko-rules-3-py"
LIMITS = (
    "문장 분할은 줄바꿈과 문장부호 기준이며 브라우저의 ICU 문장 분할과 미세하게 다를 수 있습니다.",
    "글자 수는 결합 문자와 이모지 연결열을 합쳐 세는 근사 계산입니다.",
)
KINDS = ("self_intro", "career_desc")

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
    rule = rule or {}
    logical = normalize_text(text)
    lines = logical.count("\n") + 1
    if rule.get("includeSpaces") is False:
        logical = logical.replace(" ", "")
    chars = len(graphemes(logical))
    try:
        size = len(logical.encode(rule.get("byteEncoding", "utf8")))
    except UnicodeEncodeError:
        size = None

    violations = []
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
    if size is None:
        status = "unencodable"
        violations.append("CP949로 표현할 수 없는 문자가 있습니다.")
    elif violations:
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
GENERIC_CUES = {
    "제가",
    "저는",
    "직접",
    "당시",
    "위해",
    "통해",
    "해당",
    "대해",
    "관련",
    "이러",
    "그러",
    "가장",
    "새로",
    "함께",
    "스스로",
    "우리",
    "이후",
    "이전",
    "바탕",
    "프로젝트",
    "업무",
    "경험",
    "팀원",
    "역할",
    "담당",
    "책임",
    "수행",
    "참여",
    "진행",
    "기여",
    "활동",
    "활용",
    "사용",
    "기록",
    "작성",
    "도입",
    "확인",
    "성공",
    "성과",
    "결과",
    "성장",
    "공유",
    "완료",
    "실행",
    "개발",
    "구현",
    "적용",
    "해결",
    "개선",
    "노력",
    "기술",
    "역량",
    "지원",
    "상황",
    "과정",
    "부분",
    "목적",
    "정리",
    "관리",
    "분석",
    "검토",
    "계획",
    "비교",
    "점검",
    "준비",
    "학습",
    "기획",
    "설계",
    "협업",
    "방법",
    "사례",
    "내용",
    "기간",
    "시간",
    "방식",
    "i",
    "we",
    "a",
    "an",
    "and",
    "or",
    "of",
    "the",
    "to",
    "for",
    "my",
    "our",
    "in",
    "on",
    "by",
    "as",
    "is",
    "was",
    "with",
    "from",
    "at",
    "project",
    "team",
    "work",
    "done",
    "ms",
    "s",
    "mb",
    "gb",
    "kb",
}
CUE_ALIASES = {"시험": "테스트", "에러": "오류", "버그": "결함", "문서화": "문서"}
LATIN_TOKENS = re.compile(
    r"[A-Za-z][A-Za-z0-9]*(?:(?:[._/-][A-Za-z0-9]+)|(?:[+#]+[0-9]*))*"
)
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
_NATIVE_ONES = "한|두|세|네|다섯|여섯|일곱|여덟|아홉"
_NATIVE_TENS = "열|스무|스물|서른|마흔|쉰|예순|일흔|여든|아흔"
_COUNT_TRAILING = "이상|이하|미만|초과|가량|정도|내외|까지|부터"
COUNT_CLAIM = re.compile(
    r"(?P<amount>(?<![a-z0-9.,])[-+−]?[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?|"
    rf"(?P<native>(?<![가-힣a-z0-9])(?:(?:{_NATIVE_TENS})(?:\s*(?:{_NATIVE_ONES}))?|{_NATIVE_ONES}))(?=\s*건))"
    r"\s*(?P<unit>만\s*건|건|회|명|개(?!월)|번)"
    rf"(?=$|[^가-힣a-z0-9]|[을를이가은는도만과와에의]|으로|씩|보다|{_COUNT_TRAILING})",
    re.IGNORECASE,
)
COUNT_TOPIC = re.compile(r"시험|검증|테스트")
COUNT_ACTION = re.compile(
    r"^(?:[을를]\s*)?(?:수행|진행|실시|완료|검증|시험|테스트)"
    r"(?:\s*(?:하였습니다|했습니다|하였다|했다|했음|함))?[.!?]?$"
)
EXACT_COUNT = re.compile(r"[0-9]+(?:,[0-9]{3})*")
COUNT_QUALIFIER = re.compile(
    r"(?:^|\s)(?:약|최소|최대|대략|평균|총합|추정|목표|예상)\s*$|"
    r"[0-9,]+\s*[~∼–—±-]\s*$"
)
COUNT_TRAILING_QUALIFIER = re.compile(rf"^(?:{_COUNT_TRAILING})\s*")
WITHDRAWN_MEASUREMENT = re.compile(
    r"\s*(?:이|해당|앞선)\s*(?:수치|측정값|측정치)(?:는|를|을)?\s*"
    r"(?:측정\s*오류로\s*)?(?:철회|취소)(?:했|하였|됐|되었)"
)
UNIT_CLAIM = re.compile(
    r"(?P<amount>(?<![a-z0-9.,])[-+−]?[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)[ \t]*"
    r"(?P<unit>개월|년|밀리초|ms|초|s|배)"
    rf"(?=$|[^가-힣a-z0-9]|[을를이가은는도만과와에의로]|간|동안|씩|보다|{_COUNT_TRAILING})",
    re.IGNORECASE,
)
UNIT_DIMENSIONS = {
    "년": ("개월", 12),
    "개월": ("개월", 1),
    "초": ("ms", 1000),
    "s": ("ms", 1000),
    "밀리초": ("ms", 1),
    "ms": ("ms", 1),
    "배": ("배", 1),
}
UNIT_ACTION = re.compile(
    r"^(?:간|동안|만큼|까지|으로|로|을|를|이|가)?\s*"
    r"(?:(?:근무|참여|재직|운영|수행|소요|측정|기록|유지|개선|단축|감소|증가|달성)"
    r"(?:했습니다|하였습니다|했다|하였음|했음|되었습니다|됐다|됐습니다)"
    r"|(?:줄였|낮췄|늘렸|높였)(?:습니다|다|음)|걸렸(?:습니다|다)|였습니다|입니다)[.!?]?$"
)
PERCENTAGE_CLAIM = re.compile(
    r"(?P<amount>(?<![a-z0-9.,])[-+−]?[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)[ \t]*"
    r"(?P<unit>%[ \t]*p|(?:%|퍼센트)[ \t]*포인트|%|퍼센트)(?![a-z0-9])",
    re.IGNORECASE,
)
EXACT_PERCENTAGE = re.compile(r"[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?")
_PAST_PERCENTAGE_ACTION = r"했습니다|하였습니다|했다|하였다|했음|하였음"
PERCENTAGE_ACTION = re.compile(
    r"^(?:[을를]\s*)?(?:"
    rf"(?P<decreased>줄였(?:습니다|다|음)|낮췄(?:습니다|다|음)|(?:감소|단축|절감)(?:{_PAST_PERCENTAGE_ACTION}))|"
    rf"(?P<increased>늘렸(?:습니다|다|음)|높였(?:습니다|다|음)|(?:증가|향상)(?:{_PAST_PERCENTAGE_ACTION}))|"
    rf"(?P<attained>달성(?:{_PAST_PERCENTAGE_ACTION})))"
    r"[.!?]?$"
)
PERCENTAGE_UNCLEAR_SCOPE = re.compile(
    r"(?:작년|올해|지난해|당해|금년|전년|전월|지난달|최근|이번\s*달|지난\s*분기|이번\s*분기)"
    r"|(?:\d+\s*(?:월|분기|주차))(?![0-9])"
    r"|(?:^|\s)(?:예상|목표|추정|예측|계획|예정|약|대략)(?:이|가|을|를|은|는|한|된)?(?![가-힣])"
)
_PERIOD_MONTH = r"(?:0?[1-9]|1[0-2])(?![0-9])"
_PERIOD_DAY = r"(?:0?[1-9]|[12][0-9]|3[01])(?![0-9])"
_PERIOD_YEAR = r"(?:19|20)[0-9]{2}"
_PERIOD_CALENDAR = (
    rf"(?:년(?:\s*{_PERIOD_MONTH}월(?:\s*{_PERIOD_DAY}일)?)?"
    rf"|[./-]\s*{_PERIOD_MONTH}(?:[./-]\s*{_PERIOD_DAY})?)"
)
_PERIOD_DATE = rf"{_PERIOD_YEAR}{_PERIOD_CALENDAR}?"
_PERIOD_OPEN_END = r"현재|재직\s*중|present|now"
_PERIOD_JOIN = r"\s*(?:~|∼|–|—|-|to)\s*"
_PERIOD_END = rf"(?:{_PERIOD_JOIN}(?:{_PERIOD_DATE}|{_PERIOD_OPEN_END}))?"
_PERIOD_VALUE = rf"{_PERIOD_DATE}{_PERIOD_END}"
COUNT_PERIOD = re.compile(
    rf"(?<![\w.,])(?P<value>{_PERIOD_YEAR}{_PERIOD_CALENDAR}{_PERIOD_END}|"
    rf"{_PERIOD_YEAR}{_PERIOD_JOIN}{_PERIOD_YEAR}{_PERIOD_CALENDAR})"
    r"(?:(?P<bound>부터|까지)|에는|에|의)?(?![a-z0-9])",
    re.IGNORECASE,
)
_PERIOD_HEADING_PREFIX = r"(?:#{1,6}\s+)?(?:기간\s*[:：]\s*)?\[?"
COUNT_PERIOD_HEADING = re.compile(
    rf"{_PERIOD_HEADING_PREFIX}(?P<value>{_PERIOD_VALUE})"
    r"(?:\s*(?:실적|성과|경력|기간)(?:입니다)?)?\]?\s*[.:：]?",
    re.IGNORECASE,
)
COUNT_PERIOD_HEADING_LEAD = re.compile(
    rf"{_PERIOD_HEADING_PREFIX}{_PERIOD_YEAR}(?:년|(?=[\s./:~-]))"
)
NUMERIC_EVIDENCE_LIMIT = 40
# JavaScript's \\b is ASCII-only; Python's \\b treats Hangul as a word character.
METRIC_NAME = re.compile(r"(?<![a-z0-9])p\d{2}(?:\.\d+)?(?![a-z0-9])", re.IGNORECASE)
SCOPE_STOP = re.compile(
    r"^(?:동료|팀원|팀이|팀은|본인|측정|응답|속도|지연|수치|시간|기준|처리|작성|인사이트|역량)$"
)
OTHER_SUBJECT = re.compile(
    r"(?:^|\s)(?:동료|팀원|다른\s*(?:팀|개발자))(?:들)?(?:가|은|는|이)(?=\s|$)"
)
SELF_SUBJECT = re.compile(r"(?:^|\s)(?:제가|저는|본인이)(?=\s|$)")
TEAM_SUBJECT = re.compile(r"(?:^|\s)(?:저희\s+)?팀(?:이|은|에서)(?=\s|$)")
_SUBJECT = r"제가|저는|본인이|동료|팀원|다른\s*(?:팀|개발자)|팀(?:이|은|에서)"
CLAUSE_BOUNDARY = re.compile(
    r"[;；]\s*|[,，]\s*(?=" + _SUBJECT + r")|(?<=고)\s+(?=" + _SUBJECT + r")"
    r"|(?<=며)\s+(?=" + _SUBJECT + r")|(?<=지만)\s+(?=" + _SUBJECT + r")"
)
CONNECTOR = re.compile(r"^(또한|특히|뿐만\s+아니라)(?=[\s,，]|$)")
ABSTRACT_PHRASE = re.compile(
    r"인사이트(?:를|의)?\s*(?:도출|발굴)|역량(?:을|의)?\s*(?:함양|제고)"
)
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
        if re.match(
            r"^(?:배우|배웠|있습니|있었|했습니|합니|하였|했으며|됩니다|위하|이러한|그래서)",
            stem,
        ):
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
    seen = set()
    for part in parts:
        for raw in CLAUSE_BOUNDARY.split(part["text"]):
            text = canonical(raw)
            if text in seen:
                continue
            seen.add(text)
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
                if not any(
                    pattern.search(word)
                    for _, patterns, _ in SPECIFICITY
                    for pattern in patterns
                )
            ]
            amounts = [
                re.sub(r"[\s,]", "", value.lower()).replace("−", "-")
                for value in MEASUREMENT.findall(unicodedata.normalize("NFKC", text))
            ]
            metrics = [value.lower() for value in METRIC_NAME.findall(text)]
            direction = (
                "falling"
                if FALLING_RESULT.search(text)
                else "rising"
                if RISING_RESULT.search(text)
                else None
            )
            qualifier = (
                "negative"
                if re.search(r"하지\s*않|못했|미수행", text)
                else "planned"
                if re.search(r"할\s*계획|착수\s*예정|할\s*예정", text)
                else None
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
                    "cues": {
                        axis: {cue for cue in cues if cue.search(text)}
                        for axis, cues, _ in SPECIFICITY
                    },
                }
            )
    return rows


def agrees_with_fact(draft, fact):
    if (
        draft["actor"] == "mixed"
        or draft["actor"] != fact["actor"]
        or draft["qualifier"] != fact["qualifier"]
        or (
            draft["direction"]
            and fact["direction"]
            and draft["direction"] != fact["direction"]
        )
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
    fact_parts = (
        part
        for fact in facts
        if fact.get("verified") is True
        for part in split_sentences(normalize_text(fact["text"]))
    )
    for proof in observations(fact_parts):
        if proof["actor"] == "mixed":
            continue
        actor, qualifier = proof["actor"], proof["qualifier"]
        amounts = tuple(proof["amounts"])
        for cue in proof["scope"]:
            by_cue.setdefault((actor, qualifier, None, cue), []).append(proof)
            if amounts:
                by_cue.setdefault((actor, qualifier, amounts, cue), []).append(proof)
    axes = set()
    for draft in observations(parts):
        if draft["actor"] == "mixed" or not any(draft["cues"].values()):
            continue
        candidates = []
        seen = set()
        key = (draft["actor"], draft["qualifier"], tuple(draft["amounts"]) or None)
        for cue in draft["scope"]:
            for proof in by_cue.get((*key, cue), []):
                if id(proof) not in seen:
                    seen.add(id(proof))
                    candidates.append(proof)
        for fact in candidates:
            if not agrees_with_fact(draft, fact):
                continue
            for axis in draft["cues"].keys() - axes:
                if axis == "result" and fact["amounts"] and not draft["amounts"]:
                    continue
                if draft["cues"][axis] & fact["cues"][axis]:
                    axes.add(axis)
            if len(axes) == len(SPECIFICITY):
                return axes
    return axes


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
    ) or bool(
        FALLING_RESULT.search(text)
        or RISING_RESULT.search(text)
        or re.search(r"통과|해결|사라졌", text)
    )
    return bool(outcome and any(cue.search(text) for cue in SPECIFICITY[0][1]))


def mark_paragraph_style(parts, add, pattern_hits, cliche_hits):
    paragraphs = {}
    for index, part in enumerate(parts):
        if not part["prose"]:
            continue
        paragraphs.setdefault(part["paragraph"], []).append((index, part))
    for paragraph in paragraphs.values():
        openers = {}
        for position, (index, part) in enumerate(paragraph):
            phrase = CONNECTOR.match(part["text"])
            if phrase:
                key = canonical(phrase.group(0))
                openers.setdefault(key, []).append(
                    (index, part["start"], part["start"] + len(phrase.group(0)))
                )
            phrases = list(ABSTRACT_PHRASE.finditer(part["text"]))
            if not phrases:
                continue
            following = ""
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
                    "어떤 행동이나 결과를 뜻하는지가 구체적으로 드러나야 합니다.",
                )
            cliche_hits.add(index)
        for hits in openers.values():
            repeated = set()
            for index in range(len(hits) - 2):
                if hits[index + 2][0] - hits[index][0] <= 4:
                    repeated.update(hits[index : index + 3])
            for index, start, end in repeated:
                pattern_hits.add(index)
                add(
                    start,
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
                "문장 길이가 비슷하게 이어집니다. 내용에 맞춰 문장을 나누거나 잇는 조정이 필요합니다.",
            )


def score_text(text, kind="self_intro", facts=None):
    """Port of ``scoreText``. Uncalibrated local feedback, never a pass estimate."""
    facts = facts or []
    original = text
    text, original_span = normalized_spans(original)
    parts = split_sentences(text)
    result = {
        "total": None,
        "axes": {"pattern": None, "cliche": None, "specificity_deficit": None},
        "highlights": [],
        "questions": [],
        "abstain": True,
        "version": VERSION,
    }
    if not parts or kind not in KINDS:
        return result

    def add(start, end, rule, reason):
        start, end = original_span(start, end)
        result["highlights"].append(
            {
                "start": start,
                "end": end,
                "rule": rule,
                "reason": reason,
                "quote": original[start:end],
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
                "자주 쓰이는 표현이며 연결되는 행동이나 근거의 확인이 필요합니다.",
            )
            cliche_hits.add(index)
        through = list(THROUGH_PHRASE.finditer(part["text"])) if part["prose"] else []
        if through:
            last = through[-1]
            if len(through) > 1 and OBJECT_PARTICLE.search(part["text"][last.end() :]):
                add(
                    part["start"] + through[0].start(),
                    part["start"] + last.end(),
                    "nested_through",
                    "수단을 나타내는 표현이 한 문장에 겹칩니다. 수행한 일이 동사로 직접 드러나야 합니다.",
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

    axes_found = covered_axes(parts, facts)
    missing = [row for row in SPECIFICITY if row[0] not in axes_found]
    result["questions"] = [row[2] for row in missing]
    result["abstain"] = count_text(text.strip())["chars"] < 300
    if not result["abstain"]:
        mark_paragraph_style(parts, add, pattern_hits, cliche_hits)
    pattern = 30 * len(pattern_hits) / len(parts)
    cliche = 30 * len(cliche_hits) / len(parts)
    deficit = 40 * len(missing) / len(SPECIFICITY)
    result["axes"] = {
        "pattern": _round(pattern * 10) / 10,
        "cliche": _round(cliche * 10) / 10,
        "specificity_deficit": deficit,
    }
    result["total"] = _round(pattern + cliche + deficit)
    result["highlights"].sort(key=lambda item: (item["start"], item["end"]))
    return result


def normalized_spans(original, *, compatibility=False):
    """Normalize Unicode and line endings and project spans to original code points."""
    normalized = normalize_text(original)
    decomposition = "NFD"
    if compatibility:
        normalized = unicodedata.normalize("NFKC", normalized)
        decomposition = "NFKD"
    if original == normalized:
        return normalized, lambda start, end: (start, end)

    original_positions = [0]
    original_units = [0]
    for match in re.finditer(r"\r\n|[\s\S]", original):
        value = match.group()
        width = (
            1 if value == "\r\n" else len(unicodedata.normalize(decomposition, value))
        )
        original_positions.append(match.end())
        original_units.append(original_units[-1] + width)
    normalized_units = [0]
    for char in normalized:
        normalized_units.append(
            normalized_units[-1] + len(unicodedata.normalize(decomposition, char))
        )

    def project(start, end):
        raw_start = bisect_right(original_units, normalized_units[start]) - 1
        raw_end = bisect_left(original_units, normalized_units[end])
        return original_positions[raw_start], original_positions[raw_end]

    return normalized, project


def _period_key(value):
    parts = tuple(str(int(part)) for part in re.findall(r"[0-9]+", value))
    if re.search(_PERIOD_OPEN_END, value, re.IGNORECASE):
        return (*parts, "present")
    return parts


def _consistent_period(*periods):
    # An empty tuple means unstated. None means conflicting or unrecognized.
    explicit = set(periods) - {()}
    if len(explicit) > 1:
        return None
    return next(iter(explicit), ())


def _scoped_sentences(original, find_claims):
    normalized, project = normalized_spans(original, compatibility=True)
    heading_period = ()
    body_paragraph = None
    for part in split_sentences(normalized):
        sentence = part["text"]
        heading = COUNT_PERIOD_HEADING.fullmatch(sentence)
        if heading:
            heading_period = _period_key(heading["value"])
            body_paragraph = None
            continue
        if body_paragraph is None:
            body_paragraph = part["paragraph"]
        elif body_paragraph != part["paragraph"]:
            heading_period = ()
        claims = find_claims(sentence)
        if not claims and COUNT_PERIOD_HEADING_LEAD.match(sentence):
            heading_period = None
            body_paragraph = None
            continue
        if claims:
            fields = sentence[: claims[0].start()], sentence[claims[-1].end() :]
            inline = (
                None if match["bound"] else _period_key(match["value"])
                for field in fields
                for match in COUNT_PERIOD.finditer(field)
            )
            yield part, claims, project, _consistent_period(heading_period, *inline)


def _find_count_claims(sentence):
    return list(COUNT_CLAIM.finditer(sentence))


def _count_sentences(original):
    return _scoped_sentences(original, _find_count_claims)


def _find_percentage_claims(sentence):
    return list(PERCENTAGE_CLAIM.finditer(sentence))


def _percentage_sentences(original):
    return _scoped_sentences(original, _find_percentage_claims)


def _find_unit_claims(sentence):
    # Calendar labels identify the observation period, not a duration claim.
    return [
        match
        for match in UNIT_CLAIM.finditer(sentence)
        if not (match["unit"] == "년" and re.fullmatch(_PERIOD_YEAR, match["amount"]))
    ]


def _unit_sentences(original):
    return _scoped_sentences(original, _find_unit_claims)


def _unit_scope(sentence, claims):
    before = COUNT_PERIOD.sub("", sentence[: claims[0].start()]).strip()
    after = COUNT_PERIOD.sub("", sentence[claims[-1].end() :]).strip()
    before = COUNT_QUALIFIER.sub("", before).strip()
    after = COUNT_TRAILING_QUALIFIER.sub("", after).strip()
    target = OTHER_SUBJECT.sub("", TEAM_SUBJECT.sub("", SELF_SUBJECT.sub("", before)))
    dimension, _ = UNIT_DIMENSIONS[claims[0]["unit"].lower()]
    if dimension == "개월":
        after = re.sub(r"^(?:간|동안)\s*", "", after)
    if (
        not UNIT_ACTION.fullmatch(after)
        or not re.search(r"[가-힣a-zA-Z]{2}", target)
        or PERCENTAGE_UNCLEAR_SCOPE.search(before)
        or _actor_of(sentence) == "mixed"
        or (SELF_SUBJECT.search(sentence) and TEAM_SUBJECT.search(sentence))
    ):
        return None
    # Preserve the particle and action. A change of 300ms and a final value
    # of 300ms are different claims even when both concern the same endpoint.
    return ("unit", dimension, " ".join(before.split()), re.sub(r"[\s.!?]+", "", after))


def _unit_quantity(sentence, claims):
    claim = claims[0]
    raw = claim["amount"].replace(",", "")
    if (
        len(claims) != 1
        or len(raw) > 18
        or not EXACT_PERCENTAGE.fullmatch(claim["amount"])
        or COUNT_QUALIFIER.search(sentence[: claim.start()].rstrip())
        or COUNT_TRAILING_QUALIFIER.match(sentence[claim.end() :].lstrip())
    ):
        return None
    dimension, multiplier = UNIT_DIMENSIONS[claim["unit"].lower()]
    # At most 18 input characters plus the three digits from the ms scale.
    # Use a private decimal context even when a desktop caller changed its own.
    arithmetic = Context(prec=24)
    amount = format(
        arithmetic.normalize(arithmetic.multiply(Decimal(raw), Decimal(multiplier))),
        "f",
    )
    return amount + dimension


def _count_scope(sentence, claims):
    """Only equate exact contextual wording around an explicit test count."""
    before = COUNT_PERIOD.sub("", sentence[: claims[0].start()]).strip()
    after = COUNT_PERIOD.sub("", sentence[claims[-1].end() :]).strip()
    before = COUNT_QUALIFIER.sub("", before).strip()
    after = COUNT_TRAILING_QUALIFIER.sub("", after)
    if (
        not COUNT_TOPIC.search(before)
        or not COUNT_ACTION.fullmatch(after)
        or _actor_of(sentence) == "mixed"
        or not re.search(
            r"[가-힣A-Za-z0-9]", COUNT_TOPIC.sub("", SELF_SUBJECT.sub("", before))
        )
    ):
        return None
    return " ".join(before.split()), re.sub(r"[\s.!?]+", "", after)


def _count_quantity(sentence, claims):
    first = claims[0]
    if (
        len(claims) == 1
        and first["unit"] == "건"
        and EXACT_COUNT.fullmatch(first["amount"])
        and not COUNT_QUALIFIER.search(sentence[: first.start()].rstrip())
        and not COUNT_TRAILING_QUALIFIER.match(sentence[first.end() :].lstrip())
    ):
        return (first["amount"].replace(",", "").lstrip("0") or "0") + "건"
    return None


def _percentage_unit(claim):
    unit = "".join(claim["unit"].lower().split())
    return "%p" if unit in ("%p", "%포인트", "퍼센트포인트") else "%"


def _percentage_scope(sentence, claims):
    unit = _percentage_unit(claims[0])
    if any(_percentage_unit(claim) != unit for claim in claims):
        return None
    before = COUNT_PERIOD.sub("", sentence[: claims[0].start()]).strip()
    after = COUNT_PERIOD.sub("", sentence[claims[-1].end() :]).strip()
    before = COUNT_QUALIFIER.sub("", before).strip()
    after = COUNT_TRAILING_QUALIFIER.sub("", after).strip()
    action = PERCENTAGE_ACTION.fullmatch(after)
    actor = _actor_of(sentence)
    target = OTHER_SUBJECT.sub("", TEAM_SUBJECT.sub("", SELF_SUBJECT.sub("", before)))
    if (
        not action
        or actor == "mixed"
        or (SELF_SUBJECT.search(sentence) and TEAM_SUBJECT.search(sentence))
        or PERCENTAGE_UNCLEAR_SCOPE.search(before)
        or not re.search(r"[가-힣A-Za-z0-9]{2}", target)
    ):
        return None
    return " ".join(before.split()), action.lastgroup, actor, unit


def _percentage_quantity(sentence, claims):
    if len(claims) != 1:
        return None
    (claim,) = claims
    if (
        not EXACT_PERCENTAGE.fullmatch(claim["amount"])
        or COUNT_QUALIFIER.search(sentence[: claim.start()].rstrip())
        or COUNT_TRAILING_QUALIFIER.match(sentence[claim.end() :].lstrip())
    ):
        return None
    whole, _, fraction = claim["amount"].replace(",", "").partition(".")
    whole = whole.lstrip("0") or "0"
    fraction = fraction.rstrip("0")
    amount = f"{whole}.{fraction}" if fraction else whole
    return amount + _percentage_unit(claim)


def _withdrawal_follows(fact, end, by_id):
    tail = fact["text"][end:].strip()
    if not tail:
        # Generated fact ordinals reflect extraction order. Caller array order
        # alone cannot establish sentence adjacency.
        match = re.fullmatch(r"(f-[a-f0-9]{32}-?[a-f0-9]{32})-([0-9]+)", fact["id"])
        if match:
            following = by_id.get(f"{match[1]}-{int(match[2]) + 1}")
            origin_fields = ("source", "page", "section", "period")
            if following and all(
                fact.get(k) == following.get(k) for k in origin_fields
            ):
                tail = following["text"]
    return WITHDRAWN_MEASUREMENT.match(tail)


def _index_quantities(facts, sentences, scope_of, quantity_of):
    by_scope = {}
    has_quantities = False
    by_id = {fact["id"]: fact for fact in facts}
    for fact in sorted(facts, key=lambda item: item["id"]):
        label = unicodedata.normalize("NFKC", fact.get("period", "")).strip()
        stated = COUNT_PERIOD_HEADING.fullmatch(label)
        fact_period = (
            _period_key(stated["value"]) if stated else (None if label else ())
        )
        for part, claims, project, inline_period in sentences(fact["text"]):
            has_quantities = True
            sentence = part["text"]
            scope = scope_of(sentence, claims)
            if scope is None:
                continue
            quantity = quantity_of(sentence, claims)
            entry = None
            if quantity is not None:
                start, end = project(part["start"], part["end"])
                if not _withdrawal_follows(fact, end, by_id):
                    entry = {
                        "factId": fact["id"],
                        "quote": fact["text"][start:end],
                        "quantity": quantity,
                    }
                    if fact.get("page") is not None:
                        entry["page"] = fact["page"]
            period = _consistent_period(fact_period, inline_period)
            by_scope.setdefault(scope, []).append((period, entry))
    return by_scope, has_quantities


def _quantity_evidence(sources, period):
    evidence = {}
    ambiguous = period is None
    for source_period, entry in sources:
        if source_period != period:
            # Explicitly different periods are distinct. A missing or unclear
            # period may overlap an otherwise matching source.
            ambiguous |= not source_period or not period
        elif entry is None or period is None:
            ambiguous = True
        else:
            evidence.setdefault((entry["factId"], entry["quantity"]), entry)
    if len(evidence) > NUMERIC_EVIDENCE_LIMIT:
        raise ToolFailure("OUTPUT_TOO_LARGE")
    return list(evidence.values()), {quantity for _, quantity in evidence}, ambiguous


def _numeric_checks(text, facts, sentences, scope_of, quantity_of):
    draft_quantities = list(sentences(text))
    if not draft_quantities:
        return []
    by_scope, has_quantities = _index_quantities(
        facts, sentences, scope_of, quantity_of
    )
    checks = []
    for part, claims, project, period in draft_quantities:
        sentence = part["text"]
        scope = scope_of(sentence, claims)
        quantity = quantity_of(sentence, claims)
        evidence = []
        quantities = set()
        ambiguous = False
        if quantity is not None:
            evidence, quantities, ambiguous = _quantity_evidence(
                by_scope.get(scope, ()), period
            )
        for claim in claims:
            start, end = project(
                part["start"] + claim.start(), part["start"] + claim.end()
            )
            row = {
                "claim": text[start:end],
                "start": start,
                "end": end,
                "evidence": evidence,
            }
            if len(quantities) == 1 and not ambiguous:
                grounded = next(iter(quantities))
                if grounded == quantity:
                    row.update(status="matched", code=None)
                else:
                    row.update(
                        status="mismatch", code="NUMERIC_MISMATCH", replacement=grounded
                    )
            else:
                code = (
                    "NUMERIC_SCOPE_AMBIGUOUS"
                    if has_quantities
                    or quantity is None
                    or scope is None
                    or period != ()
                    else "NUMERIC_EVIDENCE_REQUIRED"
                )
                row.update(status="review_required", code=code)
            checks.append(row)
    return checks


def _numeric_summary(checks):
    statuses = {check["status"] for check in checks}
    status = next(
        (
            value
            for value in ("mismatch", "review_required", "matched")
            if value in statuses
        ),
        "no_claims",
    )
    return {"status": status, "checks": checks}


def percentage_evidence(text, facts):
    verified = [fact for fact in facts if fact.get("verified") is True]
    return _numeric_summary(
        _numeric_checks(
            text,
            verified,
            _percentage_sentences,
            _percentage_scope,
            _percentage_quantity,
        )
    )


def count_evidence(text, facts):
    return _numeric_summary(
        _numeric_checks(text, facts, _count_sentences, _count_scope, _count_quantity)
    )


def unit_evidence(text, facts):
    return _numeric_summary(
        _numeric_checks(text, facts, _unit_sentences, _unit_scope, _unit_quantity)
    )


def numeric_evidence(text, facts, *, include_percentages=True):
    facts = [fact for fact in facts if fact.get("verified") is True]
    checks = count_evidence(text, facts)["checks"]
    checks.extend(unit_evidence(text, facts)["checks"])
    if include_percentages:
        checks.extend(percentage_evidence(text, facts)["checks"])
    checks.sort(key=lambda check: (check["start"], check["end"]))
    return _numeric_summary(checks)


def apply_source_to_checks(text, checks, items, facts):
    """Bind legacy numeric rows to the source assessment of this exact answer."""
    by_span = {
        (item["claimSpan"]["start"], item["claimSpan"]["end"]): item for item in items
    }
    verified = {fact["id"]: fact for fact in facts if fact.get("verified")}
    result = []
    for check in checks:
        start, end = check["start"], check["end"]
        item = by_span.get((start, end))
        row = {
            "start": start,
            "end": end,
            "claim": text[start:end],
            "status": "review_required",
            "code": "NUMERIC_SCOPE_AMBIGUOUS",
            "evidence": [],
        }
        result.append(row)
        if item is None or item["action"] == "confirm_source":
            continue
        supported = item["action"] == "keep" and item["status"] == "supported"
        proposed = (
            item["action"] == "propose_value" and item["status"] == "contradicted"
        )
        if not (supported or proposed):
            continue
        quantity = item["replacement"] if proposed else row["claim"]
        ids = sorted(
            {
                ref["factId"]
                for ref in item["refs"]
                if ref["role"] in ("claim", "measurement")
            }
        )
        if not ids or any(fid not in verified for fid in ids):
            continue
        for fid in ids:
            fact = verified[fid]
            evidence = {"factId": fid, "quote": fact["text"], "quantity": quantity}
            if fact.get("page") is not None:
                evidence["page"] = fact["page"]
            row["evidence"].append(evidence)
        if proposed:
            row.update(status="mismatch", code="NUMERIC_MISMATCH", replacement=quantity)
        else:
            row.update(status="matched", code=None)
    return result


def _draft_digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _revision_edits(revision, known_facts):
    base = revision["baseText"]
    if not base.strip():
        raise ToolFailure("INVALID_ARGUMENT", "arguments.revision.baseText")
    if not revision["answerId"].strip():
        raise ToolFailure("INVALID_ARGUMENT", "arguments.revision.answerId")

    requirement_ids = set()
    roles = set()
    for index, requirement in enumerate(revision["requirements"]):
        identity = requirement["id"]
        if not identity.strip() or identity in requirement_ids:
            raise ToolFailure(
                "INVALID_ARGUMENT", f"arguments.revision.requirements[{index}].id"
            )
        requirement_ids.add(identity)
        role = canonical(requirement["role"]).casefold()
        if role:
            roles.add(role)
    if len(roles) > 1:
        raise ToolFailure("INVALID_ARGUMENT", "arguments.revision.requirements")

    previous_start = previous_end = -1
    ordered = sorted(
        enumerate(revision["edits"]),
        key=lambda item: (item[1]["start"], item[1]["end"]),
    )
    for index, edit in ordered:
        field = f"arguments.revision.edits[{index}]"
        start, end = edit["start"], edit["end"]
        if (
            start == previous_start
            or start < previous_end
            or not 0 <= start <= end <= len(base)
            or (start == end and not edit["after"])
        ):
            raise ToolFailure("INVALID_ARGUMENT", field)
        for key, known in (
            ("factIds", known_facts),
            ("requirementIds", requirement_ids),
        ):
            ids = edit[key]
            if len(ids) != len(set(ids)) or any(
                identity not in known for identity in ids
            ):
                raise ToolFailure("INVALID_ARGUMENT", f"{field}.{key}")
        previous_start, previous_end = start, end
    return [edit for _, edit in ordered]


def _revision_alignment(text, revision, edits):
    """Project original edit positions into the candidate and detect stale inputs."""
    base = revision["baseText"]
    if _draft_digest(base) != revision["baseDigest"]:
        return "BASE_DIGEST_MISMATCH", []
    pieces = []
    spans = []
    cursor = shift = 0
    for edit in edits:
        start, end = edit["start"], edit["end"]
        if base[start:end] != edit["before"]:
            return "BEFORE_MISMATCH", []
        after = edit["after"]
        pieces.extend((base[cursor:start], after))
        spans.append((start + shift, start + shift + len(after)))
        shift += len(after) - (end - start)
        cursor = end
    pieces.append(base[cursor:])
    if "".join(pieces) != text:
        return "CANDIDATE_MISMATCH", []
    return None, spans


def _revision_edit_result(edit, status, code):
    return {
        "start": edit["start"],
        "end": edit["end"],
        "status": status,
        "code": code,
        "factIds": sorted(edit["factIds"]),
        "requirementIds": sorted(edit["requirementIds"]),
    }


def _numeric_revision_supported(edit, correction, candidate):
    if (
        not correction
        or correction.get("replacement") != edit["after"]
        or not candidate
        or candidate["status"] != "matched"
    ):
        return False
    before_facts = {entry["factId"] for entry in correction["evidence"]}
    after_facts = {entry["factId"] for entry in candidate["evidence"]}
    return set(edit["factIds"]) <= before_facts & after_facts


def _check_revision(
    text, revision, supplied_facts, verified, candidate_evidence, source_index=None
):
    facts = {fact["id"]: fact["text"] for fact in verified}
    edits = _revision_edits(revision, {fact["id"] for fact in supplied_facts})
    result = {"answerId": revision["answerId"], "status": "checked", "edits": []}
    stale_code, spans = _revision_alignment(text, revision, edits)
    if stale_code:
        result["status"] = "stale"
        result["edits"] = [
            _revision_edit_result(edit, "review_required", stale_code) for edit in edits
        ]
        return result, None
    for index, edit in enumerate(revision["edits"]):
        if edit["before"] == edit["after"]:
            raise ToolFailure(
                "INVALID_ARGUMENT", f"arguments.revision.edits[{index}].after"
            )

    base = revision["baseText"]
    prior = numeric_evidence(base, verified)["checks"]
    if source_index is not None:
        items = source_index.assess([{"id": revision["answerId"], "text": base}])
        prior = apply_source_to_checks(base, prior, items, verified)
    original_checks = {(entry["start"], entry["end"]): entry for entry in prior}
    candidate_checks = {
        (entry["start"], entry["end"]): entry for entry in candidate_evidence["checks"]
    }
    unresolved_counts = [
        span for span, check in candidate_checks.items() if check["status"] != "matched"
    ]
    candidate_sentences = {
        (part["start"], part["end"]) for part in split_sentences(text)
    }
    for edit, span in zip(edits, spans, strict=True):
        references = edit["factIds"]
        if not references or any(identity not in facts for identity in references):
            status, code = "review_required", "UNCONFIRMED_EVIDENCE"
        elif _numeric_revision_supported(
            edit,
            original_checks.get((edit["start"], edit["end"])),
            candidate_checks.get(span),
        ):
            status, code = "numeric_verified", None
        elif (
            span in candidate_sentences
            and all(facts[identity] == edit["after"] for identity in references)
            and not any(
                start < span[1] and span[0] < end for start, end in unresolved_counts
            )
        ):
            status, code = "source_quote", None
        else:
            status, code = "review_required", "CLAIM_REVIEW_REQUIRED"
        if status == "review_required":
            result["status"] = status
        result["edits"].append(_revision_edit_result(edit, status, code))
    return result, original_checks


_LENGTH_UNITS = (("chars", "maxChars"), ("bytes", "maxBytes"), ("lines", "maxLines"))
_RETENTION_LIMIT = 40
_COMPLETED_ACTION = re.compile(r"(?:했|하였|냈|맡았)(?:습니다|어요|다|음)[.!?。]?$")
_RETENTION_ACTIONS = (
    *SPECIFICITY[0][1],
    re.compile(r"검증|시험|검사|점검|테스트|운영|배포|구축|제작|검토|대응|수행"),
)
_TRIM_INTRO = "경험을 설명하기 전에 인사말만 하는 문장입니다."
_TRIM_PROMISE = "구체적 행동이나 결과가 없는 관용적 다짐입니다."
_TRIM_PHRASES = {
    "먼저 제 소개를 하겠습니다": _TRIM_INTRO,
    "제 경험을 소개하겠습니다": _TRIM_INTRO,
    "최선을 다하겠습니다": _TRIM_PROMISE,
    "끝까지 최선을 다하겠습니다": _TRIM_PROMISE,
    "귀사의 발전에 기여하겠습니다": _TRIM_PROMISE,
}
_TRIM_LINE_END = re.compile(r"[ \t]*(?:\n|$)")


def _revision_delta(previous, current, limits):
    primary = next(
        (unit for unit, field in _LENGTH_UNITS if limits.get(field) is not None),
        "chars",
    )
    changes = {
        unit: current[unit] - previous[unit]
        if previous is not None
        and previous[unit] is not None
        and current[unit] is not None
        else None
        for unit, _ in _LENGTH_UNITS
    }
    delta = changes[primary]
    status = (
        "unknown"
        if delta is None
        else "shorter"
        if delta < 0
        else "longer"
        if delta > 0
        else "unchanged"
    )
    return {"primaryUnit": primary, "status": status, **changes}


def _quantity_spans(text, checks, sentences, scope_of, quantity_of):
    for part, claims, project, period in sentences(text):
        sentence = part["text"]
        quantity = quantity_of(sentence, claims)
        if quantity is None:
            continue
        claim = claims[0]
        start, end = project(part["start"] + claim.start(), part["start"] + claim.end())
        check = checks[(start, end)]
        ids = (
            {item["factId"] for item in check["evidence"]}
            if check["status"] == "matched"
            else set()
        )
        yield (
            (start, end),
            scope_of(sentence, claims),
            period,
            quantity,
            ids,
            sentence,
        )


def _number_spans(text, checks):
    spans = list(
        _quantity_spans(text, checks, _count_sentences, _count_scope, _count_quantity)
    )
    spans.extend(
        _quantity_spans(
            text, checks, _percentage_sentences, _percentage_scope, _percentage_quantity
        )
    )
    spans.extend(
        _quantity_spans(text, checks, _unit_sentences, _unit_scope, _unit_quantity)
    )
    return sorted(spans, key=lambda item: item[0])


def _action_sentence(value):
    return canonical(value).rstrip(".!?。！？")


def _action_sources(facts):
    sources = {}
    for fact in facts:
        for part in split_sentences(fact["text"]):
            sentence = _action_sentence(part["text"])
            if (
                _COMPLETED_ACTION.search(sentence)
                and _actor_of(sentence) == "self"
                and any(cue.search(sentence) for cue in _RETENTION_ACTIONS)
            ):
                sources.setdefault(sentence, set()).add(fact["id"])
    return sources


def _evidence_topics(sentence):
    return {
        term
        for term in content_cues(sentence)
        if not SCOPE_STOP.fullmatch(term)
        and not COUNT_TOPIC.fullmatch(term)
        and not any(cue.fullmatch(term) for cue in _RETENTION_ACTIONS)
    }


def _retention_check(
    base, candidate, prior_checks, current_checks, facts, *, source_checked=False
):
    sources = _action_sources(facts)
    candidate_parts = split_sentences(candidate)
    candidate_sentences = {_action_sentence(part["text"]) for part in candidate_parts}
    candidate_topics = set().union(
        *(
            _evidence_topics(part["text"])
            for part in candidate_parts
            if _actor_of(part["text"]) == "self"
        )
    )
    confirmed_counts = {}
    ambiguous_counts = {}
    for _, scope, period, quantity, ids, sentence in _number_spans(
        candidate, current_checks
    ):
        if ids:
            confirmed_counts.setdefault((scope, period, quantity), set()).update(ids)
        else:
            ambiguous_counts.setdefault(quantity, []).append(
                (scope, period, _evidence_topics(sentence))
            )

    checks = {}
    # In source mode an unresolved numeric sentence cannot be repurposed as
    # an independently confirmed action simply by matching its literal text.
    numeric_starts = (
        sorted(start for start, _ in prior_checks) if source_checked else []
    )
    for span, scope, period, quantity, ids, sentence in _number_spans(
        base, prior_checks
    ):
        if not ids:
            continue
        if not source_checked:
            numeric_starts.append(span[0])
        claim = (scope, period, quantity)
        pending = [
            fact_id for fact_id in ids if ("numeric", fact_id, *claim) not in checks
        ]
        if not pending:
            continue
        confirmed = confirmed_counts.get(claim, ())
        topics = _evidence_topics(sentence)
        uncertain = any(
            (period == new_period or not period or not new_period)
            and (scope == new_scope or bool(topics & new_topics))
            for new_scope, new_period, new_topics in ambiguous_counts.get(quantity, ())
        )
        for fact_id in pending:
            checks[("numeric", fact_id, *claim)] = (
                span,
                fact_id in confirmed,
                uncertain,
            )

    for part in split_sentences(base):
        sentence = _action_sentence(part["text"])
        ids = sources.get(sentence, ())
        start, end = part["start"], part["end"]
        index = bisect_left(numeric_starts, start)
        if not ids or (index < len(numeric_starts) and numeric_starts[index] < end):
            continue
        retained = sentence in candidate_sentences
        uncertain = bool(_evidence_topics(sentence) & candidate_topics)
        for fact_id in ids:
            checks.setdefault(
                ("action", fact_id, sentence), ((start, end), retained, uncertain)
            )

    ordered = sorted(checks.items(), key=lambda item: (item[1][0], item[0][1]))
    pending_source = (
        sum(row["status"] == "review_required" for row in prior_checks.values())
        if source_checked
        else 0
    )
    truncated = len(ordered) + pending_source > _RETENTION_LIMIT
    evaluated = ordered[:_RETENTION_LIMIT]
    pending_source = min(pending_source, _RETENTION_LIMIT - len(evaluated))
    lost = []
    unresolved = pending_source
    for (kind, fact_id, *_), ((start, end), retained, uncertain) in evaluated:
        if retained:
            continue
        if uncertain:
            unresolved += 1
            continue
        lost.append(
            {
                "factId": fact_id,
                "kind": kind,
                "baseStart": start,
                "baseEnd": end,
                "code": f"{kind.upper()}_EVIDENCE_LOST",
                "quote": base[start:end],
            }
        )
    if lost:
        status = "lost"
    elif unresolved or truncated:
        status = "review_required"
    else:
        status = "retained" if evaluated else "not_evaluated"
    return {
        "status": status,
        "evaluatedCount": len(evaluated) + pending_source,
        "unresolvedCount": unresolved,
        "truncated": truncated,
    }, lost


def _trim_span(text, start, end):
    line_start = text.rfind("\n", 0, start) + 1
    line_end = _TRIM_LINE_END.match(text, end)
    if line_end is None or text[line_start:start].strip():
        return start, end
    if line_end.group().endswith("\n"):
        return line_start, line_end.end()
    return max(line_start - 1, 0), line_end.end()


def _trim_candidates(text, limits, counts, facts):
    normalized, original_span = normalized_spans(text)
    quotes = tuple(
        sorted({normalize_text(fact["text"]).strip() for fact in facts} - {""})
    )
    candidates = []
    for part in split_sentences(normalized):
        phrase = canonical(part["text"]).rstrip(".!?。！？…")
        reason = _TRIM_PHRASES.get(phrase) if part["prose"] else None
        if reason is None:
            continue
        start, end = _trim_span(normalized, part["start"], part["end"])
        if any(
            normalized.find(quote, max(0, start - len(quote) + 1), end + len(quote) - 1)
            >= 0
            for quote in quotes
        ):
            continue
        start, end = original_span(start, end)
        if candidates:
            start = max(start, candidates[-1]["end"])
        if end - start > 240:
            continue
        shortened = text[:start] + text[end:]
        if not shortened.strip():
            continue
        remaining = count_text(shortened, limits)
        candidates.append(
            {
                "start": start,
                "end": end,
                "quote": text[start:end],
                "reason": reason,
                "saved": {
                    unit: (
                        counts[unit] - remaining[unit]
                        if counts[unit] is not None and remaining[unit] is not None
                        else None
                    )
                    for unit, _ in _LENGTH_UNITS
                },
            }
        )
        if len(candidates) == 3:
            break
    return candidates


def _length_plan(text, limits, counts, facts):
    measures = []
    for unit, field in _LENGTH_UNITS:
        value, limit = counts[unit], limits.get(field)
        available = None if value is None or limit is None else limit - value
        measures.append(
            {
                "unit": unit,
                "value": value,
                "limit": limit,
                "remaining": None if available is None else max(available, 0),
                "overBy": None if available is None else max(-available, 0),
            }
        )
    status = counts["status"]
    if status == "ok" and not any(row["limit"] is not None for row in measures):
        status = "unknown"
    return {
        "status": status,
        "includeSpaces": limits.get("includeSpaces", True),
        "byteEncoding": limits.get("byteEncoding", "utf8"),
        "measures": measures,
        "trimCandidates": _trim_candidates(text, limits, counts, facts),
    }


def style_check(arguments):
    text = arguments["text"]
    facts = [fact for fact in arguments.get("facts", []) if fact["verified"]]
    result = score_text(text, arguments.get("kind", "self_intro"), facts)
    limits = arguments.get("limits") or {}
    counts = count_text(text, limits)
    warnings = list(LIMITS)
    if not facts:
        warnings.append("확인된 사실이 없어 답변의 구체성을 대조하지 못했습니다.")
    if counts["status"] == "unencodable":
        warnings.append("CP949로 표현할 수 없는 문자가 있습니다.")
    highlights = result["highlights"]
    highlights.sort(key=lambda item: (item["start"], item["end"], item["rule"]))
    abstain = result["abstain"]
    source_index = None
    if "sourceCheck" in arguments:
        from .mcp_source_assessment import SourceIndex, public_assessment

        source_index = SourceIndex(
            arguments.get("facts", []), arguments["sourceCheck"]["resumeText"]
        )
        facts = [fact for fact in facts if fact["id"] in source_index.bound_ids]
        aid = arguments.get("revision", {}).get("answerId", "draft")
        source_items = source_index.assess([{"id": aid, "text": text}])
    numeric = numeric_evidence(text, facts)
    if source_index is not None:
        numeric = _numeric_summary(
            apply_source_to_checks(text, numeric["checks"], source_items, facts)
        )
    output = {
        "version": VERSION,
        "abstain": abstain,
        "total": None if abstain else result["total"],
        "axes": None if abstain else result["axes"],
        "highlights": [] if abstain else highlights[:1024],
        "questions": result["questions"],
        "counts": {key: counts[key] for key in ("chars", "bytes", "lines", "status")},
        "lengthPlan": _length_plan(text, limits, counts, facts),
        "numericEvidence": numeric,
        "draftDigest": _draft_digest(text),
        "warnings": warnings,
    }
    if source_index is not None:
        output["sourceAssessment"] = public_assessment(source_items)
        if arguments.get("attributionCheck"):
            from .mcp_attribution import AttributionIndex, public_attribution

            attribution = AttributionIndex(
                facts, arguments["sourceCheck"]["resumeText"], source_index
            )
            aid = arguments.get("revision", {}).get("answerId") or arguments.get(
                "reviewOptions", {}
            ).get("answerId", "draft")
            output["attributionAssessment"] = public_attribution(
                attribution.assess([{"id": aid, "text": text}])
            )
    if "reviewOptions" in arguments:
        from .mcp_question_coverage import focused_coverage

        output["questionCoverage"] = focused_coverage(text, arguments["reviewOptions"])
    if "revision" in arguments:
        revision = arguments["revision"]
        check, prior_checks = _check_revision(
            text, revision, arguments.get("facts", []), facts, numeric, source_index
        )
        base = revision["baseText"]
        previous = count_text(base, limits) if prior_checks is not None else None
        delta = _revision_delta(previous, counts, limits)
        retention = {
            "status": "not_evaluated",
            "evaluatedCount": 0,
            "unresolvedCount": 0,
            "truncated": False,
        }
        lost = []
        if delta["status"] == "shorter" and facts:
            current_checks = {
                (entry["start"], entry["end"]): entry for entry in numeric["checks"]
            }
            retention, lost = _retention_check(
                base,
                text,
                prior_checks,
                current_checks,
                facts,
                source_checked=source_index is not None,
            )
        check.update(evidenceRetention=retention, lostEvidence=lost)
        output["revisionCheck"] = check
        output["lengthPlan"]["revisionDelta"] = delta
    return output
