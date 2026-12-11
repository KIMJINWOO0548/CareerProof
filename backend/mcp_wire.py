"""Lossless MCP formatting for generated SHA-256 references."""

import re

LONG_RUN = re.compile(r"[A-Za-z0-9/]{60,}")
_HASH = re.compile(r"([a-f0-9]{32})-?([a-f0-9]{32})")
_FACT = re.compile(r"f-([a-f0-9]{32})-?([a-f0-9]{32})-([1-9][0-9]*)")
_WIRE_ID = re.compile(r"ref\.([6-9][0-9]|100)\.(.*)", re.DOTALL)
LEGACY_ID_LIMIT = 100


def is_id_field(field):
    return isinstance(field, str) and (field == "id" or field.endswith(("Id", "Ids")))


def _group_id(value):
    groups = "-".join(value[start : start + 32] for start in range(0, len(value), 32))
    # A legacy caller could use any punctuation in an ID. An encoded ID is
    # longer than the historical 100-character limit, so it cannot collide
    # with any valid original spelling (even one beginning "ref.").
    return f"ref.{len(value)}.{groups}".ljust(LEGACY_ID_LIMIT + 1, "~")


def _ungroup_id(value):
    if not LEGACY_ID_LIMIT < len(value) <= 111:
        return value
    match = _WIRE_ID.fullmatch(value)
    if not match:
        return value
    size = int(match[1])
    grouped = match[2][: size + (size - 1) // 32]
    original = "".join(grouped[i : i + 32] for i in range(0, len(grouped), 33))
    if (
        len(original) == size
        and LONG_RUN.search(original)
        and _group_id(original) == value
    ):
        return original
    return value


def _reference(field, value, separator):
    if not isinstance(value, str) or not isinstance(field, str):
        return value
    if field.endswith("Digest") or field == "sourceId":
        match = _HASH.fullmatch(value)
        if match:
            return separator.join(match.groups())
    if field in {
        "id",
        "factId",
        "factIds",
        "citedFactIds",
        "credentialFactIds",
        "sourceExcludedFactIds",
    }:
        match = _FACT.fullmatch(value)
        if match:
            return f"f-{match[1]}{separator}{match[2]}-{match[3]}"
    return value


def public_reference(field, value):
    result = _reference(field, value, "-")
    if (
        is_id_field(field)
        and LONG_RUN.search(result)
        and len(result) <= LEGACY_ID_LIMIT
    ):
        return _group_id(result)
    return result


def canonical_references(value, field=None):
    """Keep old selection digests valid for old, new and mixed wire encodings."""
    if isinstance(value, dict):
        return {key: canonical_references(item, key) for key, item in value.items()}
    if isinstance(value, list):
        return [canonical_references(item, field) for item in value]
    if isinstance(value, str) and is_id_field(field):
        value = _ungroup_id(value)
    return _reference(field, value, "")
