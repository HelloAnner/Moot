"""Read lifecycle markers on connector status messages."""

import re


_TOOL_CALL_MARKER_RE = re.compile(
    r"^(?:[A-Za-z_][\w\-]*\s*›|\*\*(?:Using tool|Running|Editing|Thinking):\*\*"
    r"|thinking\.{3}?$|Compacting conversation|processing queued message"
    r"|message queued)",
    re.IGNORECASE,
)


def is_intermediate_step(content: str) -> bool:
    return bool(_TOOL_CALL_MARKER_RE.match(content.lstrip()))


COMPLETED_STATUS_KINDS = frozenset({"completed", "complete", "succeeded", "success", "finished"})
FAILED_STATUS_KINDS = frozenset({"failed", "error", "errored", "cancelled", "canceled"})


def structured_status_kind(event: dict) -> str:
    """Read the explicit lifecycle marker, '' when the producer sent none."""
    for container in (event.get("payload"), event.get("metadata")):
        if isinstance(container, dict):
            kind = container.get("status_kind")
            if kind:
                return str(kind).strip().lower()
    return ""
