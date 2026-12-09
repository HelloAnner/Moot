"""Workspace inbox notifications."""

from app.models import NotificationRecord


def notify(
    db,
    workspace_id: str,
    *,
    source: str,
    title: str,
    message: str,
    priority: str = "normal",
    channel_name: str | None = None,
    thread_id: str | None = None,
    link_url: str | None = None,
    recipient_email: str | None = None,
    kind: str | None = None,
    action_ref: str | None = None,
) -> NotificationRecord:
    """File an inbox notification in the caller's transaction."""
    record = NotificationRecord(
        workspace_id=str(workspace_id),
        created_by=source,
        title=title,
        message=message,
        priority=priority or "normal",
        channel_name=channel_name,
        thread_id=thread_id,
        link_url=link_url,
        recipient_email=(recipient_email or "").strip().lower() or None,
        kind=kind,
        action_ref=action_ref,
    )
    db.add(record)
    db.flush()
    return record
