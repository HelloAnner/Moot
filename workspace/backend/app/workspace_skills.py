# -*- coding: utf-8 -*-
"""Helpers for workspace-local skills."""

import hashlib
import re
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    FileRecord,
    WorkspaceSkill,
    WorkspaceSkillVersion,
)
from app.storage import get_file_store


_SLUG_RE = re.compile(r"[^a-z0-9-]+")


def slugify(value: str, fallback: str = "skill") -> str:
    value = _SLUG_RE.sub("-", (value or "").strip().lower().replace("_", "-"))
    value = re.sub(r"-+", "-", value).strip("-")
    return (value[:64] or fallback)


def markdown_frontmatter(text: str) -> dict:
    """Parse the small frontmatter subset needed by the MVP without YAML deps."""
    if not text.startswith("---"):
        return {}
    end = text.find("\n---", 3)
    if end < 0:
        return {}
    out = {}
    for line in text[3:end].splitlines():
        if ":" not in line:
            continue
        key, value = line.split(":", 1)
        key = key.strip()
        if key in {"name", "description"}:
            out[key] = value.strip().strip("'\"")
    return out


def create_workspace_version(
    db: Session,
    skill: WorkspaceSkill,
    file_record: FileRecord,
    data: bytes,
    package_type: str,
    created_by: str,
    changelog: str = "",
) -> WorkspaceSkillVersion:
    last_seq = db.execute(
        select(WorkspaceSkillVersion.version_seq)
        .where(WorkspaceSkillVersion.workspace_skill_id == skill.id)
        .order_by(WorkspaceSkillVersion.version_seq.desc())
        .limit(1)
    ).scalar_one_or_none() or 0
    seq = last_seq + 1
    fm = {}
    if package_type == "md":
        try:
            fm = markdown_frontmatter(data.decode("utf-8"))
        except UnicodeDecodeError:
            fm = {}
    version = WorkspaceSkillVersion(
        workspace_skill_id=skill.id,
        version_seq=seq,
        version=f"{seq}.0.0",
        file_id=file_record.id,
        package_type=package_type,
        content_sha256=hashlib.sha256(data).hexdigest(),
        frontmatter=fm,
        changelog=changelog,
        created_by=created_by,
    )
    db.add(version)
    db.flush()
    skill.latest_version_id = version.id
    skill.updated_at = datetime.now(timezone.utc)
    return version


def materialize_legacy_workspace_skills(db: Session, workspace) -> list[WorkspaceSkill]:
    """Lazily convert JSONB custom skills once their backing bytes are readable."""
    existing = db.execute(
        select(WorkspaceSkill).where(
            WorkspaceSkill.workspace_id == workspace.id,
            WorkspaceSkill.status == "active",
        )
    ).scalars().all()
    by_slug = {s.slug: s for s in existing}
    legacy = dict((workspace.settings or {}).get("custom_skills") or {})
    store = get_file_store()
    for legacy_slug, entry in legacy.items():
        # Workspace skill ids already passed the custom-skill safety validator;
        # preserve dots/underscores so install status keys remain stable. Only
        # public Registry URL slugs are normalized with slugify().
        slug = (entry.get("id") or legacy_slug).strip()
        if slug in by_slug:
            continue
        file_record = db.get(FileRecord, entry.get("file_id"))
        if not file_record or file_record.workspace_id != workspace.id or file_record.status != "active":
            continue
        try:
            data = store.read(file_record.storage_key)
        except (FileNotFoundError, OSError):
            continue
        skill = WorkspaceSkill(
            workspace_id=workspace.id,
            slug=slug,
            name=entry.get("name") or slug,
            summary=entry.get("description") or "",
            category="custom",
            tags=entry.get("tags") or [],
            created_by=entry.get("author") or file_record.uploaded_by,
        )
        db.add(skill)
        db.flush()
        create_workspace_version(
            db, skill, file_record, data,
            entry.get("package_type") or "md",
            file_record.uploaded_by,
            "Imported from legacy custom skill",
        )
        by_slug[slug] = skill
    # The caller owns the transaction. This helper is used in the middle of
    # install/publish requests, so committing here could persist unrelated
    # caller state before the request has succeeded.
    db.flush()
    return list(by_slug.values())


# A repeat signal from the same origin inside this window is ignored, so an
# install/uninstall loop cannot pump a score. It is >= the longest ranking
# window, which makes each origin worth at most one point on any board. The
# origin is the installing workspace, not the agent: agents are cheap to add,
# so per-agent dedup would let one workspace mint points by joining agents.
RANKING_DEDUP_DAYS = 30
RANKING_WINDOWS = {7, 30}
