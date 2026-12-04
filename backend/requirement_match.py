"""Deterministic requirement-to-evidence matching for the MCP server.

Given confirmed-or-candidate facts and job requirements, this reports which
requirement each fact can support, where evidence is thin, and which terms are
missing from the applicant's record. It is a lexical matcher, not a semantic
model: the same inputs always produce the same table, and every match is backed
by the actual terms that overlapped so a reviewer can check it.
"""

import re
import unicodedata

from .style_rules import ACTION_ENDING, LATIN_TOKENS, PARTICLE

REQUIREMENT_LIMIT = 60
FACT_LIMIT = 200
STOPWORDS = set(
    (
        "경험 이상 관련 업무 가능 보유 우대 필수 자격 요건 사항 분야 이해 능력 역량 수행 담당 "
        "그리고 또는 혹은 및 등 etc 등등 있는 있는자 자 우대사항 필수사항 채용 모집 부문 직무 "
        "경력 신입 인턴 정규직 계약직 상시 채용시까지 예정자 우대합니다 환경 기반 활용 숙련 능숙 실무 "
        "지식 경험자 보유자 우대자 이해도 역량자 개발 구현 운영 설계 분석 관리 개선 수행 참여 담당 "
        "the and or of in on for with a an to is are be as at by from"
    ).split()
)
# Korean and English spellings of the same technology or competence.
CREDENTIAL = {"학사", "석사", "박사", "졸업", "학위", "bachelor", "master", "ph.d"}
ALIASES = {
    "파이썬": "python", "자바스크립트": "javascript", "타입스크립트": "typescript",
    "자바": "java", "코틀린": "kotlin", "스위프트": "swift", "러스트": "rust",
    "씨샵": "c#", "씨플러스플러스": "c++", "리액트": "react", "뷰": "vue",
    "앵귤러": "angular", "스프링": "spring", "장고": "django", "플라스크": "flask",
    "노드": "node.js", "노드제이에스": "node.js", "도커": "docker", "쿠버네티스": "kubernetes",
    "깃": "git", "깃허브": "github", "리눅스": "linux", "유닉스": "unix", "윈도우": "windows",
    "오라클": "oracle", "포스트그레스": "postgresql", "포스트그레에스큐엘": "postgresql",
    "엠에스에스큐엘": "mssql", "몽고디비": "mongodb", "레디스": "redis",
    "아마존웹서비스": "aws", "에이더블유에스": "aws", "애저": "azure", "구글클라우드": "gcp",
    "머신러닝": "machine learning", "딥러닝": "deep learning", "인공지능": "ai",
    "데이터베이스": "database", "백엔드": "backend", "프론트엔드": "frontend",
    "임베디드": "embedded", "펌웨어": "firmware", "자동화": "automation", "테스트": "test",
    "테스팅": "test", "배포": "deploy", "형상관리": "version control", "코드리뷰": "code review",
    "마이크로서비스": "microservice", "그래픽": "graphics", "셰이더": "shader",
    "유니티": "unity", "언리얼": "unreal", "안드로이드": "android", "아이오에스": "ios",
}
OR_SPLIT = re.compile(r"\s*(?:또는|혹은|이나|or)\s+", re.I)
YEARS = re.compile(r"(\d{1,2})\s*년\s*(?:이상|이상의|이상 경력|경력)?")


def words(text):
    """Content terms of one line, canonicalized and de-duplicated."""
    normalized = unicodedata.normalize("NFKC", text).lower()
    terms = []
    for word in LATIN_TOKENS.findall(normalized):
        word = word.strip("._/-").lower()
        if len(word) >= 1 and word not in STOPWORDS:
            terms.append(ALIASES.get(word, word))
    for chunk in re.findall(r"[가-힣]+", normalized):
        stem = ACTION_ENDING.sub("", PARTICLE.sub("", chunk))
        if len(stem) < 2 or stem in STOPWORDS:
            continue
        terms.append(ALIASES.get(stem, stem))
    return list(dict.fromkeys(terms))


def _alternatives(requirement):
    parts = [part.strip() for part in OR_SPLIT.split(requirement) if part.strip()]
    return parts or [requirement]


def _score_group(terms, fact_terms):
    if not terms:
        return 0.0, []
    matched = [term for term in terms if term in fact_terms]
    return len(matched) / len(terms), matched


def match(facts, requirements):
    """Compare fact candidates against requirement lines."""
    table = []
    used = set()
    for index, requirement in enumerate(requirements, 1):
        scored = []
        for alternative in _alternatives(requirement):
            terms = words(alternative)
            best_ratio, best_matched, best_fact = 0.0, [], None
            for fact in facts:
                fact_terms = set(words(fact["text"])) | {
                    str(tech).lower() for tech in fact.get("technologies") or []
                }
                ratio, matched = _score_group(terms, fact_terms)
                if ratio > best_ratio:
                    best_ratio, best_matched, best_fact = ratio, matched, fact
            scored.append((best_ratio, best_matched, best_fact, terms))
        ratio, matched, fact, terms = max(scored, key=lambda row: (row[0], len(row[3])))
        fact_detail = []
        for candidate in facts:
            fact_terms = set(words(candidate["text"])) | {
                str(tech).lower() for tech in candidate.get("technologies") or []
            }
            overlap = [term for term in terms if term in fact_terms]
            if overlap:
                fact_detail.append(
                    {
                        "factId": candidate["id"],
                        "quote": candidate["text"][:300],
                        "matchedTerms": overlap,
                    }
                )
        fact_detail.sort(key=lambda row: (-len(row["matchedTerms"]), row["factId"]))
        if not terms or (set(terms) <= CREDENTIAL and ratio < 0.6):
            status = "unknown"
            if set(terms) <= CREDENTIAL:
                note = "학력·학위 요건은 이력서 학력 섹션에서 직접 확인하세요."
            else:
                note = "요건에서 비교할 수 있는 용어를 찾지 못했습니다. 문장을 구체화하세요."
        elif ratio >= 0.6 or (len(terms) <= 2 and ratio == 1.0):
            status = "met"
        elif ratio > 0:
            status = "partial"
        else:
            status = "missing"
        for row in fact_detail[:3]:
            used.add(row["factId"])
        row = {
            "id": f"r{index}",
            "requirement": requirement,
            "status": status,
            "matchRatio": round(ratio, 3),
            "terms": terms,
            "matchedTerms": matched,
            "missingTerms": [term for term in terms if term not in matched],
            "evidence": fact_detail[:3],
        }
        if status == "unknown":
            row["note"] = note
        years = YEARS.search(requirement)
        if years:
            row["minYears"] = int(years.group(1))
        table.append(row)
    counts = {"met": 0, "partial": 0, "missing": 0, "unknown": 0}
    for row in table:
        counts[row["status"]] += 1
    scored_total = counts["met"] + counts["partial"] + counts["missing"]
    earned = counts["met"] + 0.5 * counts["partial"]
    gaps = [
        {
            "requirementId": row["id"],
            "requirement": row["requirement"],
            "missingTerms": row["missingTerms"],
        }
        for row in table
        if row["status"] in ("missing", "partial")
    ]
    recommendations = []
    for gap in gaps:
        terms = ", ".join(f"'{term}'" for term in gap["missingTerms"][:4])
        recommendations.append(
            {
                "requirementId": gap["requirementId"],
                "action": (
                    f"{terms}에 해당하는 확인된 경험이 사실 원장에 없습니다. 관련 프로젝트·기간·수치가 있으면 "
                    "사실로 추가하고, 없으면 이 요건을 주장하지 마세요."
                    if gap["missingTerms"]
                    else "요건을 문장으로 풀어 쓸 수 있는 근거가 부족합니다. 공고 문구를 그대로 옮기지 말고 확인된 사실로 답하세요."
                ),
            }
        )
    return {
        "requirements": table,
        "coverage": {
            "met": counts["met"],
            "partial": counts["partial"],
            "missing": counts["missing"],
            "unknown": counts["unknown"],
            "scored": scored_total,
            "percent": round(100 * earned / scored_total, 1) if scored_total else None,
        },
        "usedFactIds": sorted(used),
        "gaps": gaps,
        "recommendations": recommendations,
        "notes": (
            "용어 일치 기반의 결정적 매칭입니다. 문맥·난이도는 판단하지 않으므로 'met'도 근거 문장을 직접 확인하세요.",
            "요건에 '또는'이 있으면 충족한 대안 하나를 기준으로 계산합니다.",
        ),
    }
