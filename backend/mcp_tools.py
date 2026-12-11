"""Deterministic builder tool dispatch."""

from . import fact_ledger, mcp_posting, requirement_match, rubric_review, style_rules
from .mcp_content_guard import check_input_content, check_result_content, project_result
from .mcp_contract import (
    COMPACT_QUOTE_PATHS,
    COMPACT_QUOTES,
    ToolFailure,
    encode_result,
    iter_text,
    validate_input,
    validate_result,
    verify_contract,
)
from .mcp_privacy import check_input_privacy, reject_identifiers, reject_public_contact
from .mcp_review_response import fit_review_response
from .mcp_submission_pack import (
    export_binding,
    export_submission_pack,
    propose_verified_patches,
)
from .mcp_wire import canonical_references

_HANDLERS = {
    "extract_resume_evidence": fact_ledger.extract_resume_evidence,
    "import_job_posting": mcp_posting.import_job_posting,
    "match_requirements": requirement_match.match_requirements,
    "committee_review": rubric_review.committee_review,
    "style_check": style_rules.style_check,
    "propose_verified_patches": propose_verified_patches,
    "export_submission_pack": export_submission_pack,
}


def _verify_fact_source(name, arguments):
    scope = arguments.get("application", arguments)
    if (
        "sourceCheck" in arguments
        and "resumeText" in scope
        and scope["resumeText"] != arguments["sourceCheck"]["resumeText"]
    ):
        raise ToolFailure(
            "INVALID_ARGUMENT",
            "arguments.sourceCheck.resumeText",
            "두 원문 입력의 스냅샷이 다릅니다.",
        )
    if (
        name == "match_requirements"
        or "resumeText" not in scope
        or not scope.get("facts")
    ):
        return
    ledger = fact_ledger.extract_resume_evidence({"text": scope["resumeText"]})
    by_id = {fact["id"]: fact for fact in ledger["facts"]}
    for index, fact in enumerate(scope["facts"]):
        original = by_id.get(fact["id"])
        if original is None or any(
            original.get(key) != fact.get(key)
            for key in ("text", "source", "section", "period", "page", "technologies")
        ):
            path = (
                "arguments.application" if "application" in arguments else "arguments"
            )
            raise ToolFailure(
                "INVALID_ARGUMENT",
                f"{path}.facts[{index}]",
                "이력서 원문과 사실 항목이 일치하지 않습니다.",
            )


def call_tool(name, arguments):
    arguments = canonical_references(arguments)
    validate_input(name, arguments)
    check_input_content(arguments)
    check_input_privacy(name, arguments)
    _verify_fact_source(name, arguments)
    value = _HANDLERS[name](arguments)
    check_result_content(value)
    for _, text in iter_text(value):
        reject_identifiers(text)
    # Keep the existing per-call work budget even when display excerpts get shorter.
    encode_result(value)
    omit_quotes = COMPACT_QUOTE_PATHS.get(name, ()) if COMPACT_QUOTES else ()
    public = project_result(value, omit_quotes=omit_quotes)
    if name == "committee_review":
        public = fit_review_response(public)
        if submission := public.get("submission"):
            # Bind the evidence rows that actually survived the response budget.
            submission["exportBinding"] = export_binding(
                arguments["answers"],
                arguments.get("organization", ""),
                arguments["application"].get("selectedRole", ""),
                submission,
            )
    check_result_content(public)
    for _, text in iter_text(public):
        reject_identifiers(text)
        reject_public_contact(text)
    validate_result(name, public)
    return public


def verify_assets():
    verify_contract()
    rubric_review.validate_rubric()
