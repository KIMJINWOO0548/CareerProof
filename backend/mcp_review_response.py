"""Bound the public MCP committee response without changing a review decision."""

from copy import deepcopy

from .mcp_contract import ToolFailure, encode_result

REVIEW_MAX_CHARS = 5500


def _fits(review):
    try:
        return len(encode_result(review).decode("utf-8")) <= REVIEW_MAX_CHARS
    except ToolFailure as error:
        if error.code != "OUTPUT_TOO_LARGE":
            raise
        return False


def _drop_findings(checks, severity, *, kept):
    # Each check is already ordered by severity and question. Drop from the end
    # so that any retained JSON Pointer still identifies the same finding.
    for index in reversed(range(len(checks))):
        check = checks[index]
        findings = check["findings"]
        while len(findings) > kept and findings[-1]["severity"] == severity:
            findings.pop()
            check["omittedFindings"] += 1
            yield f"/submission/checks/{index}/findings/{len(findings)}"


def _drop_repeated_claims(coverage, checks):
    claims = coverage.get("checks", [])
    keys = ("questionId", "answerId", "start", "end")
    numeric_findings = {
        tuple(finding.get(key) for key in keys)
        for check in checks
        if check["id"] == "numeric_evidence"
        for finding in check["findings"]
    }
    # Remove trailing test-count details already reported by the legacy check.
    # Earlier claim rows keep their JSON Pointer indices and all totals stay intact.
    while claims:
        claim = claims[-1]
        if (
            claim["kind"] != "test_count"
            or tuple(claim[key] for key in keys) not in numeric_findings
        ):
            break
        claims.pop()
        coverage["omittedChecks"] += 1
        yield f"/submission/claimCoverage/checks/{len(claims)}"


def _reductions(review):
    submission = review.get("submission", {})
    checks = submission.get("checks", [])
    questions = review.get("defenseQuestions", [])
    criteria = [
        (f"/personas/{role}/criteria/{index}", criterion)
        for role, persona in enumerate(review["personas"])
        for index, criterion in enumerate(persona["criteria"])
    ]
    criteria.sort(key=lambda entry: (entry[1]["level"], -entry[1]["weight"]))
    quoted = {
        (finding.get("answerId"), finding.get("quote"))
        for check in checks
        for finding in check["findings"]
    }
    quoted.update(
        (question["answerId"], question.get("quote")) for question in questions
    )
    for pointer, criterion in criteria:
        quote = criterion.get("quote")
        if not quote:
            continue
        reference = (criterion["answerId"], quote)
        if reference in quoted:
            criterion["quote"] = ""
            yield f"{pointer}/quote"
        else:
            quoted.add(reference)

    # Retain actionable findings and interview questions ahead of extra rubric quotes.
    for pointer, criterion in reversed(criteria):
        if criterion.get("quote"):
            criterion["quote"] = ""
            yield f"{pointer}/quote"

    yield from _drop_findings(checks, "warning", kept=1)

    while len(questions) > 3:
        questions.pop()
        yield f"/defenseQuestions/{len(questions)}"

    comparison = review.get("formComparison")
    yield from _drop_repeated_claims(submission.get("claimCoverage", {}), checks)

    for pointer, criterion in reversed(criteria):
        for key in ("fix", "reason"):
            if criterion.get(key):
                criterion[key] = ""
                yield f"{pointer}/{key}"

    while questions:
        questions.pop()
        yield f"/defenseQuestions/{len(questions)}"

    question_coverage = review.get("questionCoverage")
    if question_coverage is not None:
        items = question_coverage["items"]
        for idx in reversed(range(len(items))):
            elements = items[idx]["elements"]
            while len(elements) > 1:
                elements.pop()
                items[idx]["omittedElements"] += 1
                yield f"/questionCoverage/items/{idx}/elements/{len(elements)}"
        while len(items) > 1:
            items.pop()
            question_coverage["omittedQuestions"] += 1
            yield f"/questionCoverage/items/{len(items)}"
        candidates = question_coverage["swapCandidates"]
        while len(candidates) > 1:
            candidates.pop()
            yield f"/questionCoverage/swapCandidates/{len(candidates)}"

    assessment = review.get("sourceAssessment")
    attribution = review.get("attributionAssessment")
    if attribution is not None:
        while len(attribution["items"]) > 1:
            attribution["items"].pop()
            attribution["omittedItems"] += 1
            yield f"/attributionAssessment/items/{len(attribution['items'])}"
    if comparison is not None or (assessment is not None and submission):
        coverage = submission["claimCoverage"]
        claim_rows = coverage["checks"]
        while claim_rows:
            claim_rows.pop()
            coverage["omittedChecks"] += 1
            yield f"/submission/claimCoverage/checks/{len(claim_rows)}"
    if assessment is not None:
        items = assessment["items"]
        while len(items) > 1:
            items.pop()
            assessment["omittedItems"] += 1
            yield f"/sourceAssessment/items/{len(items)}"
    if comparison is not None:
        items = comparison["items"]
        while len(items) > 1:
            items.pop()
            comparison["omittedItems"] += 1
            yield f"/formComparison/items/{len(items)}"
        if items:
            for field, kept in (("claimChanges", 0), ("evidence", 1)):
                details = items[0].get(field, [])
                while len(details) > kept:
                    details.pop()
                    yield f"/formComparison/items/0/{field}/{len(details)}"

    yield from _drop_findings(checks, "warning", kept=0)
    yield from _drop_findings(checks, "blocking", kept=0)
    if attribution is not None and attribution["items"]:
        attribution["items"].pop()
        attribution["omittedItems"] += 1
        yield "/attributionAssessment/items/0"
    if question_coverage is not None:
        if items := question_coverage["items"]:
            items.pop()
            question_coverage["omittedQuestions"] += 1
            yield "/questionCoverage/items/0"
        if question_coverage["swapCandidates"]:
            question_coverage["swapCandidates"].pop()
            yield "/questionCoverage/swapCandidates/0"


def fit_review_response(result):
    """Keep the canonical public result at or below the Builder character budget."""
    if _fits(result):
        return result

    review = deepcopy(result)
    for pointer in _reductions(review):
        if "projectedFields" in review:
            changes = [
                change
                for change in review["projectedFields"]
                if change["path"] != pointer
                and not change["path"].startswith(f"{pointer}/")
            ]
            if changes:
                review["projectedFields"] = changes
            else:
                del review["projectedFields"]
        if _fits(review):
            return review
    raise ToolFailure("OUTPUT_TOO_LARGE")
