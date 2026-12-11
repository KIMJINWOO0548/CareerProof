"""Deterministic requirement-to-evidence matching for the MCP server.

Given confirmed-or-candidate facts and job requirements, this reports which
requirement each fact can support, where evidence is thin, and which terms are
missing from the applicant's record. It is a lexical matcher, not a semantic
model: the same inputs always produce the same table, and every match is backed
by the actual terms that overlapped so a reviewer can check it.
"""

import re
import unicodedata

from .mcp_contract import PAYLOAD_LIMIT, ToolFailure, encode_result
from .mcp_posting import COMMON_PREFIX, JOB_CATEGORIES
from .style_rules import (
    ACTION_ENDING,
    CLAUSE_BOUNDARY,
    LATIN_TOKENS,
    PARTICLE,
    _actor_of,
    canonical,
    split_sentences,
)

CARD_LIMIT = 12
KEYWORD_LIMIT = 60
KEYWORD_FACT_LIMIT = 3
KEYWORD_REQUIREMENT_LIMIT = 5

STOPWORDS = {
    "경험",
    "이상",
    "관련",
    "업무",
    "가능",
    "보유",
    "우대",
    "필수",
    "자격",
    "요건",
    "사항",
    "분야",
    "이해",
    "능력",
    "역량",
    "수행",
    "담당",
    "그리고",
    "또는",
    "혹은",
    "및",
    "등",
    "etc",
    "등등",
    "있는",
    "있는자",
    "자",
    "우대사항",
    "필수사항",
    "채용",
    "모집",
    "부문",
    "직무",
    "경력",
    "신입",
    "인턴",
    "정규직",
    "계약직",
    "상시",
    "채용시까지",
    "예정자",
    "우대합니다",
    "환경",
    "기반",
    "활용",
    "숙련",
    "능숙",
    "실무",
    "지식",
    "경험자",
    "보유자",
    "우대자",
    "이해도",
    "역량자",
    "개발",
    "구현",
    "운영",
    "설계",
    "분석",
    "관리",
    "개선",
    "참여",
    "the",
    "and",
    "or",
    "of",
    "in",
    "on",
    "for",
    "with",
    "a",
    "an",
    "to",
    "is",
    "are",
    "be",
    "as",
    "at",
    "by",
    "from",
}
# Korean and English spellings of the same technology or competence.
CREDENTIAL = {"학사", "석사", "박사", "졸업", "학위", "bachelor", "master", "ph.d"}
ALIASES = {
    "파이썬": "python",
    "자바스크립트": "javascript",
    "타입스크립트": "typescript",
    "자바": "java",
    "코틀린": "kotlin",
    "스위프트": "swift",
    "러스트": "rust",
    "씨샵": "c#",
    "씨플러스플러스": "c++",
    "리액트": "react",
    "뷰": "vue",
    "앵귤러": "angular",
    "스프링": "spring",
    "장고": "django",
    "플라스크": "flask",
    "노드": "node.js",
    "노드제이에스": "node.js",
    "도커": "docker",
    "쿠버네티스": "kubernetes",
    "깃": "git",
    "깃허브": "github",
    "리눅스": "linux",
    "유닉스": "unix",
    "윈도우": "windows",
    "오라클": "oracle",
    "포스트그레스": "postgresql",
    "포스트그레에스큐엘": "postgresql",
    "엠에스에스큐엘": "mssql",
    "몽고디비": "mongodb",
    "레디스": "redis",
    "아마존웹서비스": "aws",
    "에이더블유에스": "aws",
    "애저": "azure",
    "구글클라우드": "gcp",
    "머신러닝": "machine learning",
    "딥러닝": "deep learning",
    "인공지능": "ai",
    "데이터베이스": "database",
    "백엔드": "backend",
    "프론트엔드": "frontend",
    "임베디드": "embedded",
    "펌웨어": "firmware",
    "자동화": "automation",
    "테스트": "test",
    "테스팅": "test",
    "배포": "deploy",
    "형상관리": "version control",
    "코드리뷰": "code review",
    "마이크로서비스": "microservice",
    "그래픽": "graphics",
    "셰이더": "shader",
    "유니티": "unity",
    "언리얼": "unreal",
    "안드로이드": "android",
    "아이오에스": "ios",
}
# The keyword report uses a fixed vocabulary, independent of the match rubric.
KEYWORDS = frozenset(ALIASES.values()) | frozenset(
    [
        "ansible",
        "api",
        "autocad",
        "cad",
        "cassandra",
        "ci/cd",
        "css",
        "databricks",
        "dbt",
        "excel",
        "figma",
        "gcc",
        "go",
        "graphql",
        "hadoop",
        "html",
        "istqb",
        "jenkins",
        "jira",
        "junit",
        "kafka",
        "lan",
        "mcp",
        "networking",
        "next.js",
        "numpy",
        "pandas",
        "plc",
        "postman",
        "pytest",
        "pytorch",
        "r",
        "redis",
        "rest",
        "sap",
        "scala",
        "scikit-learn",
        "scrum",
        "shell",
        "snowflake",
        "spark",
        "sql",
        "sqlite",
        "terraform",
        "unity",
        "vlan",
        "엑셀",
        "인터록",
        "전기기사",
        "정보처리기사",
        "품질관리",
        "회계",
        "협업",
    ]
)
KEYWORD_ALIASES = {
    "cicd": "ci/cd",
    "k8s": "kubernetes",
    "postgres": "postgresql",
    "엑셀": "excel",
    "코드 리뷰": "code review",
    "품질 관리": "품질관리",
    "정보 처리 기사": "정보처리기사",
}
KEYWORD_PHRASES = re.compile(
    r"(?<!\w)(?:"
    + "|".join(
        r"\s+".join(map(re.escape, term.split()))
        for term in sorted(KEYWORDS | KEYWORD_ALIASES.keys())
        if " " in term
    )
    + r")(?=$|\W|(?:을|를|와|과|으로|로|의|에)(?!\w))"
)
OR_SPLIT = re.compile(r"(?:\s*(?:또는|혹은|이나)\s+|\s+or\s+)", re.IGNORECASE)
AND_JOIN = re.compile(r"\s+(?:및|그리고|and|&)\s+", re.IGNORECASE)
YEARS = re.compile(
    r"(?:\d+\s*년(?!\s*\d+\s*월)|\d+\s*(?:\+\s*)?years?\b)", re.IGNORECASE
)
EXTERNAL_CREDENTIAL = re.compile(
    r"자격증|면허|인증서|학사\s*학위|석사\s*학위|박사\s*학위|"
    r"\b(?:certifications?|licen[cs]es?|degrees?)\b",
    re.IGNORECASE,
)
NON_PERFORMANCE = re.compile(
    r"하지(?:는|도)?\s*(?:않|못)|한\s*적\s*없|해\s*본\s*적\s*없|"
    r"(?:경험|경력)(?:이|은|는)?\s*없|못했|미수행|미참여|미경험|"
    r"할\s*(?:예정|계획)|하려|예정입|계획입|하고\s*싶|하겠|"
    r"\b(?:not|never|plan(?:s|ned)? to|intend(?:s|ed)? to|will|would)\b",
    re.IGNORECASE,
)
OTHER_PERSON = re.compile(
    r"(?:동료|팀원|선배|후배|상사|친구|타인|다른\s*사람)(?:들)?(?:가|은|는|이|의)\s|"
    r"\b(?:colleagues?|coworkers?|teammates?|someone else)\b",
    re.IGNORECASE,
)
KEYWORD_NON_EVIDENCE = re.compile(
    r"미보유|보유하지\s*(?:않|못)|자격증(?:이|은|는)?\s*없|"
    r"\b(?:no|without)\s+|^\s*(?:our team|they|he|she)\b",
    re.IGNORECASE,
)
KEYWORD_CREDENTIAL = re.compile(
    r"취득|합격|보유|\b(?:earned|certified|passed|hold)\b", re.IGNORECASE
)
PERFORMED_ACTION = re.compile(
    r"개발|구현|설계|운영|분석|자동화|관리|개선|수행|담당|참여|지원|구축|도입|"
    r"측정|정리|작성|배포|사용|활용|테스트|검증|최적화|적용|협업|리뷰|해결|"
    r"했|하였|맡았|만들었|줄였|단축|늘렸|연동|통합|처리|전환|제작|구성|기획|"
    r"\b(?:built|designed|developed|implemented|managed|wrote|used|deployed|"
    r"verified|tested|measured|reduced|maintained|integrated|led|optimized)\b",
    re.IGNORECASE,
)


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


def _personal_performance(text):
    text = canonical(text)
    return (
        PERFORMED_ACTION.search(text) is not None
        and _actor_of(text) == "self"
        and not NON_PERFORMANCE.search(text)
        and not OTHER_PERSON.search(text)
    )


def _quote_spans(text):
    for part in split_sentences(text):
        start, end = part["start"], part["end"]
        yield start, min(start + 300, end)
        if end - start > 300:
            yield end - 300, end


def _rank_facts(terms, candidates, minimum_coverage):
    ranked = []
    term_set = set(terms)
    for fact, fact_terms, performed_terms in candidates:
        ratio, matched = _score_group(terms, fact_terms)
        if matched:
            proof = ratio >= minimum_coverage and any(
                len(term_set.intersection(excerpt_terms)) / len(terms)
                >= minimum_coverage
                for excerpt_terms in performed_terms
            )
            ranked.append((ratio, fact, matched, proof))
    return sorted(ranked, key=lambda row: (-len(row[2]), row[1]["id"]))


def _score_alternative(alternative, candidates, attribution=None):
    terms = words(alternative)
    minimum_coverage = 1 if AND_JOIN.search(alternative) else 0.6
    if attribution is not None:
        candidates = [
            row
            for row in candidates
            if attribution.allows_requirement(row[0]["id"], alternative)
        ]
    ranked = _rank_facts(terms, candidates, minimum_coverage)
    proof = next((row for row in ranked if row[3]), None)
    score = (proof is not None, proof[0] if proof else ranked[0][0] if ranked else 0)
    return score, terms, ranked, proof


def _role_key(role):
    return " ".join(unicodedata.normalize("NFKC", role).split()).casefold()


def _requirement_scope(requirements, selected_role):
    eligible = [row for row in requirements if row["category"] in JOB_CATEGORIES]
    available = {}
    for row in eligible:
        key = _role_key(row["role"])
        if key:
            available.setdefault(key, row["role"])

    selected_key = _role_key(selected_role)
    warning = ""
    scope = "ready"
    if selected_key and selected_key not in available:
        scope = "role_not_found"
        warning = "선택한 직무가 공고 요건에 없어 직무 확인이 필요합니다."
        scoped = []
    elif selected_key:
        scoped = [
            row
            for row in eligible
            if _role_key(row["role"]) == selected_key
            or (not _role_key(row["role"]) and COMMON_PREFIX.match(row["section"]))
        ]
    elif len(available) > 1:
        scope = "selection_required"
        warning = "공고에 직무가 여러 개 있어 지원 직무 선택이 필요합니다."
        scoped = []
    else:
        selected_key = next(iter(available), "")
        scoped = eligible
    return (
        scoped,
        {
            "scope": scope,
            "selectedRole": available.get(selected_key, ""),
            "availableRoles": list(available.values()),
            "inputCount": len(requirements),
            "eligibleCount": len(eligible),
            "evaluatedCount": len(scoped),
            "cardCount": 0,
        },
        warning,
    )


def _card_priority(card_source):
    requirement, match, _ = card_source
    category = requirement["category"]
    if category == "preferred":
        return 2
    if match["status"] == "met":
        return 3
    return 0 if category == "qualifications" else 1


def _card_question(status, credential, ranked):
    if status == "met":
        return ""
    if credential:
        return "이 요건에 필요한 학력·자격 또는 경력 기간을 확인할 자료가 있나요?"
    if status == "unknown":
        return "이 요건의 구체적인 업무나 필요한 조건을 확인할 수 있나요?"
    if ranked and not any(fact["verified"] for _, fact, _, _ in ranked):
        return "인용한 경험이 본인의 것인지 이력서 원문으로 확인할 수 있나요?"
    return "이 요건과 관련해 본인이 직접 수행한 일과 결과를 확인할 자료가 있나요?"


def _card_evidence(fact, matched, proof):
    """Select a short original sentence excerpt that contains ranked terms."""
    terms = set(matched)
    best = None
    best_score = (False, 0)
    for start, end in _quote_spans(fact["text"]):
        quote = fact["text"][start:end]
        count = len(terms.intersection(words(quote)))
        if not count:
            continue
        score = (proof and _personal_performance(quote), count)
        if score > best_score:
            best = {
                "factId": fact["id"],
                "quote": quote,
                "start": start,
                "end": end,
                "verified": fact["verified"],
            }
            best_score = score
    if best is not None and fact.get("page") is not None:
        best["page"] = fact["page"]
    return best


def _add_cards(result, sources):
    if not sources:
        return
    remaining = PAYLOAD_LIMIT - len(encode_result(result)) - 1
    for requirement, match, evidence_source in sorted(sources, key=_card_priority)[
        :CARD_LIMIT
    ]:
        ranked, credential = evidence_source
        evidence = []
        for _, fact, matched, proof in ranked[:3]:
            entry = _card_evidence(fact, matched, proof)
            if entry is not None:
                evidence.append(entry)
        card = {
            "requirementId": requirement["id"],
            "category": requirement["category"],
            "role": requirement["role"],
            "status": match["status"],
            "postingQuote": requirement["text"],
            "evidence": evidence,
            "question": _card_question(match["status"], credential, ranked),
        }
        size = len(encode_result(card)) + bool(result["cards"])
        if size > remaining:
            break
        result["cards"].append(card)
        remaining -= size
    result["coverage"]["cardCount"] = len(result["cards"])


def _keywords(text):
    terms = words(text)
    normalized = canonical(unicodedata.normalize("NFKC", text)).casefold()
    terms.extend(KEYWORD_PHRASES.findall(normalized))
    return {KEYWORD_ALIASES.get(term, term) for term in terms} & KEYWORDS


def _keyword_fact_index(facts, targets):
    confirmed = {term: set() for term in targets}
    mentioned = {term: set() for term in targets}
    for fact in facts:
        for part in split_sentences(fact["text"]):
            for clause in CLAUSE_BOUNDARY.split(part["text"]):
                terms = _keywords(clause) & targets
                if (
                    not terms
                    or NON_PERFORMANCE.search(clause)
                    or KEYWORD_NON_EVIDENCE.search(clause)
                    or OTHER_PERSON.search(clause)
                    or _actor_of(clause) != "self"
                ):
                    continue
                verified = fact["verified"] and (
                    PERFORMED_ACTION.search(clause) or KEYWORD_CREDENTIAL.search(clause)
                )
                index = confirmed if verified else mentioned
                for term in terms:
                    index[term].add(fact["id"])
    return confirmed, mentioned


def _keyword_report(requirements, facts, scope):
    requirements_by_term = {}
    for category in ("qualifications", "responsibilities", "preferred"):
        for requirement in requirements:
            if requirement["category"] != category:
                continue
            for term in sorted(_keywords(requirement["text"])):
                requirements_by_term.setdefault(term, []).append(requirement["id"])

    total = len(requirements_by_term)
    coverage = {
        "status": "checked",
        "total": total,
        "confirmed": 0,
        "ratio": None,
        "truncated": total > KEYWORD_LIMIT,
        "items": [],
    }
    if not total:
        coverage["status"] = "no_keywords" if scope == "ready" else "scope_pending"
        return coverage, []

    confirmed, mentioned = _keyword_fact_index(facts, set(requirements_by_term))
    coverage["confirmed"] = sum(bool(ids) for ids in confirmed.values())
    coverage["ratio"] = round(coverage["confirmed"] / total, 4)
    unverified = []
    for term, requirement_ids in requirements_by_term.items():
        fact_ids = sorted(confirmed[term] or mentioned[term])
        if (
            len(fact_ids) > KEYWORD_FACT_LIMIT
            or len(requirement_ids) > KEYWORD_REQUIREMENT_LIMIT
        ):
            coverage["truncated"] = True
        requirement_ids = requirement_ids[:KEYWORD_REQUIREMENT_LIMIT]
        if len(coverage["items"]) < KEYWORD_LIMIT:
            coverage["items"].append(
                {
                    "term": term,
                    "requirementIds": requirement_ids,
                    "factIds": fact_ids[:KEYWORD_FACT_LIMIT] if confirmed[term] else [],
                }
            )
        if not confirmed[term] and len(unverified) < KEYWORD_LIMIT:
            unverified.append(
                {
                    "term": term,
                    "requirementIds": requirement_ids,
                    "factIds": fact_ids[:KEYWORD_FACT_LIMIT],
                    "status": "mentioned_unverified" if fact_ids else "absent",
                }
            )
    return coverage, unverified


def _add_keyword_details(result, items, unverified):
    remaining = PAYLOAD_LIMIT - len(encode_result(result))
    coverage = result["keywordCoverage"]
    # Keep the existing match and cards ahead of optional keyword details.
    for target, rows in (
        (result["unverifiedKeywords"], unverified),
        (coverage["items"], items),
    ):
        for row in rows:
            size = len(encode_result(row)) + bool(target)
            if size > remaining:
                coverage["truncated"] = True
                break
            target.append(row)
            remaining -= size


def _checked_card_facts(facts, index):
    from .style_rules import COUNT_CLAIM, PERCENTAGE_CLAIM

    excluded = {fact["id"] for fact in facts if fact["id"] not in index.bound_ids}
    excluded.update(index.unsafe_measurement_ids)
    metric_facts = [
        fact
        for fact in facts
        if fact["id"] not in excluded
        and (PERCENTAGE_CLAIM.search(fact["text"]) or COUNT_CLAIM.search(fact["text"]))
    ]
    for item in index.assess(metric_facts):
        if item["status"] != "supported":
            excluded.add(item["answerId"])
        excluded.update(
            ref["factId"]
            for ref in item["refs"]
            if ref["role"] == "correction" and ref.get("factId")
        )
    excluded.intersection_update(fact["id"] for fact in facts)
    return [fact for fact in facts if fact["id"] not in excluded], sorted(excluded)


def match_requirements(arguments):
    requirements, coverage, scope_warning = _requirement_scope(
        arguments["requirements"], arguments.get("selectedRole", "")
    )
    facts = arguments.get("facts")
    if facts is None:
        from .fact_ledger import extract_resume_evidence

        facts = extract_resume_evidence({"text": arguments["resumeText"]})["facts"]
    if not facts:
        raise ToolFailure("NO_FACTS", "arguments.resumeText")
    excluded = []
    attribution = None
    if "sourceCheck" in arguments:
        from .mcp_source_assessment import SourceIndex

        resume = arguments["sourceCheck"]["resumeText"]
        source_index = SourceIndex(facts, resume)
        if arguments.get("attributionCheck"):
            from .mcp_attribution import AttributionIndex

            attribution = AttributionIndex(facts, resume, source_index)
        facts, excluded = _checked_card_facts(facts, source_index)
        if attribution:
            excluded = sorted(set(excluded) | attribution.excluded_fact_ids)
            facts = [f for f in facts if f["id"] not in attribution.excluded_fact_ids]
    candidates = []
    for fact in facts:
        text = fact["text"]
        fact_terms = set(words(text)).union(
            term for technology in fact["technologies"] for term in words(technology)
        )
        performed_terms = set()
        if fact["verified"] and _personal_performance(text):
            for start, end in _quote_spans(text):
                quote = text[start:end]
                if _personal_performance(quote):
                    performed_terms.add(frozenset(words(quote)))
        candidates.append((fact, fact_terms, performed_terms))
    matches = []
    gaps = []
    recommendations = []
    warnings = [scope_warning] if scope_warning else []
    card_sources = []
    for requirement in requirements:
        text = requirement["text"]
        requirement_id = requirement["id"]
        _, terms, ranked, proof = max(
            (
                _score_alternative(value, candidates, attribution)
                for value in _alternatives(text)
            ),
            key=lambda item: item[0],
        )
        best = proof if proof else ranked[0] if ranked else None
        credential = bool(
            (set(words(text)) & CREDENTIAL)
            or YEARS.search(text)
            or EXTERNAL_CREDENTIAL.search(text)
        )
        if credential:
            status = "unknown"
            warnings.append(
                f"{requirement_id}의 학력·자격 또는 연차는 원본 자료 확인이 필요합니다."
            )
        elif not terms:
            status = "unknown"
            warnings.append(f"{requirement_id}에서 비교할 용어를 찾지 못했습니다.")
        elif proof:
            status = "met"
        else:
            status = "partial" if ranked else "missing"

        evidence = ranked
        if status == "met":
            evidence = [proof] + [row for row in ranked if row is not proof]
        matched = best[2] if best else []
        match = {
            "requirementId": requirement_id,
            "status": status,
            "evidence": [
                {
                    "factId": fact["id"],
                    "quote": fact["text"].strip()[:300],
                    "verified": fact["verified"],
                }
                for _, fact, _, _ in evidence[:3]
            ],
            "missingTerms": [term for term in terms if term not in matched],
        }
        matches.append(match)
        card_sources.append((requirement, match, (evidence, credential)))
        if status in ("partial", "missing"):
            gaps.append(requirement_id)
            recommendations.append(
                {
                    "requirementId": requirement_id,
                    "action": "이 요건에는 관련 프로젝트에서 직접 수행한 일과 결과의 추가 근거가 필요합니다.",
                }
            )
    keyword_coverage, unverified = _keyword_report(
        requirements, facts, coverage["scope"]
    )
    result = {
        "requirements": matches,
        "gaps": gaps,
        "recommendations": recommendations,
        "warnings": warnings,
        "cards": [],
        "coverage": coverage,
        "keywordCoverage": keyword_coverage | {"items": []},
        "unverifiedKeywords": [],
    }
    if "sourceCheck" in arguments:
        result["sourceExcludedFactIds"] = excluded
    _add_cards(result, card_sources)
    _add_keyword_details(result, keyword_coverage["items"], unverified)
    if "eligibility" in arguments:
        from .mcp_eligibility import eligibility_report

        result["eligibility"] = eligibility_report(
            arguments["eligibility"],
            requirements,
            arguments.get("selectedRole", ""),
            facts,
        )
    return result
