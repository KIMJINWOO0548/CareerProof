"""Deterministic builder tool dispatch."""

from . import fact_ledger, mcp_posting, requirement_match, rubric_review, style_rules
from .mcp_content_guard import check_input_content, check_result_content
from .mcp_contract import validate_input, validate_result, verify_contract
from .mcp_privacy import check_input_privacy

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
    validate_result(name, value)
    check_result_content(value)
    return value


def verify_assets():
    verify_contract()
    rubric_review.validate_rubric()
