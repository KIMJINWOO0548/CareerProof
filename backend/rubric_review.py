"""Deterministic five-persona rubric pre-check for the MCP server.

The desktop workbench sends drafts to an LLM committee (``backend/committee.py``)
with a BYOK key. The contest agent has no key of its own, so this module keeps the
same 5-role / 15-criterion / 100-point rubric and scores each criterion from
observable text signals only: role markers, measurements, constraints, verification
words, collaboration and growth language. The same answer text always produces the
same table.

It is not described as an LLM review, and it never estimates a hiring probability.
Every non-L4 deduction carries a real quote from the answer so the applicant can
see which sentence produced it.
"""

import json
import re
from decimal import Decimal
from pathlib import Path

from .mcp_contract import normalize_text
from .mcp_privacy import mask_identifiers
from .requirement_match import words
from .style_rules import (
    FALLING_RESULT,
    MEASUREMENT,
    RISING_RESULT,
    count_text,
    normalized_spans,
    split_sentences,
)
from .submission_audit import audit_submission

ENGINE = "deterministic-rubric-1"
RUBRIC = json.loads(
    (Path(__file__).resolve().parent.parent / "frontend" / "rubric.json").read_text(
        encoding="utf-8"
    ),
    parse_float=Decimal,
)
LEVELS = RUBRIC["levels"]
ROLES = RUBRIC["roles"]
ROLE_WEIGHTS = (("tech", 20), ("peer", 20), ("hr", 18), ("editor", 17), ("exec", 25))


def validate_rubric():
    if LEVELS != {"L1": 0, "L2": Decimal("0.4"), "L3": Decimal("0.7"), "L4": 1}:
        raise ValueError("Invalid rubric level multipliers")
    if len(ROLES) != len(ROLE_WEIGHTS):
        raise ValueError("Invalid rubric role count")
    for role, (role_id, weight) in zip(ROLES, ROLE_WEIGHTS, strict=True):
        criteria = role["criteria"]
        if (
            role["id"] != role_id
            or [item["id"] for item in criteria]
            != [f"{role_id}_{i}" for i in range(1, 4)]
            or any(
                type(item["weight"]) is not int or item["weight"] <= 0
                for item in criteria
            )
            or sum(item["weight"] for item in criteria) != weight
        ):
            raise ValueError("Invalid rubric criteria")


ACTION = re.compile(
    r"구현|개발|설계|분석|연동|수정|개선|재현|측정|정리|작성|자동화|최적화|리팩터링|구축|도입"
)
ROLE_MARK = re.compile(r"제가|저는|본인이|담당|맡[아았은]|역할|기여|주도|직접")
CONSTRAINT = re.compile(
    r"제약|한계|오류|결함|에러|버그|실패|충돌|타임아웃|시간 초과|병목|문제|원인|이슈"
)
CHOICE = re.compile(r"대안|비교|선택|이유|트레이드오프|대신|검토했|고려")
VERIFY = re.compile(r"검증|테스트|통과|측정|확인|점검|모니터링|로그|재현|리뷰")
COLLAB = re.compile(
    r"협업|리뷰|회의|공유|멘토|페어|온보딩|문서화|팀과|동료와|기획자|디자이너"
)
GROWTH = re.compile(r"학습|배움|배웠|피드백|회고|교육|스터디|새로 익|익혔|공부")
TRIAL = re.compile(r"시행착오|실패|오류|버그|디버깅|문제|막혔|어려움")
APPLIED = re.compile(r"적용|다음|이후|재사용|전환|다시|후속|그 뒤")
PLAN = re.compile(
    r"입사\s*후|1년|기여하|계획|도입하겠|제안|해보고 싶|만들고 싶|개선하겠|맡고 싶"
)
VALUE = re.compile(r"도전|협업|고객|품질|안전|혁신|신뢰|성장|책임|정직|투명")
MOTIVE = re.compile(r"지원|관심|동기|싶|기여하고|배우고")
IMPACT = re.compile(r"사용자|고객|운영|비용|매출|시간|이탈|만족|전환|오류율|장애")
BOUNDARY = re.compile(
    r"경계|예외|실패 조건|타임아웃|재현|일관|모순|edge case", re.IGNORECASE
)
# Question words mapped to the cues that show the answer actually addressed them.
TITLE_CUES = {
    "문제": r"문제|오류|장애|실패|이슈|버그|위험",
    "해결": r"해결|개선|수정|조치|도입|바꾸|고쳤|줄였|단축|낮췄|늘렸|구현",
    "과정": r"먼저|이후|그다음|단계|과정|순서|비교|선택|확인했",
    "이유": r"이유|때문|위해|선택|판단",
    "성과": r"수치|%|건|명|단축|감소|증가|달성|절감",
    "협업": r"협업|동료|리뷰|회의|함께|공유",
    "성장": r"배웠|학습|피드백|회고|익혔|적용",
    "지원": r"지원|관심|싶|기여",
    "동기": r"지원|관심|싶|기여|동기",
    "경험": r"경험|했|해봤|수행",
    "어려움": r"어려|힘들|막혔|문제|실패",
}
TITLE_NOISE = re.compile(r"(던|었|았|한|는|은|기|게|들|및|가|의)$")
TECH = re.compile(
    r"c\+\+|c#|python|java|javascript|typescript|react|spring|django|fastapi|sql|postgres|mysql|"
    r"redis|docker|kubernetes|linux|git|aws|api|rest|grpc|mcp|pytest|junit|qt|mfc|wpf|\.net|"
    r"파이썬|자바|리액트|스프링|도커|쿠버네티스|리눅스|깃|데이터베이스|서버|클라우드|임베디드",
    re.IGNORECASE,
)


class Answer:
    def __init__(self, answer_id, title, text):
        self.id = answer_id
        self.title = normalize_text(title)
        self.text, original_span = normalized_spans(text)
        self.quotes = {}
        parts = split_sentences(self.text)
        for part in parts:
            start, end = original_span(part["start"], part["end"])
            self.quotes.setdefault(part["text"], text[start:end])
        self.first_quote = next(iter(self.quotes.values()), text.strip())
        self.sentences = [part["text"] for part in parts]
        self.chars = count_text(self.text)["chars"]
        self.amounts = MEASUREMENT.findall(self.text)
        self.quantified = [
            value for value in self.amounts if re.search(r"[a-zA-Z가-힣%]", value)
        ]


def _union_pattern(*patterns):
    return re.compile(
        "|".join(f"(?:{pattern.pattern})" for pattern in patterns), re.IGNORECASE
    )


class Signals:
    """Text signals shared by every criterion, computed once."""

    def __init__(self, answers, requirements, organization):
        self.answers = answers
        self.text = "\n".join(answer.text for answer in answers)
        self.sentences = [
            sentence for answer in answers for sentence in answer.sentences
        ]
        self.chars = sum(answer.chars for answer in answers)
        self.quantified = [value for answer in answers for value in answer.quantified]
        self.amounts = [value for answer in answers for value in answer.amounts]
        self.action = bool(ACTION.search(self.text))
        self.role = bool(ROLE_MARK.search(self.text))
        self.constraint = bool(CONSTRAINT.search(self.text))
        self.choice = bool(CHOICE.search(self.text))
        self.verify = bool(VERIFY.search(self.text))
        self.collab = bool(COLLAB.search(self.text))
        self.growth = bool(GROWTH.search(self.text))
        self.trial = bool(TRIAL.search(self.text))
        self.applied = bool(APPLIED.search(self.text))
        self.plan = bool(PLAN.search(self.text))
        self.value = bool(VALUE.search(self.text))
        self.motive = bool(MOTIVE.search(self.text))
        self.impact = bool(IMPACT.search(self.text))
        self.boundary = bool(BOUNDARY.search(self.text))
        self.result = bool(
            FALLING_RESULT.search(self.text)
            or RISING_RESULT.search(self.text)
            or re.search(r"통과|해결|개선|절감|향상|달성|줄었|줄였", self.text)
        )
        self.tech_terms = sorted(
            {match.group(0).lower() for match in TECH.finditer(self.text)}
        )
        self.requirement_terms = []
        self.requirement_coverage = None
        if requirements:
            required = []
            for requirement in requirements:
                required.extend(words(requirement))
            required = sorted(set(required))
            if required:
                present = set(words(self.text)) | {
                    term.lower() for term in self.tech_terms
                }
                matched = [term for term in required if term in present]
                self.requirement_terms = required
                self.requirement_coverage = len(matched) / len(required)
        self.company_terms = []
        if organization:
            self.company_terms = [
                term for term in words(organization) if term in set(words(self.text))
            ]
        self.format_results = []
        self.bullets = bool(
            re.search(r"^\s*(?:[-*•·]|\d+[.)])\s", self.text, re.MULTILINE)
        )
        self.paragraphs = len(
            [block for block in re.split(r"\n\s*\n", self.text) if block.strip()]
        )
        lengths = [len(sentence) for sentence in self.sentences] or [0]
        self.average_sentence = sum(lengths) / len(lengths)
        titles = [
            word
            for answer in answers
            for word in words(answer.title)
            if word not in TITLE_CUES or len(word) > 1
        ]
        titles = [
            term
            for term in titles
            if not TITLE_NOISE.search(term) or term in TITLE_CUES
        ]
        self.title_coverage = None
        if titles:
            present = set(words(self.text))
            hits = 0
            for term in titles:
                cue = TITLE_CUES.get(term)
                if (cue and re.search(cue, self.text)) or (not cue and term in present):
                    hits += 1
            self.title_coverage = hits / len(titles)

    def sentence_with(self, pattern):
        for sentence in self.sentences:
            if pattern.search(sentence):
                return sentence
        return ""


def _rules(signals):
    """One deterministic decision per criterion id; order is the rubric's."""
    s = signals
    first = s.sentences[0] if s.sentences else ""
    measured = bool(s.quantified)
    cov = s.requirement_coverage
    rules = {}

    level = "L1"
    signals_used = []
    if cov is not None and cov >= 0.6 and s.role and s.verify:
        level, signals_used = "L4", ["요건 키워드 60% 이상", "본인 역할", "검증 표현"]
    elif cov is not None and cov >= 0.35 and (s.role or s.action):
        level, signals_used = (
            "L3",
            [f"요건 키워드 {round(cov * 100)}%", "본인 역할·행동"],
        )
    elif cov is None and s.tech_terms and len(s.tech_terms) >= 4 and s.action:
        level, signals_used = "L3", ["기술 용어 4개 이상", "행동 동사"]
    elif (cov is not None and cov > 0) or s.tech_terms:
        level, signals_used = "L2", ["직무 용어 언급"]
    rules["tech_1"] = (
        level,
        signals_used,
        (s.sentence_with(TECH) or first),
        "공고의 핵심 요건에 대응하는 본인 업무와 검증 결과가 연결되어 있지 않습니다.",
        "개선 방향은 핵심 요건 하나에 본인 역할과 확인된 결과를 한 문장으로 연결하는 것입니다.",
    )

    if s.constraint and s.choice and s.verify:
        rules["tech_2"] = ("L4", ["제약", "선택 근거", "검증"], "", "", "")
    elif s.constraint and (s.choice or s.action):
        rules["tech_2"] = (
            "L3",
            ["제약", "선택 근거" if s.choice else "행동"],
            s.sentence_with(CONSTRAINT),
            "제약과 선택은 있으나 검증 결과까지 이어지지 않습니다.",
            "선택한 대안의 확인 방법(테스트, 지표, 로그)을 밝히는 한 문장이 필요합니다.",
        )
    elif s.action or s.constraint:
        rules["tech_2"] = (
            "L2",
            ["행동 또는 문제 설명"],
            s.sentence_with(_union_pattern(ACTION, CONSTRAINT)),
            "문제나 행동만 있고 제약과 선택 이유가 없습니다.",
            "당시의 제약(시간·환경·요구사항)과 다른 대안 대신 그 방법을 고른 이유가 함께 드러나야 합니다.",
        )
    else:
        rules["tech_2"] = (
            "L1",
            [],
            first,
            "설계나 해결 과정을 확인할 수 없습니다.",
            "맡은 문제, 제약, 선택한 방법, 확인한 결과의 순서가 한 문장 안에 이어져야 합니다.",
        )

    if s.boundary and len(s.tech_terms) >= 2:
        rules["tech_3"] = ("L4", ["경계·실패 조건", "기술 용어"], "", "", "")
    elif len(s.tech_terms) >= 2 and (s.action or s.constraint):
        rules["tech_3"] = (
            "L3",
            ["기술 용어 2개 이상", "행동 또는 제약"],
            (s.sentence_with(TECH) or first),
            "기술 간 관계는 보이지만 경계 조건이나 실패 조건은 드러나지 않습니다.",
            "정상 동작에 더해 실패·예외 조건의 동작을 밝히는 한 문장이 필요합니다.",
        )
    elif s.tech_terms:
        rules["tech_3"] = (
            "L2",
            ["기술 용어 언급"],
            (s.sentence_with(TECH) or first),
            "기술 용어만 나열되어 실제 관계를 확인할 수 없습니다.",
            "용어의 나열이 아니라 그 기술이 이 문제에서 한 역할이 드러나야 합니다.",
        )
    else:
        rules["tech_3"] = (
            "L1",
            [],
            first,
            "확인할 수 있는 기술 설명이 없습니다.",
            "사용한 기술과 그 기술이 맡은 역할이 한 문장에 함께 있어야 합니다.",
        )

    if s.role and s.action and (measured or s.verify):
        rules["peer_1"] = ("L4", ["본인 역할", "행동", "결과 또는 검증"], "", "", "")
    elif s.action and (s.role or measured or s.verify):
        rules["peer_1"] = (
            "L3",
            ["행동", "역할·결과 중 하나"],
            s.sentence_with(ACTION),
            "행동은 보이지만 본인 역할 범위와 실제 결과가 함께 확인되지 않습니다.",
            "내가 맡은 부분과 팀이 맡은 부분의 구분, 그리고 그 결과가 함께 필요합니다.",
        )
    elif s.action or s.role:
        rules["peer_1"] = (
            "L2",
            ["행동 또는 역할"],
            s.sentence_with(_union_pattern(ACTION, ROLE_MARK)),
            "행동 주체나 결과 중 하나만 확인됩니다.",
            "누가 무엇을 했고 무엇이 달라졌는지가 같은 문장에 있어야 합니다.",
        )
    else:
        rules["peer_1"] = (
            "L1",
            [],
            first,
            "구현 행동을 식별할 수 없습니다.",
            "도구·기술 이름이 아니라 내가 실제로 한 작업이 동사로 드러나야 합니다.",
        )

    if s.collab and s.verify and s.applied:
        rules["peer_2"] = ("L4", ["협업", "검증", "반영"], "", "", "")
    elif s.collab and s.verify:
        rules["peer_2"] = (
            "L3",
            ["협업", "검증"],
            s.sentence_with(COLLAB),
            "협업과 검증은 있으나 피드백이 결과에 반영된 근거가 없습니다.",
            "리뷰나 테스트에서 나온 지적의 반영 내용을 밝히는 한 문장이 필요합니다.",
        )
    elif s.collab:
        rules["peer_2"] = (
            "L2",
            ["협업 언급"],
            s.sentence_with(COLLAB),
            "협업 활동 이름만 있고 검증이나 변경점이 없습니다.",
            "함께 확인한 방법(리뷰, 테스트, 회의)과 그로 인해 바뀐 점이 드러나야 합니다.",
        )
    else:
        rules["peer_2"] = (
            "L1",
            [],
            first,
            "협업이나 검증 근거가 없습니다.",
            "동료·리뷰어와 주고받은 확인 과정을 담은 한 문장이 필요합니다.",
        )

    if measured and s.verify and s.role:
        rules["peer_3"] = ("L4", ["수치", "검증", "본인 역할"], "", "", "")
    elif measured and (s.role or s.verify):
        rules["peer_3"] = (
            "L3",
            ["수치", "역할 또는 검증"],
            s.sentence_with(MEASUREMENT),
            "수치는 있으나 측정 주체나 범위가 함께 확인되지 않습니다.",
            "그 수치를 누가 어떤 조건에서 측정했는지가 드러나야 합니다.",
        )
    elif measured or s.verify:
        rules["peer_3"] = (
            "L2",
            ["수치 또는 검증 표현"],
            s.sentence_with(_union_pattern(MEASUREMENT, VERIFY)),
            "주장의 주체나 조건이 불명확합니다.",
            "확인 기준(대상, 기간, 방법)이 함께 제시되어야 합니다.",
        )
    else:
        rules["peer_3"] = (
            "L1",
            [],
            first,
            "핵심 주장을 뒷받침하는 근거가 없습니다.",
            "확인된 수치나 검증 방법이 최소 하나 필요합니다.",
        )

    if s.value and s.action and s.result:
        rules["hr_1"] = ("L4", ["가치 표현", "행동", "결과"], "", "", "")
    elif s.value and (s.action or s.result):
        rules["hr_1"] = (
            "L3",
            ["가치 표현", "행동 또는 결과"],
            s.sentence_with(VALUE),
            "가치 이름과 행동이 연결되었지만 결과까지 이어지지 않습니다.",
            "그 가치가 결과로 어떻게 나타났는지가 확인된 사실로 뒷받침되어야 합니다.",
        )
    elif s.value:
        rules["hr_1"] = (
            "L2",
            ["가치 이름"],
            s.sentence_with(VALUE),
            "가치 이름만 반복되고 행동 근거가 없습니다.",
            "가치를 주장하는 문장에는 실제 행동 사례가 필요합니다.",
        )
    else:
        rules["hr_1"] = (
            "L1",
            [],
            first,
            "회사가 요구하는 가치와 연결된 행동이 없습니다.",
            "개선 방향은 공고나 회사가 강조하는 가치와 확인된 행동을 연결하는 것입니다.",
        )

    company_hits = len(s.company_terms)
    if (company_hits >= 1 or (cov or 0) >= 0.4) and s.motive and (s.role or s.plan):
        rules["hr_2"] = ("L4", ["회사·직무 근거", "지원 동기", "본인 행동"], "", "", "")
    elif (company_hits >= 1 or (cov or 0) >= 0.2) and s.motive:
        rules["hr_2"] = (
            "L3",
            ["회사·직무 근거", "지원 동기"],
            s.sentence_with(MOTIVE),
            "동기는 있으나 회사 고유의 근거나 본인 선택 이유가 약합니다.",
            "이 회사·직무에 지원한 이유와 공고의 구체 업무, 본인 경험 사이의 연결이 필요합니다.",
        )
    elif company_hits or (cov or 0) > 0 or s.motive:
        rules["hr_2"] = (
            "L2",
            ["일반적 동기 또는 직무 언급"],
            s.sentence_with(MOTIVE) or first,
            "일반적인 지원 동기에 머뭅니다.",
            "회사나 직무를 특정해 왜 여기여야 하는지 밝히는 한 문장이 필요합니다.",
        )
    else:
        rules["hr_2"] = (
            "L1",
            [],
            first,
            "회사·직무와 연결된 동기가 없습니다.",
            "공고의 업무 한 가지와 내 경험이 연결된 지원 이유가 드러나야 합니다.",
        )

    learning = s.growth or s.applied
    if learning and s.trial and s.applied:
        rules["hr_3"] = ("L4", ["학습", "시행착오", "적용"], "", "", "")
    elif learning and (s.trial or s.applied):
        rules["hr_3"] = (
            "L3",
            ["학습·적용", "시행착오 또는 반영"],
            s.sentence_with(GROWTH) or s.sentence_with(APPLIED),
            "배움은 있으나 변화가 다음 과업에 적용된 근거가 이어지지 않습니다.",
            "그때 배운 것을 다음 작업에 어떻게 썼는지 밝히는 한 문장이 필요합니다.",
        )
    elif learning:
        rules["hr_3"] = (
            "L2",
            ["학습 의지"],
            s.sentence_with(GROWTH),
            "학습 의지만 있고 관찰 가능한 사례가 없습니다.",
            "무엇을 어떻게 배워 어떤 행동이 달라졌는지의 사례가 필요합니다.",
        )
    else:
        rules["hr_3"] = (
            "L1",
            [],
            first,
            "성장을 보여 주는 관찰 가능한 예가 없습니다.",
            "피드백을 받고 행동을 바꾼 사례가 하나 필요합니다.",
        )

    if (
        s.title_coverage is not None
        and s.title_coverage >= 0.6
        and (s.paragraphs >= 2 or s.bullets)
    ):
        rules["editor_1"] = ("L4", ["문항 키워드 60% 이상", "구조"], "", "", "")
    elif s.title_coverage is not None and s.title_coverage >= 0.3:
        rules["editor_1"] = (
            "L3",
            [f"문항 키워드 {round(s.title_coverage * 100)}%"],
            first,
            "문항의 핵심 질문 일부에만 답했습니다.",
            "문항이 요구한 나머지 요소(대상, 기간, 결과 등)의 보완이 필요합니다.",
        )
    elif s.title_coverage is not None and s.title_coverage > 0:
        rules["editor_1"] = (
            "L2",
            ["문항 키워드 일부"],
            first,
            "질문의 일부만 답하고 있습니다.",
            "문항에서 요구한 항목별 답변이 필요합니다.",
        )
    elif s.title_coverage is None:
        level = "L3" if s.chars >= 500 else "L2"
        rules["editor_1"] = (
            level,
            ["문항 미제공"],
            first,
            "문항을 함께 주지 않아 의도 일치를 계산하지 못했습니다.",
            "문항 원문(title)을 함께 전달하면 이 기준을 계산할 수 있습니다.",
        )
    else:
        rules["editor_1"] = (
            "L1",
            [],
            first,
            "질문과 무관한 내용으로 보입니다.",
            "문항이 묻는 대상에 초점을 맞춘 답변이 필요합니다.",
        )

    if (
        (s.bullets or s.paragraphs >= 2)
        and 20 <= s.average_sentence <= 120
        and s.chars >= 300
    ):
        rules["editor_2"] = ("L4", ["문단·목록", "문장 길이"], "", "", "")
    elif s.paragraphs >= 2 or s.bullets:
        rules["editor_2"] = (
            "L3",
            ["문단 또는 목록"],
            first,
            "구조는 있으나 문장 길이나 분량이 읽기 어려운 구간이 있습니다.",
            "한 문장에는 한 가지 주장만 남기고 긴 문장은 나뉘어야 합니다.",
        )
    elif s.chars >= 300:
        rules["editor_2"] = (
            "L2",
            ["단일 문단"],
            first,
            "한 덩어리로 이어져 핵심 주장을 찾기 어렵습니다.",
            "결론 문장이 앞에 오고 근거가 문단으로 나뉘어야 합니다.",
        )
    else:
        rules["editor_2"] = (
            "L1",
            [],
            first,
            "분량이 짧아 구조를 판단할 수 없습니다.",
            "핵심 주장과 근거가 각각의 문단으로 나뉘어야 합니다.",
        )

    if s.format_results:
        format_answer, measured_text = max(
            s.format_results,
            key=lambda item: ("ok", "near", "full", "over", "unencodable").index(
                item[1]["status"]
            ),
        )
        format_quote = format_answer.sentences[0]
        if measured_text["status"] in ("over", "unencodable"):
            rules["editor_3"] = (
                "L1",
                ["분량 초과"],
                format_quote,
                ", ".join(measured_text["violations"]),
                "제한에 맞게 줄이되 확인된 수치와 결과는 남아야 합니다.",
            )
        elif measured_text["status"] in ("near", "full"):
            rules["editor_3"] = (
                "L2",
                ["분량 한도 근접"],
                format_quote,
                "분량 한도에 근접해 일부 형식 제약을 어길 수 있습니다.",
                "한도까지 여유를 두는 축소가 필요합니다.",
            )
        else:
            rules["editor_3"] = (
                "L3",
                ["분량 제한 충족"],
                format_quote,
                "전달한 분량 제한은 충족했지만 제출 규칙의 필수 항목은 확인하지 못했습니다.",
                "제출 사이트의 필수 항목(글자·바이트·금지 문자·첨부) 최종 확인이 필요합니다.",
            )
    elif 300 <= s.chars <= 1500:
        rules["editor_3"] = (
            "L3",
            ["일반 분량"],
            first,
            "분량 제한을 전달받지 않아 일반 범위로만 확인했습니다.",
            "문항의 글자·바이트 제한(formatRules)이 함께 전달되어야 합니다.",
        )
    elif s.chars:
        rules["editor_3"] = (
            "L2",
            ["분량 확인 필요"],
            first,
            "문항의 지정 분량을 확인하지 못했습니다.",
            "문항의 글자·바이트 제한을 함께 주면 형식 기준을 계산합니다.",
        )
    else:
        rules["editor_3"] = (
            "L1",
            [],
            "",
            "답변이 비어 있습니다.",
            "문항에 대한 답변이 필요합니다.",
        )

    if s.quantified and s.result and s.role and s.impact:
        rules["exec_1"] = ("L4", ["수치", "결과", "본인 역할", "영향 대상"], "", "", "")
    elif s.quantified and s.result:
        rules["exec_1"] = (
            "L3",
            ["수치", "결과"],
            s.sentence_with(MEASUREMENT),
            "결과 수치는 있으나 기여 범위와 영향 조건이 확인되지 않습니다.",
            "그 수치가 누구에게 어떤 조건에서 의미 있었는지 밝히는 한 문장이 필요합니다.",
        )
    elif s.result or s.impact:
        rules["exec_1"] = (
            "L2",
            ["개선 방향"],
            s.sentence_with(_union_pattern(FALLING_RESULT, IMPACT)),
            "개선 방향만 있고 측정된 결과가 없습니다.",
            "결과에 대한 확인된 수치나 지표가 필요합니다.",
        )
    else:
        rules["exec_1"] = (
            "L1",
            [],
            first,
            "결과 근거가 없습니다.",
            "무엇이 어떻게 달라졌는지가 확인된 수치로 드러나야 합니다.",
        )

    if s.plan and (company_hits or (cov or 0) >= 0.3) and (s.collab or s.verify):
        rules["exec_2"] = ("L4", ["기여 계획", "직무 근거", "협업·검증"], "", "", "")
    elif s.plan and (company_hits or (cov or 0) >= 0.2):
        rules["exec_2"] = (
            "L3",
            ["기여 계획", "직무 근거"],
            s.sentence_with(PLAN),
            "계획은 있으나 시작 조건과 검증 기준이 없습니다.",
            "입사 후 무엇부터 시작해 무엇으로 확인할지 밝히는 한 문장이 필요합니다.",
        )
    elif s.plan:
        rules["exec_2"] = (
            "L2",
            ["일반 포부"],
            s.sentence_with(PLAN),
            "일반적인 포부에 머뭅니다.",
            "이 직무에서 1년 안에 할 구체적인 일이 드러나야 합니다.",
        )
    else:
        rules["exec_2"] = (
            "L1",
            [],
            first,
            "입사 후 기여 시나리오가 없습니다.",
            "1년 후 이 직무에서 맡고 싶은 일이 구체적으로 드러나야 합니다.",
        )

    if learning and s.trial and s.applied:
        rules["exec_3"] = ("L4", ["학습", "시행착오", "적용"], "", "", "")
    elif learning and (s.trial or s.applied):
        rules["exec_3"] = (
            "L3",
            ["학습·적용", "시행착오 또는 반영"],
            s.sentence_with(GROWTH) or s.sentence_with(APPLIED),
            "학습 과정은 확인되지만 이후 재사용 근거가 없습니다.",
            "배운 것을 다음 작업에 다시 쓴 사례가 필요합니다.",
        )
    elif learning:
        rules["exec_3"] = (
            "L2",
            ["학습 주제"],
            s.sentence_with(GROWTH) or s.sentence_with(APPLIED),
            "배운 주제만 있고 적용 과정이 없습니다.",
            "학습 전후 무엇이 달라졌는지가 드러나야 합니다.",
        )
    else:
        rules["exec_3"] = (
            "L1",
            [],
            first,
            "학습 속도를 보여 주는 근거가 없습니다.",
            "새로 익힌 것을 실제로 적용한 사례가 하나 필요합니다.",
        )
    return rules


def _quote_source(quote, answers):
    if quote:
        for answer in answers:
            if quote in answer.quotes:
                return answer.id, answer.quotes[quote][:500]
    return answers[0].id, answers[0].first_quote[:500]


DEFENSE_TEMPLATES = {
    "tech_1": (TECH, "이 기술을 사용할 때 맡은 업무와 검증 결과를 설명해 주시겠어요?"),
    "tech_2": (
        _union_pattern(ACTION, CONSTRAINT),
        "당시 다른 대안은 무엇이었고 그 방법을 선택한 이유는 무엇인가요?",
    ),
    "tech_3": (TECH, "이 기술의 역할과 실패할 수 있는 조건을 설명해 주시겠어요?"),
    "peer_1": (
        _union_pattern(ACTION, ROLE_MARK),
        "이 작업에서 본인이 직접 맡은 부분은 어디까지였나요?",
    ),
    "peer_2": (
        COLLAB,
        "동료와 어떤 기준으로 결과를 확인했고 그 과정에서 무엇이 바뀌었나요?",
    ),
    "peer_3": (
        _union_pattern(MEASUREMENT, VERIFY),
        "측정 대상, 기간, 방법과 본인의 역할을 설명해 주시겠어요?",
    ),
    "hr_1": (
        VALUE,
        "이 가치를 보여 주는 본인의 행동과 결과를 한 가지 설명해 주시겠어요?",
    ),
    "hr_2": (MOTIVE, "이 지원 동기를 뒷받침하는 회사나 직무 고유의 근거는 무엇인가요?"),
    "exec_2": (
        PLAN,
        "이 계획을 실행한다면 1년 안에 어떤 결과를 어떤 기준으로 확인하겠어요?",
    ),
    "exec_3": (
        _union_pattern(GROWTH, APPLIED),
        "배운 내용을 다음 작업에 어떻게 적용했나요?",
    ),
}


def _defense_questions(rules, answers, raw_answers, safe_texts, submission):
    questions = []
    seen = set()
    numeric = next(
        group for group in submission["checks"] if group["id"] == "numeric_evidence"
    )
    for item in numeric["findings"]:
        if item.get("factIds"):
            question = "이 시험 건수의 대상, 기간과 기록을 설명해 주시겠어요?"
            if question not in seen:
                seen.add(question)
                questions.append(
                    {
                        "question": question,
                        "why": item["detail"],
                        **{
                            key: item[key]
                            for key in ("answerId", "quote", "start", "end", "factIds")
                        },
                    }
                )

    originals = {item["id"]: item["text"] for item in raw_answers}
    for criterion_id, (cue, question) in DEFENSE_TEMPLATES.items():
        level, signals, normalized_quote, reason, _ = rules[criterion_id]
        if (
            level not in ("L1", "L2")
            or not signals
            or not cue.search(normalized_quote)
            or question in seen
        ):
            continue
        for answer in answers:
            if normalized_quote not in answer.quotes:
                continue
            original_quote = answer.quotes[normalized_quote]
            quote = original_quote[:500]
            start = safe_texts[answer.id].index(original_quote)
            end = start + len(quote)
            if originals[answer.id][start:end] != quote:
                continue
            seen.add(question)
            questions.append(
                {
                    "question": question,
                    "why": reason,
                    "answerId": answer.id,
                    "criterionId": criterion_id,
                    "quote": quote,
                    "start": start,
                    "end": end,
                }
            )
            break
        if len(questions) >= 5:
            break
    return questions


def _number(value):
    return float(value.quantize(Decimal("0.001")))


def committee_review(arguments):
    requirements = [
        normalize_text(item["text"]) for item in arguments.get("requirements", [])
    ]
    raw_answers = arguments["answers"]
    safe_texts = {item["id"]: mask_identifiers(item["text"]) for item in raw_answers}
    answers = [
        Answer(item["id"], item.get("title", ""), safe_texts[item["id"]])
        for item in raw_answers
    ]
    signals = Signals(
        answers, requirements, normalize_text(arguments.get("organization", ""))
    )
    format_rules = arguments.get("formatRules")
    if format_rules is not None:
        signals.format_results = [
            (answer, count_text(item["text"], format_rules))
            for answer, item in zip(answers, raw_answers, strict=True)
        ]
    rules = _rules(signals)
    personas = []
    total = Decimal(0)
    for role in ROLES:
        criteria = []
        score = Decimal(0)
        for criterion in role["criteria"]:
            level, _, quote, reason, fix = rules[criterion["id"]]
            weight = criterion["weight"]
            points = weight * Decimal(LEVELS[level])
            score += points
            if level == "L4":
                answer_id, quote, reason, fix = None, "", "", ""
            else:
                answer_id, quote = _quote_source(quote, answers)
            criteria.append(
                {
                    "id": criterion["id"],
                    "level": level,
                    "weight": weight,
                    "points": _number(points),
                    "answerId": answer_id,
                    "quote": quote,
                    "reason": reason,
                    "fix": fix,
                }
            )
        total += score
        personas.append(
            {"id": role["id"], "score": _number(score), "criteria": criteria}
        )

    warnings = ["이 결과는 본문의 표현을 기준으로 계산한 규칙 기반 사전 점검입니다."]
    if not requirements:
        warnings.append(
            "직무 요건과 회사 특화 기준을 확인할 공고 요건이 제공되지 않았습니다."
        )
    if signals.chars < 300:
        warnings.append("분량이 300자 미만이어서 일부 기준을 확인하기 어렵습니다.")
    if any(counts["status"] == "unencodable" for _, counts in signals.format_results):
        warnings.append("CP949로 표현할 수 없는 문자가 있습니다.")
    result = {
        "engine": ENGINE,
        "total": {"value": _number(total), "max": 100},
        "personas": personas,
        "warnings": warnings,
    }
    source_index = None
    source_items = []
    if "sourceCheck" in arguments:
        from .mcp_source_assessment import SourceIndex, public_assessment

        source_index = SourceIndex(
            arguments.get("application", {}).get("facts", []),
            arguments["sourceCheck"]["resumeText"],
        )
        source_items = source_index.assess(
            [dict(answer, text=safe_texts[answer["id"]]) for answer in raw_answers]
        )
        result["sourceAssessment"] = public_assessment(source_items)
    if "application" in arguments:
        submission, form_comparison, question_coverage = audit_submission(
            arguments, safe_texts, source_index, source_items
        )
        result.update(
            contract="application-review-2",
            features=["submission-1", "defense-1"],
            submission=submission,
            defenseQuestions=_defense_questions(
                rules, answers, raw_answers, safe_texts, submission
            ),
        )
        if form_comparison is not None:
            result["formComparison"] = form_comparison
        if question_coverage is not None:
            result["questionCoverage"] = question_coverage
    if arguments.get("attributionCheck"):
        from .mcp_attribution import AttributionIndex, public_attribution

        index = AttributionIndex(
            arguments.get("application", {}).get("facts", []),
            arguments["sourceCheck"]["resumeText"],
            source_index,
        )
        items = index.assess(raw_answers)
        assessment = public_attribution(items)
        result["attributionAssessment"] = assessment
        if "submission" in result:
            unresolved = [item for item in items if item["status"] != "supported"]
            submission["attributionReview"] = {
                "ruleVersion": assessment["ruleVersion"],
                "status": assessment["status"],
                "unresolvedCount": len(unresolved),
            }
            if unresolved and submission["verdict"] == "ready":
                submission["verdict"] = "needs_fix"
            result["defenseQuestions"] = [
                question
                for question in result["defenseQuestions"]
                if not any(
                    fid in index.excluded_fact_ids
                    for fid in question.get("factIds", [])
                )
                and not any(
                    item["answerId"] == question["answerId"]
                    and item["claimSpan"]["start"] < question["end"]
                    and question["start"] < item["claimSpan"]["end"]
                    for item in unresolved
                )
            ]
    return result
