"""Deterministic builder tool dispatch."""

from . import fact_ledger, mcp_posting, requirement_match, rubric_review, style_rules
from .mcp_content_guard import check_input_content, check_result_content, project_result
from .mcp_contract import (
    COMPACT_QUOTE_PATHS,
    COMPACT_QUOTES,
    encode_result,
    iter_text,
    validate_input,
    validate_result,
    verify_contract,
)
from .mcp_privacy import check_input_privacy, reject_identifiers
from .mcp_review_response import fit_review_response

_HANDLERS = {
    "extract_resume_evidence": fact_ledger.extract_resume_evidence,
    "import_job_posting": mcp_posting.import_job_posting,
    "match_requirements": requirement_match.match_requirements,
    "committee_review": rubric_review.committee_review,
    "style_check": style_rules.style_check,
}


def call_tool(name, arguments):
    validate_input(name, arguments)
    check_input_content(arguments)
    check_input_privacy(name, arguments)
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
    check_result_content(public)
    for _, text in iter_text(public):
        reject_identifiers(text)
    validate_result(name, public)
    return public


def verify_assets():
    verify_contract()
    rubric_review.validate_rubric()
