# -*- coding: utf-8 -*-
"""Moot Hub — Subject + Dedicated Router + Member Agent Sovereignty + Decision Inbox.

Implements the dual-channel collaboration model:
  - Humans converse cleanly inside a Subject (backed by a real Channel with
    isolated human-only chat flow and a Subject Announcement / Workflow Guide).
  - Each Subject is bound to one dedicated Router type (All-Hands, PR Review,
    Contract Sync, Incident Triage, General Dispatch) with its own stages and
    workflow specification.
  - Invitations strictly target humans (registered teammates or precise invite
    links). Every member autonomously binds and governs their own local agent.
  - Router dispatches isolated task envelopes to bound local agents via the
    existing connector pipeline and delivers structured Decision Forms to each
    human's Decision Inbox (pending / in_flight / archived).
"""

from __future__ import annotations

import logging
import re
import secrets
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, Header, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import config
from app.database import engine, get_db
from app.models import (
    ApprovalRequest,
    Channel,
    ChannelHumanMember,
    MootInboxItem,
    MootSubject,
    MootSubjectMember,
    User,
    WorkspaceCollaborator,
    WorkspaceMember,
    WorkspaceMembership,
)
from app.response import ResponseCode, json_response, success_response
from app.routers.network import (
    _emit_event_blocking,
    agent_runtime_fields,
    effective_agent_status,
    runtime_status_by_node,
)
from app.routers.sharing import _Ctx, _load, _norm, _valid_email
from openagents.core.onm_events import Event

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/v1/moot", tags=["moot-hub"])

ALL_HANDS_CHANNEL = "moot-all-hands"

RouterType = Literal["all_hands", "pr_review", "contract_sync", "incident_triage", "general"]
AgentPolicy = Literal["confirm_before_act", "analyze_only", "human_only"]

ROUTER_CATALOG: Dict[str, Dict[str, Any]] = {
    "all_hands": {
        "id": "all_hands",
        "name": "全员大厅",
        "short": "全员",
        "goal": "全员默认入口与产品使用指导",
        "stages": [
            {"id": "align", "label": "公告"},
        ],
        "default_announcement": (
            "欢迎来到 Moot。\n\n"
            "1. 左侧「收件箱」只承接三类状态：待处理、流转中、已归档。\n"
            "2. 点击左上角「+」新建业务主题，选择对应 Router，只邀请协作成员（人）。\n"
            "3. 受邀成员在收件箱接受邀请，并自主决定挂载哪台本机的 Coding Agent。\n"
            "4. 主题内人与人轻交流，@Router 或点触发条由 Router 后台隔离派发给各方本机 Agent，最终只将精简结论表单投递回各自收件箱确认执行。"
        ),
    },
    "pr_review": {
        "id": "pr_review",
        "name": "PR 评审",
        "short": "PR 评审",
        "goal": "独立并行深审 · 去重收敛 · 本机实名发评 · 路由修复",
        "stages": [
            {"id": "align", "label": "对齐"},
            {"id": "dispatching", "label": "独立分析"},
            {"id": "reviewing", "label": "交叉去重"},
            {"id": "decision", "label": "待签发"},
            {"id": "done", "label": "已执行"},
        ],
        "default_announcement": (
            "PR 评审流程说明书\n\n"
            "• 发起人贴出 PR 链接与关注范围，或输入 @Router 启动。\n"
            "• Router 向各成员已挂载的本机 Agent 独立派发隔离任务信封，互不污染上下文。\n"
            "• 交叉去重后，向各自收件箱投递「行内评审勾选单」；勾选确认即由各自本机凭证实名发出评论，并路由回作者本机 Agent 修复。"
        ),
    },
    "contract_sync": {
        "id": "contract_sync",
        "name": "接口联调",
        "short": "接口联调",
        "goal": "采集双端真实定义 · 字段比对 · 契约拍板 · 本机同步",
        "stages": [
            {"id": "align", "label": "对齐"},
            {"id": "dispatching", "label": "采集定义"},
            {"id": "reviewing", "label": "差异比对"},
            {"id": "decision", "label": "契约确认"},
            {"id": "done", "label": "已同步"},
        ],
        "default_announcement": (
            "接口联调流程说明书\n\n"
            "• 在此说明目标接口路径或业务字段诉求，输入 @Router 触发。\n"
            "• Router 分别向后端与前端成员的本机 Agent 提取真实代码契约，自动比对字段、类型与错误码差异。\n"
            "• 收敛出「接口差异确认表」投递至收件箱，双端拍板后由各自本机 Agent 落地代码修改。"
        ),
    },
    "incident_triage": {
        "id": "incident_triage",
        "name": "排障会诊",
        "short": "排障",
        "goal": "定向只读查证 · 证据归因 · 方案审批 · 本机验证",
        "stages": [
            {"id": "align", "label": "现象"},
            {"id": "dispatching", "label": "分头查证"},
            {"id": "reviewing", "label": "根因收敛"},
            {"id": "decision", "label": "方案审批"},
            {"id": "done", "label": "已修复"},
        ],
        "default_announcement": (
            "排障会诊流程说明书\n\n"
            "• 贴出报错堆栈、时间窗或受影响服务，输入 @Router 开始分头查证。\n"
            "• Router 向各成员本机 Agent 派发只读排查信封，避免大群刷屏。\n"
            "• 汇总证据链与根因后，向收件箱投递「修复审批单」，人拍板后再由本机执行变更。"
        ),
    },
    "general": {
        "id": "general",
        "name": "通用协办",
        "short": "协办",
        "goal": "按需隔离派发 · 结论汇总 · 收件箱签发",
        "stages": [
            {"id": "align", "label": "发起"},
            {"id": "dispatching", "label": "隔离派发"},
            {"id": "decision", "label": "待确认"},
            {"id": "done", "label": "已归档"},
        ],
        "default_announcement": (
            "通用协办流程说明书\n\n"
            "• 成员在此对齐目标与边界，挂载各自需要参与的本机 Agent。\n"
            "• 输入 @Router + 任务指令，由 Router 拆解并隔离派发至各方本机 Agent。\n"
            "• 结论统一收敛至个人收件箱，经本人确认后归档或触发本机执行。"
        ),
    },
}

_TABLES_ENSURED = False
_URL_RE = re.compile(r"https?://\S+", re.IGNORECASE)
_AT_ROUTER_RE = re.compile(r"(?:^|\s)@router\b", re.IGNORECASE)


def _ensure_tables(db: Session) -> None:
    global _TABLES_ENSURED
    bind = db.get_bind()
    if _TABLES_ENSURED and bind is engine:
        return
    try:
        MootSubject.__table__.create(bind=bind, checkfirst=True)
        MootSubjectMember.__table__.create(bind=bind, checkfirst=True)
        MootInboxItem.__table__.create(bind=bind, checkfirst=True)
        if bind is engine:
            _TABLES_ENSURED = True
    except Exception as exc:
        logger.warning("moot_hub table auto-create skipped: %s", exc)


def _caller_email(ctx: _Ctx) -> Optional[str]:
    return _norm(ctx.viewer.email)


def _invite_url(workspace_slug: str, token: str) -> str:
    base = (config.FRONTEND_BASE_URL or "").rstrip("/")
    path = f"/{workspace_slug}?join={token}"
    return f"{base}{path}" if base else path


def _workspace_people(db: Session, workspace_id: str) -> Dict[str, str]:
    """Return {email_lower: display_name} for all members/collaborators of a workspace."""
    people: Dict[str, str] = {}
    rows = db.execute(
        select(User.email, User.display_name)
        .join(WorkspaceMembership, WorkspaceMembership.user_id == User.id)
        .where(WorkspaceMembership.workspace_id == workspace_id)
    ).all()
    for email, name in rows:
        e = _norm(email)
        if e:
            people[e] = (name or "").strip() or e.split("@")[0]

    collabs = db.execute(
        select(WorkspaceCollaborator.email, WorkspaceCollaborator.display_name)
        .where(WorkspaceCollaborator.workspace_id == workspace_id)
    ).all()
    for email, name in collabs:
        e = _norm(email)
        if e and e not in people:
            people[e] = (name or "").strip() or e.split("@")[0]
    return people


def _workspace_agents(db: Session, workspace, viewer=None) -> List[Dict[str, Any]]:
    """Return workspace local agents with effective online status and owner."""
    runtime_by_node = runtime_status_by_node(db, workspace)
    rows = db.execute(
        select(WorkspaceMember).where(WorkspaceMember.workspace_id == workspace.id)
    ).scalars().all()
    result: List[Dict[str, Any]] = []
    for member in rows:
        status = effective_agent_status(member)
        rt = agent_runtime_fields(member, runtime_by_node, viewer=viewer)
        if rt.get("runtime_status") == "offline":
            status = "offline"
        result.append({
            "agentName": member.agent_name,
            "displayName": (member.display_name or "").strip() or member.agent_name,
            "agentType": member.agent_type,
            "status": status,
            "ownerEmail": _norm(member.owner_email),
            "workingDir": member.working_dir,
            "model": member.model,
            "nodeName": rt.get("runtime_name"),
        })
    result.sort(key=lambda a: (0 if a["status"] == "online" else 1, a["displayName"].lower()))
    return result


def _ensure_channel(
    db: Session,
    workspace_id: str,
    channel_name: str,
    title: str,
    owner_email: str,
    visibility: str = "private",
) -> Channel:
    ch = db.execute(
        select(Channel).where(
            Channel.workspace_id == workspace_id,
            Channel.name == channel_name,
        )
    ).scalar_one_or_none()
    if ch is None:
        ch = Channel(
            workspace_id=workspace_id,
            name=channel_name,
            title=title,
            title_manually_set=True,
            created_by=f"human:{owner_email}",
            owner_email=owner_email,
            visibility=visibility,
            response_mode="mentions_only",
            status="active",
            last_event_at=int(time.time() * 1000),
        )
        db.add(ch)
        db.flush()
    return ch


def _ensure_channel_human(db: Session, channel_id: str, email: str) -> None:
    existing = db.execute(
        select(ChannelHumanMember).where(
            ChannelHumanMember.channel_id == channel_id,
            ChannelHumanMember.user_email == email,
        )
    ).scalar_one_or_none()
    if existing is None:
        db.add(ChannelHumanMember(channel_id=channel_id, user_email=email))


def _ensure_all_hands(db: Session, ctx: _Ctx, me: str) -> MootSubject:
    """Guarantee the workspace has one default All-Hands subject and `me` is joined."""
    subject = db.execute(
        select(MootSubject).where(
            MootSubject.workspace_id == ctx.workspace.id,
            MootSubject.is_all_hands == True,  # noqa: E712
        )
    ).scalar_one_or_none()

    if subject is None:
        creator = _norm(ctx.workspace.creator_email) or me
        ch = _ensure_channel(
            db,
            ctx.wid,
            ALL_HANDS_CHANNEL,
            "全员大厅",
            creator,
            visibility="public",
        )
        subject = MootSubject(
            workspace_id=ctx.workspace.id,
            channel_name=ch.name,
            title="全员大厅",
            router_type="all_hands",
            stage="align",
            announcement=ROUTER_CATALOG["all_hands"]["default_announcement"],
            is_all_hands=True,
            invite_token=secrets.token_urlsafe(18),
            created_by=creator,
        )
        db.add(subject)
        db.flush()
    else:
        ch = _ensure_channel(
            db,
            ctx.wid,
            subject.channel_name,
            subject.title,
            subject.created_by,
            visibility="public",
        )

    # Auto-join the signed-in human member into All-Hands.
    member = db.execute(
        select(MootSubjectMember).where(
            MootSubjectMember.subject_id == subject.id,
            MootSubjectMember.user_email == me,
        )
    ).scalar_one_or_none()
    if member is None:
        db.add(
            MootSubjectMember(
                subject_id=subject.id,
                user_email=me,
                status="joined",
                invited_by=subject.created_by,
                agent_policy="confirm_before_act",
                joined_at=datetime.now(timezone.utc),
            )
        )
    elif member.status != "joined":
        member.status = "joined"
        member.joined_at = member.joined_at or datetime.now(timezone.utc)

    _ensure_channel_human(db, ch.id, me)
    return subject


def _emit_room_message(
    db: Session,
    ctx: _Ctx,
    channel_name: str,
    source: str,
    content: str,
    metadata: Optional[Dict[str, Any]] = None,
) -> None:
    """Persist a message into the Subject's channel with zero auto-agent wakeups."""
    meta = dict(metadata or {})
    meta.setdefault("target_agents", ["__no_response__"])
    ev = Event(
        type="workspace.message.posted",
        source=source,
        target=f"channel/{channel_name}",
        payload={"content": content, "message_type": "chat"},
        metadata=meta,
        visibility="channel",
    )
    _emit_event_blocking(ev, ctx.workspace, db, token=ctx.workspace.password_hash)


def _emit_isolated_envelope(
    db: Session,
    ctx: _Ctx,
    owner_email: str,
    agent_name: str,
    envelope: Dict[str, Any],
) -> None:
    """Dispatch an isolated structured task envelope directly to a member's local agent.

    Uses the agent's private DM channel with its owner so the Subject's human
    discussion history is never leaked or dumped into the local coding agent.
    """
    owner_addr = f"human:{owner_email}"
    agent_addr = f"openagents:{agent_name}"
    prompt_lines = [
        f"[Moot Router · {envelope['router_name']}]",
        f"Subject: {envelope['subject_title']}",
        f"Task: {envelope['instruction']}",
    ]
    if envelope.get("references"):
        prompt_lines.append("References: " + ", ".join(envelope["references"]))
    prompt_lines.append(f"Policy: {envelope['policy']}")
    prompt_lines.append("Return concise structured findings (file:line + risk + recommendation).")

    ev = Event(
        type="workspace.message.posted",
        source=owner_addr,
        target=agent_addr,
        payload={
            "content": "\n".join(prompt_lines),
            "message_type": "chat",
        },
        metadata={
            "target_agents": [agent_name],
            "moot_envelope": envelope,
            "moot_subject_channel": envelope["channel_name"],
            "moot_inbox_item_id": envelope.get("inbox_item_id"),
        },
        visibility="direct",
    )
    _emit_event_blocking(ev, ctx.workspace, db, token=ctx.workspace.password_hash)


def _serialize_subject(
    subject: MootSubject,
    members: List[MootSubjectMember],
    people: Dict[str, str],
    agents_by_name: Dict[str, Dict[str, Any]],
    workspace_slug: str,
    me: str,
) -> Dict[str, Any]:
    router_meta = ROUTER_CATALOG.get(subject.router_type, ROUTER_CATALOG["general"])
    member_rows = []
    my_binding = None
    for m in members:
        agent_info = agents_by_name.get(m.bound_agent_name) if m.bound_agent_name else None
        row = {
            "email": m.user_email,
            "displayName": people.get(m.user_email, m.user_email.split("@")[0]),
            "status": m.status,
            "boundAgentName": m.bound_agent_name,
            "boundAgentLabel": agent_info["displayName"] if agent_info else m.bound_agent_name,
            "boundAgentStatus": agent_info["status"] if agent_info else ("offline" if m.bound_agent_name else None),
            "agentPolicy": m.agent_policy,
        }
        member_rows.append(row)
        if m.user_email == me:
            my_binding = row

    return {
        "id": str(subject.id),
        "channelName": subject.channel_name,
        "title": subject.title,
        "routerType": subject.router_type,
        "routerName": router_meta["name"],
        "routerShort": router_meta["short"],
        "stages": router_meta["stages"],
        "stage": subject.stage,
        "announcement": subject.announcement or router_meta["default_announcement"],
        "isAllHands": bool(subject.is_all_hands),
        "inviteToken": subject.invite_token,
        "inviteUrl": _invite_url(workspace_slug, subject.invite_token),
        "createdBy": subject.created_by,
        "createdByName": people.get(subject.created_by, subject.created_by.split("@")[0]),
        "createdAt": subject.created_at.isoformat() if subject.created_at else None,
        "updatedAt": subject.updated_at.isoformat() if subject.updated_at else None,
        "members": member_rows,
        "myBinding": my_binding,
    }


def _serialize_inbox(item: MootInboxItem, people: Dict[str, str]) -> Dict[str, Any]:
    router_meta = ROUTER_CATALOG.get(item.router_type, ROUTER_CATALOG["general"])
    return {
        "id": str(item.id),
        "subjectId": str(item.subject_id) if item.subject_id else None,
        "channelName": item.channel_name,
        "kind": item.kind,
        "status": item.status,
        "routerType": item.router_type,
        "routerName": router_meta["name"],
        "routerShort": router_meta["short"],
        "title": item.title,
        "summary": item.summary,
        "payload": item.payload or {},
        "createdBy": item.created_by,
        "createdByName": people.get(item.created_by, item.created_by.split("@")[0]),
        "createdAt": item.created_at.isoformat() if item.created_at else None,
        "resolvedAt": item.resolved_at.isoformat() if item.resolved_at else None,
    }


def _build_bootstrap(db: Session, ctx: _Ctx, me: str) -> Dict[str, Any]:
    _ensure_tables(db)
    _ensure_all_hands(db, ctx, me)
    db.commit()

    people = _workspace_people(db, ctx.wid)
    all_agents = _workspace_agents(db, ctx.workspace, ctx.viewer)
    agents_by_name = {a["agentName"]: a for a in all_agents}
    # A member can bind their own agents (or unowned standalone workspace agents).
    my_agents = [
        a for a in all_agents
        if not a["ownerEmail"] or a["ownerEmail"] == me
    ]

    # Subjects this human has joined.
    my_memberships = db.execute(
        select(MootSubjectMember).where(
            MootSubjectMember.user_email == me,
            MootSubjectMember.status == "joined",
        )
    ).scalars().all()
    joined_ids = [m.subject_id for m in my_memberships]

    subjects_raw = []
    if joined_ids:
        subjects_raw = db.execute(
            select(MootSubject).where(
                MootSubject.workspace_id == ctx.workspace.id,
                MootSubject.id.in_(joined_ids),
            )
        ).scalars().all()
    subjects_raw.sort(key=lambda s: (0 if s.is_all_hands else 1, -(s.updated_at.timestamp() if s.updated_at else 0)))

    members_by_subject: Dict[str, List[MootSubjectMember]] = {}
    if subjects_raw:
        all_sub_members = db.execute(
            select(MootSubjectMember).where(
                MootSubjectMember.subject_id.in_([s.id for s in subjects_raw])
            )
        ).scalars().all()
        for sm in all_sub_members:
            members_by_subject.setdefault(str(sm.subject_id), []).append(sm)

    subjects = [
        _serialize_subject(
            s,
            members_by_subject.get(str(s.id), []),
            people,
            agents_by_name,
            ctx.workspace.slug or ctx.wid,
            me,
        )
        for s in subjects_raw
    ]

    inbox_rows = db.execute(
        select(MootInboxItem)
        .where(
            MootInboxItem.workspace_id == ctx.workspace.id,
            MootInboxItem.recipient_email == me,
        )
        .order_by(MootInboxItem.updated_at.desc())
        .limit(120)
    ).scalars().all()

    inbox = [_serialize_inbox(item, people) for item in inbox_rows]

    # Project any live native ApprovalRequests targeting this person into pending Inbox
    # so connector-triggered local approvals land cleanly inside the same Decision Inbox.
    existing_approval_ids = {
        str((item.payload or {}).get("approval_id"))
        for item in inbox_rows
        if (item.payload or {}).get("approval_id")
    }
    native_approvals = db.execute(
        select(ApprovalRequest)
        .where(
            ApprovalRequest.workspace_id == ctx.workspace.id,
            ApprovalRequest.status == "pending",
        )
        .order_by(ApprovalRequest.created_at.desc())
        .limit(30)
    ).scalars().all()
    for ap in native_approvals:
        if str(ap.id) in existing_approval_ids:
            continue
        assignee = _norm(ap.assignee_email)
        if assignee and assignee != me:
            continue
        inbox.insert(0, {
            "id": f"approval:{ap.id}",
            "subjectId": None,
            "channelName": ap.channel_name,
            "kind": "decision_form",
            "status": "pending",
            "routerType": "general",
            "routerName": "本地执行确认",
            "routerShort": "审批",
            "title": ap.action or "待确认本机执行",
            "summary": ap.details or f"来自 {ap.agent_name} 的外部动作确认请求",
            "payload": {
                "approval_id": str(ap.id),
                "agent_name": ap.agent_name,
                "risk": ap.risk or "medium",
                "stages": ROUTER_CATALOG["general"]["stages"],
                "stage": "decision",
                "items": [
                    {
                        "id": str(ap.id),
                        "title": ap.action or "执行本地确认动作",
                        "anchor": ap.agent_name or "local-agent",
                        "risk": ap.risk or "medium",
                        "summary": (ap.details or ap.action or "")[:240],
                        "detail": ap.details or "",
                        "checked": True,
                    }
                ],
                "traces": [
                    {
                        "agent": ap.agent_name,
                        "owner": people.get(me, me.split("@")[0]),
                        "status": "waiting_approval",
                        "summary": f"请求确认：{ap.action}",
                    }
                ],
            },
            "createdBy": _norm(ap.requester_email) or me,
            "createdByName": people.get(_norm(ap.requester_email) or me, ap.agent_name or "Agent"),
            "createdAt": ap.created_at.isoformat() if ap.created_at else None,
            "resolvedAt": None,
        })

    teammates = [
        {"email": e, "displayName": name}
        for e, name in sorted(people.items(), key=lambda kv: kv[1].lower())
    ]

    return {
        "me": {
            "email": me,
            "displayName": people.get(me, me.split("@")[0]),
            "role": ctx.role or "member",
        },
        "routers": [
            {
                "id": r["id"],
                "name": r["name"],
                "short": r["short"],
                "goal": r["goal"],
                "stages": r["stages"],
                "defaultAnnouncement": r["default_announcement"],
            }
            for k, r in ROUTER_CATALOG.items()
            if k != "all_hands"
        ],
        "subjects": subjects,
        "inbox": inbox,
        "teammates": teammates,
        "myAgents": my_agents,
    }


# ---------------------------------------------------------------------------
# Request schemas
# ---------------------------------------------------------------------------

class CreateSubjectRequest(BaseModel):
    network: str
    title: str = Field(min_length=1, max_length=120)
    router_type: RouterType = "pr_review"
    member_emails: List[str] = Field(default_factory=list)
    announcement: Optional[str] = None
    my_agent_name: Optional[str] = None
    my_agent_policy: AgentPolicy = "confirm_before_act"


class InvitePeopleRequest(BaseModel):
    network: str
    emails: List[str] = Field(default_factory=list)


class RespondInviteRequest(BaseModel):
    network: str
    accept: bool
    bound_agent_name: Optional[str] = None
    agent_policy: AgentPolicy = "confirm_before_act"


class UpdateMyAgentRequest(BaseModel):
    network: str
    bound_agent_name: Optional[str] = None
    agent_policy: AgentPolicy = "confirm_before_act"


class UpdateAnnouncementRequest(BaseModel):
    network: str
    announcement: str = Field(max_length=4000)


class SubjectMessageRequest(BaseModel):
    network: str
    content: str = Field(min_length=1, max_length=8000)


class DispatchRouterRequest(BaseModel):
    network: str
    instruction: str = Field(min_length=1, max_length=4000)
    references: List[str] = Field(default_factory=list)


class DecideInboxRequest(BaseModel):
    network: str
    decision: Literal["approve", "reject"]
    selected_item_ids: List[str] = Field(default_factory=list)
    note: Optional[str] = Field(default=None, max_length=2000)


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@router.get("/bootstrap")
def moot_bootstrap(
    network: str = Query(...),
    db: Session = Depends(get_db),
    x_workspace_token: Optional[str] = Header(None),
    authorization: Optional[str] = Header(None),
):
    ctx, err = _load(db, network, x_workspace_token, authorization)
    if err:
        return err
    me = _caller_email(ctx)
    if not me:
        return json_response(ResponseCode.UNAUTHORIZED, "Sign in required")
    return success_response(_build_bootstrap(db, ctx, me))


@router.post("/subjects")
def create_subject(
    body: CreateSubjectRequest,
    db: Session = Depends(get_db),
    x_workspace_token: Optional[str] = Header(None),
    authorization: Optional[str] = Header(None),
):
    _ensure_tables(db)
    ctx, err = _load(db, body.network, x_workspace_token, authorization)
    if err:
        return err
    me = _caller_email(ctx)
    if not me:
        return json_response(ResponseCode.UNAUTHORIZED, "Sign in required")

    router_type = body.router_type if body.router_type in ROUTER_CATALOG and body.router_type != "all_hands" else "general"
    router_meta = ROUTER_CATALOG[router_type]
    channel_name = f"subject-{uuid.uuid4().hex[:10]}"
    title = body.title.strip()
    announcement = (body.announcement or "").strip() or router_meta["default_announcement"]

    # Validate creator's own local agent binding (never someone else's).
    bound_agent = (body.my_agent_name or "").strip() or None
    if bound_agent:
        all_agents = {a["agentName"]: a for a in _workspace_agents(db, ctx.workspace, ctx.viewer)}
        info = all_agents.get(bound_agent)
        if not info or (info["ownerEmail"] and info["ownerEmail"] != me):
            return json_response(ResponseCode.FORBIDDEN, "You can only bind your own local agent")

    ch = _ensure_channel(db, ctx.wid, channel_name, title, me, visibility="private")
    _ensure_channel_human(db, ch.id, me)

    subject = MootSubject(
        workspace_id=ctx.workspace.id,
        channel_name=channel_name,
        title=title,
        router_type=router_type,
        stage="align",
        announcement=announcement,
        is_all_hands=False,
        invite_token=secrets.token_urlsafe(18),
        created_by=me,
    )
    db.add(subject)
    db.flush()

    now = datetime.now(timezone.utc)
    db.add(
        MootSubjectMember(
            subject_id=subject.id,
            user_email=me,
            status="joined",
            invited_by=me,
            bound_agent_name=bound_agent,
            agent_policy=body.my_agent_policy,
            joined_at=now,
        )
    )

    people = _workspace_people(db, ctx.wid)
    invited_list: List[str] = []
    for raw_email in body.member_emails:
        target = _norm(raw_email)
        if not target or target == me or not _valid_email(target):
            continue
        if target in invited_list:
            continue
        invited_list.append(target)
        db.add(
            MootSubjectMember(
                subject_id=subject.id,
                user_email=target,
                status="invited",
                invited_by=me,
                agent_policy="confirm_before_act",
            )
        )
        db.add(
            MootInboxItem(
                workspace_id=ctx.workspace.id,
                subject_id=subject.id,
                channel_name=channel_name,
                recipient_email=target,
                kind="subject_invite",
                status="pending",
                router_type=router_type,
                title=title,
                summary=f"{people.get(me, me.split('@')[0])} 邀请你加入主题",
                payload={
                    "invite_token": subject.invite_token,
                    "router_goal": router_meta["goal"],
                    "stages": router_meta["stages"],
                    "announcement": announcement,
                },
                created_by=me,
            )
        )

    # Post one concise Router initialization broadcast into the Subject.
    _emit_room_message(
        db,
        ctx,
        channel_name,
        source=f"router:{router_type}",
        content=f"{router_meta['name']} Router 已就位。成员可在此对齐背景，输入 @Router 触发隔离调度。",
        metadata={
            "moot_router": True,
            "router_type": router_type,
            "router_name": router_meta["name"],
            "stage": "align",
        },
    )

    db.commit()
    return success_response({
        "subject": _serialize_subject(
            subject,
            db.execute(select(MootSubjectMember).where(MootSubjectMember.subject_id == subject.id)).scalars().all(),
            people,
            {a["agentName"]: a for a in _workspace_agents(db, ctx.workspace, ctx.viewer)},
            ctx.workspace.slug or ctx.wid,
            me,
        ),
        "invitedCount": len(invited_list),
    })


@router.post("/subjects/{channel_name}/invite")
def invite_people_to_subject(
    channel_name: str,
    body: InvitePeopleRequest,
    db: Session = Depends(get_db),
    x_workspace_token: Optional[str] = Header(None),
    authorization: Optional[str] = Header(None),
):
    _ensure_tables(db)
    ctx, err = _load(db, body.network, x_workspace_token, authorization)
    if err:
        return err
    me = _caller_email(ctx)
    if not me:
        return json_response(ResponseCode.UNAUTHORIZED, "Sign in required")

    subject = db.execute(
        select(MootSubject).where(
            MootSubject.workspace_id == ctx.workspace.id,
            MootSubject.channel_name == channel_name,
        )
    ).scalar_one_or_none()
    if subject is None:
        return json_response(ResponseCode.NOT_FOUND, "Subject not found")

    me_row = db.execute(
        select(MootSubjectMember).where(
            MootSubjectMember.subject_id == subject.id,
            MootSubjectMember.user_email == me,
            MootSubjectMember.status == "joined",
        )
    ).scalar_one_or_none()
    if me_row is None and not ctx.is_admin:
        return json_response(ResponseCode.FORBIDDEN, "Only members may invite people")

    people = _workspace_people(db, ctx.wid)
    router_meta = ROUTER_CATALOG.get(subject.router_type, ROUTER_CATALOG["general"])
    added: List[str] = []
    for raw_email in body.emails:
        target = _norm(raw_email)
        if not target or target == me or not _valid_email(target):
            continue
        existing = db.execute(
            select(MootSubjectMember).where(
                MootSubjectMember.subject_id == subject.id,
                MootSubjectMember.user_email == target,
            )
        ).scalar_one_or_none()
        if existing and existing.status == "joined":
            continue
        if existing is None:
            db.add(
                MootSubjectMember(
                    subject_id=subject.id,
                    user_email=target,
                    status="invited",
                    invited_by=me,
                    agent_policy="confirm_before_act",
                )
            )
        else:
            existing.status = "invited"
            existing.invited_by = me
        db.add(
            MootInboxItem(
                workspace_id=ctx.workspace.id,
                subject_id=subject.id,
                channel_name=subject.channel_name,
                recipient_email=target,
                kind="subject_invite",
                status="pending",
                router_type=subject.router_type,
                title=subject.title,
                summary=f"{people.get(me, me.split('@')[0])} 邀请你加入主题",
                payload={
                    "invite_token": subject.invite_token,
                    "router_goal": router_meta["goal"],
                    "stages": router_meta["stages"],
                    "announcement": subject.announcement,
                },
                created_by=me,
            )
        )
        added.append(target)

    db.commit()
    return success_response({
        "invited": added,
        "inviteUrl": _invite_url(ctx.workspace.slug or ctx.wid, subject.invite_token),
    })


@router.get("/join/{invite_token}")
def preview_subject_invite(
    invite_token: str,
    network: str = Query(...),
    db: Session = Depends(get_db),
    x_workspace_token: Optional[str] = Header(None),
    authorization: Optional[str] = Header(None),
):
    _ensure_tables(db)
    ctx, err = _load(db, network, x_workspace_token, authorization)
    if err:
        return err
    me = _caller_email(ctx)
    if not me:
        return json_response(ResponseCode.UNAUTHORIZED, "Sign in required")

    subject = db.execute(
        select(MootSubject).where(
            MootSubject.workspace_id == ctx.workspace.id,
            MootSubject.invite_token == invite_token,
        )
    ).scalar_one_or_none()
    if subject is None:
        return json_response(ResponseCode.NOT_FOUND, "Invite link is invalid")

    people = _workspace_people(db, ctx.wid)
    members = db.execute(
        select(MootSubjectMember).where(MootSubjectMember.subject_id == subject.id)
    ).scalars().all()
    agents_by_name = {a["agentName"]: a for a in _workspace_agents(db, ctx.workspace, ctx.viewer)}
    return success_response(
        _serialize_subject(subject, members, people, agents_by_name, ctx.workspace.slug or ctx.wid, me)
    )


@router.post("/join/{invite_token}")
def accept_subject_invite_by_token(
    invite_token: str,
    body: RespondInviteRequest,
    db: Session = Depends(get_db),
    x_workspace_token: Optional[str] = Header(None),
    authorization: Optional[str] = Header(None),
):
    _ensure_tables(db)
    ctx, err = _load(db, body.network, x_workspace_token, authorization)
    if err:
        return err
    me = _caller_email(ctx)
    if not me:
        return json_response(ResponseCode.UNAUTHORIZED, "Sign in required")

    subject = db.execute(
        select(MootSubject).where(
            MootSubject.workspace_id == ctx.workspace.id,
            MootSubject.invite_token == invite_token,
        )
    ).scalar_one_or_none()
    if subject is None:
        return json_response(ResponseCode.NOT_FOUND, "Invite link is invalid")

    return _complete_invite_response(db, ctx, subject, me, body, inbox_item=None)


@router.post("/inbox/{item_id}/respond-invite")
def respond_inbox_invite(
    item_id: str,
    body: RespondInviteRequest,
    db: Session = Depends(get_db),
    x_workspace_token: Optional[str] = Header(None),
    authorization: Optional[str] = Header(None),
):
    _ensure_tables(db)
    ctx, err = _load(db, body.network, x_workspace_token, authorization)
    if err:
        return err
    me = _caller_email(ctx)
    if not me:
        return json_response(ResponseCode.UNAUTHORIZED, "Sign in required")

    inbox_item = db.execute(
        select(MootInboxItem).where(
            MootInboxItem.id == item_id,
            MootInboxItem.workspace_id == ctx.workspace.id,
            MootInboxItem.recipient_email == me,
            MootInboxItem.kind == "subject_invite",
        )
    ).scalar_one_or_none()
    if inbox_item is None:
        return json_response(ResponseCode.NOT_FOUND, "Invitation not found")

    subject = db.execute(
        select(MootSubject).where(MootSubject.id == inbox_item.subject_id)
    ).scalar_one_or_none()
    if subject is None:
        return json_response(ResponseCode.NOT_FOUND, "Subject not found")

    return _complete_invite_response(db, ctx, subject, me, body, inbox_item=inbox_item)


def _complete_invite_response(
    db: Session,
    ctx: _Ctx,
    subject: MootSubject,
    me: str,
    body: RespondInviteRequest,
    inbox_item: Optional[MootInboxItem],
):
    now = datetime.now(timezone.utc)
    bound_agent = (body.bound_agent_name or "").strip() or None
    if body.accept and bound_agent:
        all_agents = {a["agentName"]: a for a in _workspace_agents(db, ctx.workspace, ctx.viewer)}
        info = all_agents.get(bound_agent)
        if not info or (info["ownerEmail"] and info["ownerEmail"] != me):
            return json_response(ResponseCode.FORBIDDEN, "You can only bind your own local agent")

    member = db.execute(
        select(MootSubjectMember).where(
            MootSubjectMember.subject_id == subject.id,
            MootSubjectMember.user_email == me,
        )
    ).scalar_one_or_none()

    if body.accept:
        if member is None:
            member = MootSubjectMember(
                subject_id=subject.id,
                user_email=me,
                status="joined",
                invited_by=subject.created_by,
                bound_agent_name=bound_agent,
                agent_policy=body.agent_policy,
                joined_at=now,
            )
            db.add(member)
        else:
            member.status = "joined"
            member.bound_agent_name = bound_agent
            member.agent_policy = body.agent_policy
            member.joined_at = member.joined_at or now
        ch = _ensure_channel(db, ctx.wid, subject.channel_name, subject.title, subject.created_by)
        _ensure_channel_human(db, ch.id, me)
    else:
        if member is not None:
            member.status = "declined"

    # Archive matching pending invite items for this subject + recipient.
    pending_invites = db.execute(
        select(MootInboxItem).where(
            MootInboxItem.workspace_id == ctx.workspace.id,
            MootInboxItem.subject_id == subject.id,
            MootInboxItem.recipient_email == me,
            MootInboxItem.kind == "subject_invite",
            MootInboxItem.status == "pending",
        )
    ).scalars().all()
    for inv in pending_invites:
        inv.status = "archived"
        inv.resolved_at = now
        inv.payload = {**(inv.payload or {}), "accepted": body.accept, "bound_agent_name": bound_agent}
    if inbox_item and inbox_item.status == "pending":
        inbox_item.status = "archived"
        inbox_item.resolved_at = now

    db.commit()
    return success_response({
        "accepted": body.accept,
        "channelName": subject.channel_name,
        "boundAgentName": bound_agent,
    })


@router.put("/subjects/{channel_name}/my-agent")
def update_my_agent_binding(
    channel_name: str,
    body: UpdateMyAgentRequest,
    db: Session = Depends(get_db),
    x_workspace_token: Optional[str] = Header(None),
    authorization: Optional[str] = Header(None),
):
    _ensure_tables(db)
    ctx, err = _load(db, body.network, x_workspace_token, authorization)
    if err:
        return err
    me = _caller_email(ctx)
    if not me:
        return json_response(ResponseCode.UNAUTHORIZED, "Sign in required")

    subject = db.execute(
        select(MootSubject).where(
            MootSubject.workspace_id == ctx.workspace.id,
            MootSubject.channel_name == channel_name,
        )
    ).scalar_one_or_none()
    if subject is None:
        return json_response(ResponseCode.NOT_FOUND, "Subject not found")

    member = db.execute(
        select(MootSubjectMember).where(
            MootSubjectMember.subject_id == subject.id,
            MootSubjectMember.user_email == me,
            MootSubjectMember.status == "joined",
        )
    ).scalar_one_or_none()
    if member is None:
        return json_response(ResponseCode.FORBIDDEN, "Join the subject first")

    bound_agent = (body.bound_agent_name or "").strip() or None
    if bound_agent:
        all_agents = {a["agentName"]: a for a in _workspace_agents(db, ctx.workspace, ctx.viewer)}
        info = all_agents.get(bound_agent)
        if not info or (info["ownerEmail"] and info["ownerEmail"] != me):
            return json_response(ResponseCode.FORBIDDEN, "You can only bind your own local agent")

    member.bound_agent_name = bound_agent
    member.agent_policy = body.agent_policy
    db.commit()
    return success_response({
        "boundAgentName": member.bound_agent_name,
        "agentPolicy": member.agent_policy,
    })


@router.put("/subjects/{channel_name}/announcement")
def update_subject_announcement(
    channel_name: str,
    body: UpdateAnnouncementRequest,
    db: Session = Depends(get_db),
    x_workspace_token: Optional[str] = Header(None),
    authorization: Optional[str] = Header(None),
):
    _ensure_tables(db)
    ctx, err = _load(db, body.network, x_workspace_token, authorization)
    if err:
        return err
    me = _caller_email(ctx)
    if not me:
        return json_response(ResponseCode.UNAUTHORIZED, "Sign in required")

    subject = db.execute(
        select(MootSubject).where(
            MootSubject.workspace_id == ctx.workspace.id,
            MootSubject.channel_name == channel_name,
        )
    ).scalar_one_or_none()
    if subject is None:
        return json_response(ResponseCode.NOT_FOUND, "Subject not found")

    member = db.execute(
        select(MootSubjectMember).where(
            MootSubjectMember.subject_id == subject.id,
            MootSubjectMember.user_email == me,
            MootSubjectMember.status == "joined",
        )
    ).scalar_one_or_none()
    if member is None and not ctx.is_admin:
        return json_response(ResponseCode.FORBIDDEN, "Only members may update the announcement")

    subject.announcement = body.announcement.strip()
    db.commit()
    return success_response({"announcement": subject.announcement})


@router.post("/subjects/{channel_name}/messages")
def post_subject_message(
    channel_name: str,
    body: SubjectMessageRequest,
    db: Session = Depends(get_db),
    x_workspace_token: Optional[str] = Header(None),
    authorization: Optional[str] = Header(None),
):
    """Post a human message into the Subject.

    Local coding agents are strictly insulated from raw human chat. The Subject's
    Router observes in the background:
      - Explicit `@Router` triggers immediate isolated dispatch.
      - Passive signal detection (e.g. a URL in a non-All-Hands Subject) returns
        a lightweight suggestion prompt without silently burning local tokens.
    """
    _ensure_tables(db)
    ctx, err = _load(db, body.network, x_workspace_token, authorization)
    if err:
        return err
    me = _caller_email(ctx)
    if not me:
        return json_response(ResponseCode.UNAUTHORIZED, "Sign in required")

    subject = db.execute(
        select(MootSubject).where(
            MootSubject.workspace_id == ctx.workspace.id,
            MootSubject.channel_name == channel_name,
        )
    ).scalar_one_or_none()
    if subject is None:
        return json_response(ResponseCode.NOT_FOUND, "Subject not found")

    content = body.content.strip()
    _emit_room_message(
        db,
        ctx,
        channel_name,
        source=f"human:{me}",
        content=content,
        metadata={"sender_email": me, "target_agents": ["__no_response__"]},
    )

    dispatched = None
    suggestion = None
    urls = _URL_RE.findall(content)

    if not subject.is_all_hands and _AT_ROUTER_RE.search(content):
        cleaned = _AT_ROUTER_RE.sub("", content).strip() or content
        dispatched = _run_router_dispatch(db, ctx, subject, me, cleaned, urls)
    elif not subject.is_all_hands and urls:
        router_meta = ROUTER_CATALOG.get(subject.router_type, ROUTER_CATALOG["general"])
        suggestion = {
            "routerName": router_meta["name"],
            "instruction": content,
            "references": urls[:4],
            "label": f"检测到链接，由 {router_meta['name']} Router 派发给已挂载的本地 Agent？",
        }

    db.commit()
    return success_response({
        "dispatched": dispatched,
        "suggestion": suggestion,
    })


@router.post("/subjects/{channel_name}/dispatch")
def trigger_router_dispatch(
    channel_name: str,
    body: DispatchRouterRequest,
    db: Session = Depends(get_db),
    x_workspace_token: Optional[str] = Header(None),
    authorization: Optional[str] = Header(None),
):
    _ensure_tables(db)
    ctx, err = _load(db, body.network, x_workspace_token, authorization)
    if err:
        return err
    me = _caller_email(ctx)
    if not me:
        return json_response(ResponseCode.UNAUTHORIZED, "Sign in required")

    subject = db.execute(
        select(MootSubject).where(
            MootSubject.workspace_id == ctx.workspace.id,
            MootSubject.channel_name == channel_name,
        )
    ).scalar_one_or_none()
    if subject is None:
        return json_response(ResponseCode.NOT_FOUND, "Subject not found")

    urls = list(dict.fromkeys([*body.references, *_URL_RE.findall(body.instruction)]))
    result = _run_router_dispatch(db, ctx, subject, me, body.instruction.strip(), urls)
    db.commit()
    return success_response(result)


def _default_form_items(router_type: str, instruction: str, refs: List[str]) -> List[Dict[str, Any]]:
    anchor = refs[0] if refs else "当前主题上下文"
    if router_type == "pr_review":
        return [
            {
                "id": uuid.uuid4().hex[:8],
                "title": "核对关键变更路径与边界条件",
                "anchor": anchor,
                "risk": "high",
                "summary": f"针对「{instruction[:60]}」完成独立分析，待确认后由本机实名发表行内评论。",
                "detail": f"任务指令：{instruction}",
                "checked": True,
            },
            {
                "id": uuid.uuid4().hex[:8],
                "title": "确认是否将已勾选意见路由给作者本机 Agent 自动修复",
                "anchor": "Router 下一跳",
                "risk": "medium",
                "summary": "签发后自动生成隔离修复信封并派发回作者挂载的本机 Agent。",
                "detail": "不会共享群聊闲聊上下文，仅携带本次确认条目。",
                "checked": True,
            },
        ]
    if router_type == "contract_sync":
        return [
            {
                "id": uuid.uuid4().hex[:8],
                "title": "确认前后端接口字段与错误码定稿",
                "anchor": anchor,
                "risk": "medium",
                "summary": f"基于「{instruction[:60]}」完成契约比对，确认后分别同步至双端本机 Agent。",
                "detail": f"联调目标：{instruction}",
                "checked": True,
            },
        ]
    if router_type == "incident_triage":
        return [
            {
                "id": uuid.uuid4().hex[:8],
                "title": "批准只读排查结论并下发修复变更",
                "anchor": anchor,
                "risk": "high",
                "summary": f"针对「{instruction[:60]}」汇总的排查结论与变更方案，待人拍板。",
                "detail": f"排障线索：{instruction}",
                "checked": True,
            },
        ]
    return [
        {
            "id": uuid.uuid4().hex[:8],
            "title": "确认本轮协办结论并触发后续动作",
            "anchor": anchor,
            "risk": "low",
            "summary": instruction[:120],
            "detail": instruction,
            "checked": True,
        },
    ]


def _run_router_dispatch(
    db: Session,
    ctx: _Ctx,
    subject: MootSubject,
    initiator: str,
    instruction: str,
    refs: List[str],
) -> Dict[str, Any]:
    router_meta = ROUTER_CATALOG.get(subject.router_type, ROUTER_CATALOG["general"])
    people = _workspace_people(db, ctx.wid)
    agents_by_name = {a["agentName"]: a for a in _workspace_agents(db, ctx.workspace, ctx.viewer)}

    members = db.execute(
        select(MootSubjectMember).where(
            MootSubjectMember.subject_id == subject.id,
            MootSubjectMember.status == "joined",
        )
    ).scalars().all()

    dispatched_targets: List[Dict[str, Any]] = []
    traces: List[Dict[str, Any]] = []

    for m in members:
        owner_label = people.get(m.user_email, m.user_email.split("@")[0])
        if m.bound_agent_name and m.agent_policy != "human_only":
            agent_info = agents_by_name.get(m.bound_agent_name)
            online = bool(agent_info and agent_info["status"] == "online")
            agent_label = agent_info["displayName"] if agent_info else m.bound_agent_name
            dispatched_targets.append({
                "email": m.user_email,
                "ownerName": owner_label,
                "agentName": m.bound_agent_name,
                "agentLabel": agent_label,
                "online": online,
                "policy": m.agent_policy,
            })
            traces.append({
                "agent": agent_label,
                "owner": owner_label,
                "status": "dispatched" if online else "queued_offline",
                "summary": (
                    f"已通过隔离信封派发任务（策略：{m.agent_policy}）"
                    if online else "本机离线，信封已进入离线信箱等待上线执行"
                ),
            })
        else:
            traces.append({
                "agent": "仅人类参与",
                "owner": owner_label,
                "status": "human_only",
                "summary": "未挂载本机 Agent，直接等待收件箱人工确认",
            })

    subject.stage = "decision" if dispatched_targets else "dispatching"
    subject.updated_at = datetime.now(timezone.utc)

    # Deliver structured Decision Form to every joined member's Decision Inbox
    # (and dispatch isolated envelopes to each member's bound local agent).
    created_item_ids: List[str] = []
    form_items = _default_form_items(subject.router_type, instruction, refs)

    for m in members:
        inbox_item = MootInboxItem(
            workspace_id=ctx.workspace.id,
            subject_id=subject.id,
            channel_name=subject.channel_name,
            recipient_email=m.user_email,
            kind="decision_form",
            status="pending",
            router_type=subject.router_type,
            title=subject.title,
            summary=instruction[:140],
            payload={
                "instruction": instruction,
                "references": refs,
                "stages": router_meta["stages"],
                "stage": "decision",
                "items": form_items,
                "traces": traces,
                "bound_agent_name": m.bound_agent_name,
                "agent_policy": m.agent_policy,
            },
            created_by=initiator,
        )
        db.add(inbox_item)
        db.flush()
        created_item_ids.append(str(inbox_item.id))

        if m.bound_agent_name and m.agent_policy != "human_only":
            _emit_isolated_envelope(
                db,
                ctx,
                owner_email=m.user_email,
                agent_name=m.bound_agent_name,
                envelope={
                    "router_type": subject.router_type,
                    "router_name": router_meta["name"],
                    "subject_title": subject.title,
                    "channel_name": subject.channel_name,
                    "instruction": instruction,
                    "references": refs,
                    "policy": m.agent_policy,
                    "inbox_item_id": str(inbox_item.id),
                },
            )

    # Post one concise Router broadcast into the human Subject discussion.
    if dispatched_targets:
        roster_text = " · ".join(
            f"{t['ownerName']} ({t['agentLabel']})" for t in dispatched_targets
        )
        broadcast = f"已按「{router_meta['name']}」流程隔离派发至 {roster_text}，并已向收件箱投递结论确认表单。"
    else:
        broadcast = f"已按「{router_meta['name']}」流程生成结论确认表单并投递至成员收件箱（当前暂无已挂载本机 Agent）。"

    _emit_room_message(
        db,
        ctx,
        subject.channel_name,
        source=f"router:{subject.router_type}",
        content=broadcast,
        metadata={
            "moot_router": True,
            "router_type": subject.router_type,
            "router_name": router_meta["name"],
            "stage": subject.stage,
            "targets": dispatched_targets,
            "inbox_item_ids": created_item_ids,
        },
    )

    return {
        "stage": subject.stage,
        "dispatched": dispatched_targets,
        "inboxItemIds": created_item_ids,
    }


@router.post("/inbox/{item_id}/decide")
def decide_inbox_form(
    item_id: str,
    body: DecideInboxRequest,
    db: Session = Depends(get_db),
    x_workspace_token: Optional[str] = Header(None),
    authorization: Optional[str] = Header(None),
):
    _ensure_tables(db)
    ctx, err = _load(db, body.network, x_workspace_token, authorization)
    if err:
        return err
    me = _caller_email(ctx)
    if not me:
        return json_response(ResponseCode.UNAUTHORIZED, "Sign in required")

    # Handle projected native ApprovalRequest directly.
    if item_id.startswith("approval:"):
        ap_id = item_id.split("approval:", 1)[1]
        ap = db.execute(
            select(ApprovalRequest).where(
                ApprovalRequest.id == ap_id,
                ApprovalRequest.workspace_id == ctx.workspace.id,
            )
        ).scalar_one_or_none()
        if ap is None:
            return json_response(ResponseCode.NOT_FOUND, "Approval not found")
        ap.status = "approved" if body.decision == "approve" else "rejected"
        ap.resolved_by = me
        ap.resolved_at = datetime.now(timezone.utc)
        if body.note:
            ap.note = body.note.strip()
        db.commit()
        return success_response({"status": "archived", "decision": body.decision})

    inbox_item = db.execute(
        select(MootInboxItem).where(
            MootInboxItem.id == item_id,
            MootInboxItem.workspace_id == ctx.workspace.id,
            MootInboxItem.recipient_email == me,
        )
    ).scalar_one_or_none()
    if inbox_item is None:
        return json_response(ResponseCode.NOT_FOUND, "Inbox item not found")

    now = datetime.now(timezone.utc)
    payload = dict(inbox_item.payload or {})
    selected_set = set(body.selected_item_ids)
    items = payload.get("items") or []
    selected_titles = []
    for entry in items:
        if isinstance(entry, dict):
            checked = (entry.get("id") in selected_set) if selected_set else bool(entry.get("checked"))
            entry["checked"] = checked
            if checked and entry.get("title"):
                selected_titles.append(str(entry["title"]))

    payload["items"] = items
    payload["decision"] = body.decision
    payload["decision_note"] = (body.note or "").strip()
    payload["stage"] = "done" if body.decision == "approve" else "align"

    inbox_item.payload = payload
    inbox_item.status = "archived"
    inbox_item.resolved_at = now

    people = _workspace_people(db, ctx.wid)
    me_label = people.get(me, me.split("@")[0])

    if inbox_item.subject_id:
        subject = db.execute(
            select(MootSubject).where(MootSubject.id == inbox_item.subject_id)
        ).scalar_one_or_none()
        if subject is not None:
            router_meta = ROUTER_CATALOG.get(subject.router_type, ROUTER_CATALOG["general"])
            if body.decision == "approve":
                subject.stage = "done"
                # If the user bound their own local agent, dispatch the confirmed execution command locally.
                my_member = db.execute(
                    select(MootSubjectMember).where(
                        MootSubjectMember.subject_id == subject.id,
                        MootSubjectMember.user_email == me,
                    )
                ).scalar_one_or_none()
                if my_member and my_member.bound_agent_name and my_member.agent_policy == "confirm_before_act":
                    _emit_isolated_envelope(
                        db,
                        ctx,
                        owner_email=me,
                        agent_name=my_member.bound_agent_name,
                        envelope={
                            "router_type": subject.router_type,
                            "router_name": router_meta["name"],
                            "subject_title": subject.title,
                            "channel_name": subject.channel_name,
                            "instruction": (
                                f"Confirmed by {me_label}. Execute using local credentials: "
                                + "; ".join(selected_titles or [inbox_item.title])
                                + (f" | Note: {body.note.strip()}" if body.note and body.note.strip() else "")
                            ),
                            "references": payload.get("references") or [],
                            "policy": "confirmed_execution",
                            "inbox_item_id": str(inbox_item.id),
                        },
                    )
                msg = f"{me_label} 已签发确认 {len(selected_titles) or 1} 项结论，已下发至本机凭证实名执行并归档。"
            else:
                subject.stage = "align"
                note_part = f"：{body.note.strip()}" if body.note and body.note.strip() else ""
                msg = f"{me_label} 退回了本轮结论表单{note_part}。"

            _emit_room_message(
                db,
                ctx,
                subject.channel_name,
                source=f"router:{subject.router_type}",
                content=msg,
                metadata={
                    "moot_router": True,
                    "router_type": subject.router_type,
                    "router_name": router_meta["name"],
                    "stage": subject.stage,
                },
            )

    db.commit()
    return success_response({
        "id": str(inbox_item.id),
        "status": inbox_item.status,
        "decision": body.decision,
    })
