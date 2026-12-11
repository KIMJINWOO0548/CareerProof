"""Replay edits against immutable inputs to make, accept, or reverse a draft copy."""

import hashlib
import json

from .mcp_wire import canonical_references
from .style_rules import _draft_digest


def _stamp(value):
    encoded = json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    )
    return hashlib.sha256(encoded.encode()).hexdigest()[:32]


def _context(arguments, posting_digest):
    return _stamp(
        [
            "patch-selection-1",
            posting_digest,
            {key: value for key, value in arguments.items() if key != "selection"},
        ]
    )


def _make_copy(text, ids, patches):
    """Return an exact copy and both coordinate systems, or reject the entire set."""
    by_id = {patch["patchId"]: patch for patch in patches}
    invalid = [pid for pid in ids if pid not in by_id]
    if invalid:
        return None, [], invalid
    selected = sorted((by_id[pid] for pid in ids), key=lambda patch: patch["start"])
    cursor = delta = 0
    parts, edits = [], []
    for patch in selected:
        start, end = patch["start"], patch["end"]
        if (
            not (cursor <= start < end <= len(text))
            or text[start:end] != patch["before"]
        ):
            return None, [], [patch["patchId"]]
        if not patch["citedFactIds"] or patch["unverifiedClaimsAdded"] != 0:
            return None, [], [patch["patchId"]]
        parts.extend((text[cursor:start], patch["after"]))
        edits.append(
            {
                "patchId": patch["patchId"],
                "start": start,
                "end": end,
                "resultStart": start + delta,
                "resultEnd": start + delta + len(patch["after"]),
            }
        )
        delta += len(patch["after"]) - (end - start)
        cursor = end
    parts.append(text[cursor:])
    return "".join(parts), edits, []


def select_patches(arguments, options, patches):
    """The base text and full proposal context accompany every stateless phase."""
    base = arguments["text"]
    base_digest = _draft_digest(base)
    context = _context(arguments, options.get("postingDigest"))
    result = {"baseDigest": base_digest, "contextDigest": context}
    mode = options["mode"]
    if mode == "candidates":
        return {**result, "status": "candidates"}
    if options["baseDigest"] != base_digest or options["contextDigest"] != context:
        return {**result, "status": "stale"}

    copy, edits, invalid = _make_copy(base, options["patchIds"], patches)
    if invalid:
        return {**result, "status": "invalid", "invalidPatchIds": invalid}
    if len(copy) > 16_000 or not copy.strip():
        return {**result, "status": "invalid", "invalidPatchIds": options["patchIds"]}
    result_digest = _draft_digest(copy)
    preview = _stamp([context, result_digest, edits])
    if mode != "preview" and options["previewDigest"] != preview:
        return {**result, "status": "stale"}
    result.update(previewDigest=preview, resultDigest=result_digest)
    if mode == "undo":
        if options["currentText"] != copy:
            return {**result, "status": "stale"}
        return {
            **result,
            "status": "undone",
            "copyText": base,
            "resultDigest": base_digest,
        }
    if mode == "preview":
        return {**result, "status": "preview", "edits": edits, "copyText": copy}
    receipt = {
        **result,
        "answerId": arguments["answerId"],
        "patchIds": [edit["patchId"] for edit in edits],
        "edits": edits,
    }
    if "questionId" in arguments:
        receipt["questionId"] = arguments["questionId"]
    return {**result, "status": "applied", "receipt": receipt, "copyText": copy}


def verify_accepted_selection(
    acceptance, proposal_arguments, current_text, make_patches
):
    """Recreate the accepted copy; a client-supplied count or digest alone is insufficient."""
    receipt = canonical_references(acceptance["receipt"])
    options = {
        "mode": "apply",
        **{
            key: receipt[key]
            for key in ("baseDigest", "contextDigest", "previewDigest", "patchIds")
        },
    }
    if "postingDigest" in acceptance:
        options["postingDigest"] = canonical_references(
            acceptance["postingDigest"], "postingDigest"
        )
    args = canonical_references(proposal_arguments)
    replay = select_patches(args, options, make_patches(args))
    return (
        replay["status"] == "applied"
        and replay["copyText"] == current_text
        and replay["receipt"] == receipt
    )
