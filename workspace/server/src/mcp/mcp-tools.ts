import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  ArchitectureDomain,
  ArchitectureEdge,
  BoardId,
  MailboxLetterKind,
  SpatialFlowEdge,
  SpatialFlowNode,
  TaskMemo,
  TaskStatus,
  UserRecord,
} from "../types.js";
import {
  appendMailboxLetter,
  autoLayoutProjectCanvas,
  deleteDagNodeAndSubtree,
  detectScopeConflicts,
  getDagNodeById,
  getProjectIdBySlug,
  getProjectMeta,
  listMailboxLetters,
  listProjects,
  listTasks,
  loadProjectSnapshot,
  markMailboxLetterRead,
  nextTaskId,
  pickNonOverlappingDropPosition,
  readArchitecture,
  readContracts,
  readTask,
  readTopology,
  recordAuditEvent,
  upsertDagEdge,
  upsertDagNode,
  writeArchitecture,
  writeContracts,
  writeTaskMemo,
} from "../store/project-store.js";
import {
  getDocumentSectionByIdOrSlug,
  getDocumentSummary,
  listDocumentSections,
  listProjectDocumentSummaries,
  searchDocumentSections,
} from "../store/document-store.js";
import { ingestProjectUpload } from "../store/upload-store.js";
import {
  acquireResourceLock,
  isLockConflictError,
  listActiveLocksForUser,
  listActiveProjectLocks,
  normalizeResourceKey,
  releaseResourceLock,
  withExclusiveResourceLock,
  type LockActor,
} from "../store/lock-store.js";
import { namesMatchMember, toPublicUser } from "../store/user-store.js";
import { sanitizeSlug } from "../store/fs-utils.js";
import { L0_DOC_CARD_H, L0_DOC_CARD_W } from "../layout/spatial-layout.js";
import { sseHub } from "../sse/hub.js";
import {
  ackNotificationsForUser,
  listNotificationsForUser,
  mcpPushHub,
  publishMootNotification,
} from "./mcp-push-hub.js";
import {
  enqueuePrEvalRun,
  getEvalRunDetail,
  listNodeEvalOverview,
} from "../store/eval-store.js";
import { fetchBitbucketPrEvalContext } from "../connectors/bitbucket.js";
import {
  runMootChatSync,
  sendMessageToMoot,
  type SpatialFocusContext,
} from "../agent/moot-runtime.js";
import { dispatchDropFileAnalysisJob } from "../agent/drop-file-orchestrator.js";

export interface McpToolResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, any>;
  handler: (user: UserRecord, args: Record<string, any>) => Promise<McpToolResult>;
}

const PROTECTED_CORE_NODES = new Set([
  "node-prd",
  "node-architecture",
  "node-mailbox",
  "node-tasks",
  "node-bitbucket",
]);

const VALID_TASK_STATUSES = new Set<TaskStatus>([
  "backlog",
  "ready",
  "in_progress",
  "review_or_blocked",
  "done",
]);

function okJson(data: unknown): McpToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    isError: false,
  };
}

function errJson(data: unknown): McpToolResult {
  return {
    content: [
      {
        type: "text",
        text: typeof data === "string" ? data : JSON.stringify(data, null, 2),
      },
    ],
    isError: true,
  };
}

function mcpActor(user: UserRecord, leaseToken?: string): LockActor {
  return {
    userId: user.id,
    name: user.name,
    source: "mcp",
    leaseToken: leaseToken?.trim() || undefined,
  };
}

function hasDependencyCycle(tasks: TaskMemo[], candidateId: string, dependsOn: string[]): boolean {
  const adj = new Map<string, string[]>();
  for (const t of tasks) adj.set(t.id, t.depends_on);
  adj.set(candidateId, dependsOn);
  const visited = new Set<string>();
  const stack = [...dependsOn];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === candidateId) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const d of adj.get(cur) || []) stack.push(d);
  }
  return false;
}

function requireSlug(args: Record<string, any>): string {
  const slug = String(args?.projectSlug || args?.slug || "").trim();
  if (!slug) throw new Error("Missing required parameter: projectSlug");
  return slug;
}

function strArray(val: unknown, fallback: string[] = []): string[] {
  if (!Array.isArray(val)) return fallback;
  return val.map((x) => String(x).trim()).filter(Boolean);
}

export const MCP_TOOLS: McpToolDefinition[] = [
  // ======================== 1. Identity & Global Read-Only Perspective ========================
  {
    name: "moot_whoami",
    description:
      "返回当前 MCP Token 绑定的真实成员身份、角色权限、参与的项目清单及本人持有的活跃排他锁。建议配置完 MCP 后第一时间调用以确认连通性与身份。",
    inputSchema: {
      type: "object",
      properties: {},
    },
    handler: async (user) => {
      const [projects, myLocks] = await Promise.all([
        listProjects(),
        listActiveLocksForUser(user.id),
      ]);
      const projectSummaries = projects.map((p) => {
        const matchedMember = p.members.find(
          (m) =>
            m.id === user.memberKey ||
            m.id === user.id ||
            namesMatchMember(m.name, user.name)
        );
        return {
          slug: p.slug,
          name: p.name,
          tagline: p.tagline,
          status: p.status,
          memberCount: p.members.length,
          isMember: Boolean(matchedMember),
          projectDisplayName: matchedMember?.name || user.name,
          projectRole: matchedMember?.role || user.role,
        };
      });

      return okJson({
        user: toPublicUser(user),
        projects: projectSummaries,
        activeLocksHeldByMe: myLocks,
      });
    },
  },

  {
    name: "moot_list_projects",
    description: "列出 Moot 平台上的全部协作项目及其核心指标（领域数、任务数、冲突数、活跃写锁数）。",
    inputSchema: {
      type: "object",
      properties: {},
    },
    handler: async () => {
      const projects = await listProjects();
      const detailed = await Promise.all(
        projects.map(async (p) => {
          const [tasks, arch, locks] = await Promise.all([
            listTasks(p.slug),
            readArchitecture(p.slug),
            listActiveProjectLocks(p.slug),
          ]);
          const conflicts = detectScopeConflicts(tasks);
          const doneCount = tasks.filter((t) => t.status === "done").length;
          return {
            slug: p.slug,
            name: p.name,
            tagline: p.tagline,
            status: p.status,
            techStack: p.techStack,
            memberCount: p.members.length,
            domainCount: arch.domains.length,
            taskCount: tasks.length,
            doneTaskCount: doneCount,
            conflictCount: conflicts.length,
            activeLockCount: locks.length,
            updatedAt: p.updatedAt,
          };
        })
      );
      return okJson({ projects: detailed });
    },
  },

  {
    name: "moot_get_project_overview",
    description:
      "获取指定项目的完整全局视角：L0 拓扑、全部架构领域与依赖、共享契约、全员任务分工与路径冲突、文档清单、当前成员未读信箱以及活跃排他锁。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug（可通过 moot_list_projects 获取）" },
      },
      required: ["projectSlug"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      const snap = await loadProjectSnapshot(slug, user.name);
      if (!snap) return errJson({ error: `项目不存在: ${slug}` });

      const unreadMailbox = snap.mailbox
        .filter((m) => {
          const targeted =
            m.recipient.toLowerCase() === "broadcast" || namesMatchMember(m.recipient, user.name);
          const read = m.readBy.some((r) => namesMatchMember(r, user.name));
          return targeted && !read;
        })
        .slice(0, 20);

      return okJson({
        viewer: toPublicUser(user),
        project: snap.meta,
        topologyL0: {
          version: snap.topology.version,
          summary: snap.topology.summary,
          nodes: snap.topology.nodes.map((n) => ({
            id: n.id,
            type: n.type,
            title: n.title,
            subtitle: n.subtitle,
            status: n.status,
            position: n.position,
            size: n.size,
            documentId: n.documentId,
          })),
          edges: snap.topology.edges,
          childNodeCount: (snap.topology.childNodes || []).length,
        },
        architecture: {
          version: snap.architecture.version,
          summary: snap.architecture.summary,
          domains: snap.architecture.domains.map((d) => ({
            id: d.id,
            name: d.name,
            layer: d.layer,
            owner: d.owner,
            responsibility: d.responsibility,
            code_roots: d.code_roots,
            componentCount: (d.components || []).length,
            components: (d.components || []).map((c) => ({
              id: c.id,
              name: c.name,
              kind: c.kind,
              responsibility: c.responsibility,
              code_paths: c.code_paths,
              supporting_task_ids: c.supporting_task_ids,
            })),
          })),
          edges: snap.architecture.edges,
        },
        contracts: snap.contracts,
        tasksSummary: {
          total: snap.tasks.length,
          byStatus: {
            backlog: snap.tasks.filter((t) => t.status === "backlog").length,
            ready: snap.tasks.filter((t) => t.status === "ready").length,
            in_progress: snap.tasks.filter((t) => t.status === "in_progress").length,
            review_or_blocked: snap.tasks.filter((t) => t.status === "review_or_blocked").length,
            done: snap.tasks.filter((t) => t.status === "done").length,
          },
          conflictCount: snap.conflicts.length,
        },
        tasks: snap.tasks.map((t) => ({
          id: t.id,
          handwritten_summary: t.handwritten_summary,
          assignee: t.assignee,
          status: t.status,
          domain_id: t.domain_id,
          wave: t.wave,
          depends_on: t.depends_on,
          blocks: t.blocks,
          owned_paths: t.owned_paths,
          shared_touchpoints: t.shared_touchpoints,
        })),
        conflicts: snap.conflicts,
        documents: Object.values(snap.documentSummaries || {}).map((d) => ({
          nodeId: d.nodeId,
          id: d.id,
          title: d.title,
          sectionCount: d.sectionCount,
          totalChars: d.totalChars,
          version: d.version,
          summary: d.summary,
        })),
        unreadMailboxCount: snap.unreadCount,
        unreadMailbox,
        activeLocks: snap.activeLocks || [],
      });
    },
  },

  {
    name: "moot_get_dag",
    description:
      "读取指定层级的动态多层级 DAG（节点、坐标、尺寸、状态、边及挂载文档）。parentNodeId 留空表示 L0 根画布，传 'node-architecture' 查 L1 领域拓扑，传 'domain-*' 查 L2 单领域子画布，传 'all' 返回全量多层 DAG。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        parentNodeId: {
          type: "string",
          description: "父节点 ID（留空为 L0 根画布；'node-architecture'；'domain-*'；或 'all'）",
        },
      },
      required: ["projectSlug"],
    },
    handler: async (_user, args) => {
      const slug = requireSlug(args);
      const projectId = await getProjectIdBySlug(slug);
      if (!projectId) return errJson({ error: `项目不存在: ${slug}` });

      const parentNodeId = args?.parentNodeId ? String(args.parentNodeId).trim() : "";
      const [topo, arch, docs] = await Promise.all([
        readTopology(slug),
        readArchitecture(slug),
        listProjectDocumentSummaries(projectId),
      ]);

      if (parentNodeId === "all") {
        return okJson({
          projectSlug: slug,
          scope: "all",
          version: topo.version,
          rootNodes: topo.nodes,
          rootEdges: topo.edges,
          childNodes: topo.childNodes || [],
          childEdges: topo.childEdges || [],
          architectureDomains: arch.domains,
          architectureEdges: arch.edges,
          documents: docs,
        });
      }

      if (!parentNodeId || parentNodeId === "root") {
        return okJson({
          projectSlug: slug,
          scope: "root",
          parentNodeId: null,
          version: topo.version,
          nodes: topo.nodes,
          edges: topo.edges,
          mountedDocuments: topo.nodes
            .filter((n) => docs[n.id])
            .map((n) => ({ nodeId: n.id, document: docs[n.id] })),
        });
      }

      const childNodes = (topo.childNodes || []).filter((n) => n.parentNodeId === parentNodeId);
      const childEdges = (topo.childEdges || []).filter((e) => e.parentNodeId === parentNodeId);
      const domain = arch.domains.find((d) => d.id === parentNodeId);

      return okJson({
        projectSlug: slug,
        scope: parentNodeId === "node-architecture" ? "architecture" : domain ? "domain" : "subcanvas",
        parentNodeId,
        ...(parentNodeId === "node-architecture"
          ? { domains: arch.domains, domainEdges: arch.edges }
          : {}),
        ...(domain
          ? {
              domain: {
                id: domain.id,
                name: domain.name,
                owner: domain.owner,
                components: domain.components || [],
                internal_edges: domain.internal_edges || [],
              },
            }
          : {}),
        nodes: childNodes,
        edges: childEdges,
        mountedDocuments: childNodes
          .filter((n) => docs[n.id])
          .map((n) => ({ nodeId: n.id, document: docs[n.id] })),
      });
    },
  },

  {
    name: "moot_list_tasks",
    description: "按负责人、状态、架构领域或波次查询项目任务列表，并附带代码路径冲突雷达结果。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        assignee: { type: "string", description: "可选：按负责人姓名筛选（支持简称模糊匹配）" },
        status: {
          type: "string",
          enum: ["backlog", "ready", "in_progress", "review_or_blocked", "done"],
        },
        domainId: { type: "string", description: "可选：按架构领域 ID 筛选" },
        wave: { type: "number", description: "可选：按波次筛选" },
      },
      required: ["projectSlug"],
    },
    handler: async (_user, args) => {
      const slug = requireSlug(args);
      const meta = await getProjectMeta(slug);
      if (!meta) return errJson({ error: `项目不存在: ${slug}` });

      const allTasks = await listTasks(slug);
      const conflicts = detectScopeConflicts(allTasks);
      const filtered = allTasks.filter((t) => {
        if (args.assignee && !namesMatchMember(t.assignee, String(args.assignee))) return false;
        if (args.status && t.status !== String(args.status)) return false;
        if (args.domainId && t.domain_id !== String(args.domainId)) return false;
        if (typeof args.wave === "number" && t.wave !== args.wave) return false;
        return true;
      });

      const taskIdSet = new Set(filtered.map((t) => t.id));
      const relevantConflicts = conflicts.filter(
        (c) => taskIdSet.has(c.taskA) || taskIdSet.has(c.taskB)
      );

      return okJson({
        projectSlug: slug,
        total: filtered.length,
        tasks: filtered,
        conflicts: relevantConflicts,
      });
    },
  },

  {
    name: "moot_get_my_tasks",
    description:
      "查询分配给当前 MCP 绑定成员的全部任务及关联代码路径冲突（可指定单个项目，或留空扫描全部项目）。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "可选：指定项目 slug；留空则返回全部项目中本人名下任务" },
        status: {
          type: "string",
          enum: ["backlog", "ready", "in_progress", "review_or_blocked", "done"],
        },
      },
    },
    handler: async (user, args) => {
      const targetSlugs = args?.projectSlug
        ? [String(args.projectSlug).trim()]
        : (await listProjects()).map((p) => p.slug);

      const results: Array<{
        projectSlug: string;
        projectName: string;
        tasks: TaskMemo[];
        conflicts: ReturnType<typeof detectScopeConflicts>;
      }> = [];

      for (const slug of targetSlugs) {
        const meta = await getProjectMeta(slug);
        if (!meta) continue;
        const allTasks = await listTasks(slug);
        const allConflicts = detectScopeConflicts(allTasks);
        const mine = allTasks.filter((t) => {
          if (!namesMatchMember(t.assignee, user.name)) return false;
          if (args?.status && t.status !== String(args.status)) return false;
          return true;
        });
        if (mine.length > 0 || args?.projectSlug) {
          const myIds = new Set(mine.map((t) => t.id));
          results.push({
            projectSlug: slug,
            projectName: meta.name,
            tasks: mine,
            conflicts: allConflicts.filter((c) => myIds.has(c.taskA) || myIds.has(c.taskB)),
          });
        }
      }

      return okJson({
        member: toPublicUser(user),
        projects: results,
        totalMyTasks: results.reduce((sum, r) => sum + r.tasks.length, 0),
      });
    },
  },

  {
    name: "moot_read_document",
    description:
      "读取指定文档节点（默认 node-prd 主 PRD，或任意 doc-* 动态文档节点）的目录大纲、分页章节正文或单章完整内容。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        nodeId: { type: "string", description: "文档节点 ID（默认 'node-prd'）" },
        sectionIdOrSlug: { type: "string", description: "可选：精准读取某一章节 ID、slug 或标题" },
        offset: { type: "number", description: "分页起始章节索引（默认 0）" },
        limit: { type: "number", description: "分页返回章节数（默认 10，最大 50）" },
      },
      required: ["projectSlug"],
    },
    handler: async (_user, args) => {
      const slug = requireSlug(args);
      const projectId = await getProjectIdBySlug(slug);
      if (!projectId) return errJson({ error: `项目不存在: ${slug}` });

      const nodeId = String(args?.nodeId || "node-prd").trim();
      const summary = await getDocumentSummary(projectId, nodeId);
      if (!summary) {
        const allDocs = await listProjectDocumentSummaries(projectId);
        return errJson({
          error: `未找到节点 ${nodeId} 对应的文档`,
          availableNodeIds: Object.keys(allDocs),
        });
      }

      if (args?.sectionIdOrSlug) {
        const sec = await getDocumentSectionByIdOrSlug(
          projectId,
          nodeId,
          String(args.sectionIdOrSlug)
        );
        if (!sec) {
          return errJson({
            error: `未找到章节: ${args.sectionIdOrSlug}`,
            toc: summary.toc.map((t) => ({ slug: t.slug, heading: t.heading })),
          });
        }
        return okJson({ document: summary, section: sec });
      }

      const limit = Math.min(50, Math.max(1, Number(args?.limit || 10)));
      const offset = Math.max(0, Number(args?.offset || 0));
      const page = await listDocumentSections(projectId, nodeId, { offset, limit });
      return okJson({
        document: summary,
        offset,
        limit,
        totalSections: page.total,
        sections: page.sections,
      });
    },
  },

  {
    name: "moot_search_documents",
    description: "在项目文档切片中执行 PostgreSQL 全文检索（可限定单个 nodeId 或跨全项目文档检索）。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        query: { type: "string", description: "检索关键词" },
        nodeId: { type: "string", description: "可选：限定检索某个文档节点 ID" },
        limit: { type: "number", description: "最大命中数（默认 15）" },
      },
      required: ["projectSlug", "query"],
    },
    handler: async (_user, args) => {
      const slug = requireSlug(args);
      const query = String(args?.query || "").trim();
      if (!query) return errJson({ error: "请提供检索关键词 query" });

      const projectId = await getProjectIdBySlug(slug);
      if (!projectId) return errJson({ error: `项目不存在: ${slug}` });

      const limit = Math.min(40, Math.max(1, Number(args?.limit || 15)));
      const allDocs = await listProjectDocumentSummaries(projectId);
      const targetNodeIds = args?.nodeId ? [String(args.nodeId).trim()] : Object.keys(allDocs);

      const hits: Array<{
        nodeId: string;
        documentTitle: string;
        sectionId: string;
        slug: string;
        heading: string;
        snippet: string;
      }> = [];

      for (const nid of targetNodeIds) {
        const docHits = await searchDocumentSections(projectId, nid, query, limit);
        const docTitle = allDocs[nid]?.title || nid;
        for (const h of docHits) {
          hits.push({
            nodeId: nid,
            documentTitle: docTitle,
            sectionId: h.section.id,
            slug: h.section.slug,
            heading: h.section.heading,
            snippet: h.snippet,
          });
        }
      }

      return okJson({
        projectSlug: slug,
        query,
        hitCount: hits.length,
        hits: hits.slice(0, limit),
      });
    },
  },

  {
    name: "moot_list_mailbox",
    description: "查看项目协作信箱，支持筛选仅未读或仅与当前成员相关（含广播）的信件。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        unreadOnly: { type: "boolean", description: "仅返回当前成员未读信件" },
        mineOnly: { type: "boolean", description: "仅返回发给当前成员或 broadcast 的信件" },
        limit: { type: "number", description: "最多返回条数（默认 30）" },
      },
      required: ["projectSlug"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      const meta = await getProjectMeta(slug);
      if (!meta) return errJson({ error: `项目不存在: ${slug}` });

      const letters = await listMailboxLetters(slug);
      const limit = Math.min(100, Math.max(1, Number(args?.limit || 30)));
      const filtered = letters
        .filter((l) => {
          const isMine =
            l.recipient.toLowerCase() === "broadcast" || namesMatchMember(l.recipient, user.name);
          const isRead = l.readBy.some((r) => namesMatchMember(r, user.name));
          if (args?.mineOnly && !isMine) return false;
          if (args?.unreadOnly && (!isMine || isRead)) return false;
          return true;
        })
        .slice(0, limit)
        .map((l) => ({
          ...l,
          isReadByMe: l.readBy.some((r) => namesMatchMember(r, user.name)),
        }));

      return okJson({
        projectSlug: slug,
        viewer: user.name,
        count: filtered.length,
        letters: filtered,
      });
    },
  },

  // ======================== 2. Exclusive-Locked Write & Orchestration Tools ========================
  {
    name: "moot_upsert_task",
    description:
      "创建或更新任务卡（受分布式排他锁保护，自动检测依赖环与代码路径冲突，实名写入审计日志并实时推送 SSE 刷新所有在线协作者看板）。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        taskId: { type: "string", description: "可选：任务编号如 T-001；留空时自动分配新编号" },
        handwrittenSummary: { type: "string", description: "一句话任务摘要" },
        assignee: { type: "string", description: "负责人姓名（默认当前成员）" },
        status: {
          type: "string",
          enum: ["backlog", "ready", "in_progress", "review_or_blocked", "done"],
        },
        domainId: { type: "string", description: "所属架构领域 ID" },
        wave: { type: "number", description: "并行波次（>= 1）" },
        prdRefs: { type: "array", items: { type: "string" } },
        dependsOn: { type: "array", items: { type: "string" } },
        blocks: { type: "array", items: { type: "string" } },
        ownedPaths: { type: "array", items: { type: "string" }, description: "独占修改代码路径" },
        sharedTouchpoints: { type: "array", items: { type: "string" }, description: "共享热点路径" },
        outOfScope: { type: "array", items: { type: "string" }, description: "明确禁改边界" },
        contractRefs: { type: "array", items: { type: "string" } },
        body: { type: "string", description: "Markdown 任务详述与验收标准" },
        leaseToken: { type: "string", description: "可选：若已提前申请排他锁，传入对应 leaseToken" },
      },
      required: ["projectSlug"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      const requestedId = args?.taskId ? String(args.taskId).trim().toUpperCase() : "";
      const lockKey = requestedId
        ? normalizeResourceKey(slug, `task:${requestedId}`)
        : normalizeResourceKey(slug, "tasks");

      return withExclusiveResourceLock(
        lockKey,
        mcpActor(user, args?.leaseToken),
        { reason: requestedId ? `MCP 更新任务 ${requestedId}` : "MCP 创建任务" },
        async () => {
          const meta = await getProjectMeta(slug);
          if (!meta) return errJson({ error: `项目不存在: ${slug}` });

          const allTasks = await listTasks(slug);
          const existing = requestedId ? await readTask(slug, requestedId) : null;
          const id = existing ? existing.id : requestedId || (await nextTaskId(slug));

          const status = (args?.status || existing?.status || "backlog") as TaskStatus;
          if (!VALID_TASK_STATUSES.has(status)) {
            return errJson({ error: `非法任务状态: ${status}` });
          }

          const summary =
            (typeof args?.handwrittenSummary === "string" && args.handwrittenSummary.trim()) ||
            existing?.handwritten_summary ||
            "";
          if (!summary) {
            return errJson({ error: "新建任务必须提供 handwrittenSummary" });
          }

          const dependsOn =
            args?.dependsOn !== undefined ? strArray(args.dependsOn) : existing?.depends_on || [];
          if (hasDependencyCycle(allTasks, id, dependsOn)) {
            return errJson({ error: `任务依赖存在循环：${id} -> [${dependsOn.join(", ")}]` });
          }

          const nextMemo: TaskMemo = {
            id,
            handwritten_summary: summary,
            assignee:
              (typeof args?.assignee === "string" && args.assignee.trim()) ||
              existing?.assignee ||
              user.name,
            status,
            domain_id:
              (typeof args?.domainId === "string" && args.domainId.trim()) ||
              existing?.domain_id ||
              "general",
            wave:
              typeof args?.wave === "number" && Number.isFinite(args.wave) && args.wave >= 1
                ? Math.round(args.wave)
                : existing?.wave || 1,
            prd_refs: args?.prdRefs !== undefined ? strArray(args.prdRefs) : existing?.prd_refs || [],
            depends_on: dependsOn,
            blocks: args?.blocks !== undefined ? strArray(args.blocks) : existing?.blocks || [],
            owned_paths:
              args?.ownedPaths !== undefined ? strArray(args.ownedPaths) : existing?.owned_paths || [],
            shared_touchpoints:
              args?.sharedTouchpoints !== undefined
                ? strArray(args.sharedTouchpoints)
                : existing?.shared_touchpoints || [],
            out_of_scope:
              args?.outOfScope !== undefined ? strArray(args.outOfScope) : existing?.out_of_scope || [],
            contract_refs:
              args?.contractRefs !== undefined
                ? strArray(args.contractRefs)
                : existing?.contract_refs || [],
            body: typeof args?.body === "string" ? args.body : existing?.body || "",
            fileName: `${id}.md`,
            updated_at: new Date().toISOString(),
          };

          const saved = await writeTaskMemo(slug, nextMemo);
          const refreshedTasks = await listTasks(slug);
          const conflicts = detectScopeConflicts(refreshedTasks).filter(
            (c) => c.taskA === saved.id || c.taskB === saved.id
          );

          await recordAuditEvent(slug, {
            actor: user.name,
            tool: "mcp:moot_upsert_task",
            summary: `${existing ? "更新" : "创建"}任务 ${saved.id}「${saved.handwritten_summary}」(${saved.assignee} · ${saved.status})`,
            boardsAffected: ["tasks", "architecture", "topology"],
            changedFiles: [`tasks/${saved.id}.md`],
            beforeSnapshots: {
              [`task:${saved.id}`]: existing ? JSON.stringify(existing) : null,
            },
          });

          sseHub.broadcast(slug, "board_mutated", {
            slug,
            boards: ["tasks", "architecture", "topology"],
            entityIds: [saved.id, saved.domain_id, "node-tasks", "node-architecture"],
            tool: "mcp:moot_upsert_task",
            summary: `${user.name} via MCP ${existing ? "更新" : "创建"}了任务 ${saved.id}`,
            ts: Date.now(),
          });

          void publishMootNotification({
            projectSlug: slug,
            kind: conflicts.length > 0 ? "scope_conflict" : "task_updated",
            severity: conflicts.length > 0 ? "warning" : "info",
            actor: user.name,
            recipient: saved.assignee || "broadcast",
            title: `${existing ? "任务已更新" : "新任务"} · ${saved.id}`,
            summary: `${user.name} ${existing ? "更新" : "创建"}了「${saved.handwritten_summary}」(${saved.status})${
              conflicts.length > 0 ? ` · 发现 ${conflicts.length} 处路径冲突` : ""
            }`,
            resourceUris: [`moot://projects/${slug}/tasks`, `moot://projects/${slug}/overview`],
            entityIds: [saved.id, saved.domain_id],
            payload: { taskId: saved.id, status: saved.status, assignee: saved.assignee, conflictCount: conflicts.length },
          }).catch(() => {});

          return okJson({
            action: existing ? "updated" : "created",
            actor: user.name,
            task: saved,
            conflicts,
          });
        }
      );
    },
  },

  {
    name: "moot_transition_task_status",
    description:
      "流转任务状态（并可选认领/改派负责人，支持追加进度说明），受排他锁保护，自动检测被解锁的下游任务并实时广播 SSE。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        taskId: { type: "string", description: "任务编号如 T-001" },
        status: {
          type: "string",
          enum: ["backlog", "ready", "in_progress", "review_or_blocked", "done"],
        },
        assignee: { type: "string", description: "可选：同时认领或改派负责人" },
        note: { type: "string", description: "可选：状态流转备注（追加到任务正文）" },
        leaseToken: { type: "string", description: "可选：排他锁 leaseToken" },
      },
      required: ["projectSlug", "taskId", "status"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      const taskId = String(args?.taskId || "").trim().toUpperCase();
      const status = String(args?.status || "").trim() as TaskStatus;
      if (!taskId) return errJson({ error: "缺少参数 taskId" });
      if (!VALID_TASK_STATUSES.has(status)) return errJson({ error: `非法状态: ${status}` });

      return withExclusiveResourceLock(
        normalizeResourceKey(slug, `task:${taskId}`),
        mcpActor(user, args?.leaseToken),
        { reason: `MCP 流转任务 ${taskId} -> ${status}` },
        async () => {
          const existing = await readTask(slug, taskId);
          if (!existing) return errJson({ error: `未找到任务 ${taskId}` });

          const note = typeof args?.note === "string" ? args.note.trim() : "";
          const nextBody = note
            ? `${existing.body.trimEnd()}\n\n> [${new Date().toISOString().slice(0, 16)} · ${user.name} via MCP -> \`${status}\`] ${note}`
            : existing.body;

          const updated = await writeTaskMemo(slug, {
            ...existing,
            status,
            assignee:
              typeof args?.assignee === "string" && args.assignee.trim()
                ? args.assignee.trim()
                : existing.assignee,
            body: nextBody,
            updated_at: new Date().toISOString(),
          });

          const allTasks = await listTasks(slug);
          const taskStatusMap = new Map(allTasks.map((t) => [t.id, t.status]));
          const newlyUnblocked =
            status === "done"
              ? allTasks
                  .filter(
                    (t) =>
                      t.depends_on.includes(updated.id) &&
                      t.status === "backlog" &&
                      t.depends_on.every((d) => taskStatusMap.get(d) === "done")
                  )
                  .map((t) => ({ id: t.id, assignee: t.assignee, summary: t.handwritten_summary }))
              : [];

          await recordAuditEvent(slug, {
            actor: user.name,
            tool: "mcp:moot_transition_task_status",
            summary: `流转 ${updated.id}: ${existing.status} → ${updated.status}（${updated.assignee}）`,
            boardsAffected: ["tasks", "architecture", "topology"],
            changedFiles: [`tasks/${updated.id}.md`],
            beforeSnapshots: { [`task:${updated.id}`]: JSON.stringify(existing) },
          });

          sseHub.broadcast(slug, "board_mutated", {
            slug,
            boards: ["tasks", "architecture", "topology"],
            entityIds: [updated.id, updated.domain_id, "node-tasks", "node-architecture"],
            tool: "mcp:moot_transition_task_status",
            summary: `${user.name} 将 ${updated.id} 更新为 ${updated.status}`,
            ts: Date.now(),
          });

          void publishMootNotification({
            projectSlug: slug,
            kind: "task_status_changed",
            severity: "info",
            actor: user.name,
            recipient: updated.assignee || "broadcast",
            title: `${updated.id} 状态变更为 ${updated.status}`,
            summary: `${user.name} 将「${updated.handwritten_summary}」从 ${existing.status} 流转至 ${updated.status}`,
            resourceUris: [`moot://projects/${slug}/tasks`, `moot://projects/${slug}/overview`],
            entityIds: [updated.id, updated.domain_id],
            payload: { taskId: updated.id, previousStatus: existing.status, status: updated.status, assignee: updated.assignee },
          }).catch(() => {});

          // Proactively notify every newly unblocked downstream assignee via mailbox + push!
          for (const unlocked of newlyUnblocked) {
            void appendMailboxLetter(slug, {
              recipient: unlocked.assignee || "broadcast",
              kind: "task_ready",
              title: `前置 ${updated.id} 已完工，${unlocked.id} 可以开工`,
              summary: `${user.name} 已完成前置任务 ${updated.id}，下游任务 ${unlocked.id}「${unlocked.summary}」已解锁。`,
              body: `前置任务 **${updated.id}**（${updated.handwritten_summary}）已由 ${user.name} 标记为 \`done\`，你的任务 **${unlocked.id}**（${unlocked.summary}）全部依赖均已满足，可以开始实现。`,
              relatedTaskIds: [updated.id, unlocked.id],
              relatedDomainIds: [updated.domain_id],
              from: user.name,
            })
              .then((letter) => {
                sseHub.broadcast(slug, "mailbox_delivered", { slug, letter, ts: Date.now() });
                return publishMootNotification({
                  projectSlug: slug,
                  kind: "task_unblocked",
                  severity: "notice",
                  actor: user.name,
                  recipient: unlocked.assignee || "broadcast",
                  title: `任务解锁 · ${unlocked.id} 可开工`,
                  summary: `前置 ${updated.id} 已完成，${unlocked.id}「${unlocked.summary}」已解除阻塞`,
                  resourceUris: [`moot://projects/${slug}/tasks`, `moot://projects/${slug}/mailbox`],
                  entityIds: [unlocked.id, updated.id],
                  payload: { taskId: unlocked.id, unblockedBy: updated.id, letterId: letter.id },
                });
              })
              .catch(() => {});
          }

          return okJson({
            actor: user.name,
            previousStatus: existing.status,
            task: updated,
            newlyUnblockedDownstream: newlyUnblocked,
          });
        }
      );
    },
  },

  {
    name: "moot_upsert_dag_node",
    description:
      "在任意层级画布（L0 根画布、L1 架构、L2 领域子画布等）新增或更新 DAG 节点，受排他锁保护，可选自动运行确定性空间布局落库并推送 SSE。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        id: { type: "string", description: "可选：节点 ID；留空自动生成" },
        type: { type: "string", description: "节点蓝图类型（默认 'document'）" },
        parentNodeId: { type: "string", description: "可选：父节点 ID（留空表示 L0 根画布）" },
        title: { type: "string", description: "节点标题" },
        subtitle: { type: "string", description: "可选：副标题" },
        accent: {
          type: "string",
          enum: ["blue", "emerald", "amber", "violet", "cyan", "slate", "rose"],
        },
        position: {
          type: "object",
          properties: { x: { type: "number" }, y: { type: "number" } },
        },
        size: {
          type: "object",
          properties: { w: { type: "number" }, h: { type: "number" } },
        },
        config: { type: "object", description: "可选：节点配置元信息" },
        autoLayout: { type: "boolean", description: "写入后是否自动执行确定性布局（默认 true）" },
        leaseToken: { type: "string" },
      },
      required: ["projectSlug", "title"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      const parentNodeId = args?.parentNodeId ? String(args.parentNodeId).trim() : null;
      const lockKey = normalizeResourceKey(slug, `dag:${parentNodeId || "root"}`);

      return withExclusiveResourceLock(
        lockKey,
        mcpActor(user, args?.leaseToken),
        { reason: `MCP 更新 DAG 节点 ${args?.id || args?.title}` },
        async () => {
          const meta = await getProjectMeta(slug);
          if (!meta) return errJson({ error: `项目不存在: ${slug}` });

          const topo = await readTopology(slug);
          const requestedId = args?.id ? String(args.id).trim() : "";
          const existing = requestedId ? await getDagNodeById(slug, requestedId) : null;
          const nodeType = String(args?.type || existing?.type || "document").trim();
          const title = String(args?.title || existing?.title || "").trim().slice(0, 48);
          const id =
            existing?.id ||
            requestedId ||
            `${nodeType === "document" ? "doc" : "node"}-${sanitizeSlug(title).slice(0, 22)}-${crypto
              .randomBytes(2)
              .toString("hex")}`;

          const siblingNodes = parentNodeId
            ? (topo.childNodes || []).filter((n) => n.parentNodeId === parentNodeId)
            : topo.nodes;
          const desiredSize = args?.size?.w && args?.size?.h
            ? { w: Math.round(Number(args.size.w)), h: Math.round(Number(args.size.h)) }
            : existing?.size || { w: L0_DOC_CARD_W, h: L0_DOC_CARD_H };

          const position =
            args?.position &&
            typeof args.position.x === "number" &&
            typeof args.position.y === "number"
              ? { x: Math.round(args.position.x), y: Math.round(args.position.y) }
              : existing?.position ||
                pickNonOverlappingDropPosition(siblingNodes, desiredSize, undefined, undefined, id);

          const node: SpatialFlowNode = {
            id,
            type: nodeType,
            parentNodeId: parentNodeId ?? existing?.parentNodeId ?? null,
            title,
            subtitle:
              typeof args?.subtitle === "string"
                ? args.subtitle.trim().slice(0, 60)
                : existing?.subtitle,
            accent: (args?.accent || existing?.accent || "blue") as SpatialFlowNode["accent"],
            position,
            size: desiredSize,
            status: existing?.status || "materialized",
            uploadId: existing?.uploadId ?? null,
            documentId: existing?.documentId ?? null,
            config:
              args?.config && typeof args.config === "object"
                ? { ...(existing?.config || {}), ...args.config }
                : existing?.config || {},
          };

          await upsertDagNode(slug, node);

          let layoutResult = null;
          if (args?.autoLayout !== false) {
            layoutResult = await autoLayoutProjectCanvas(slug, {
              parentNodeId: node.parentNodeId || null,
              force: true,
            });
          }

          const finalNode = (await getDagNodeById(slug, id)) || node;
          await recordAuditEvent(slug, {
            actor: user.name,
            tool: "mcp:moot_upsert_dag_node",
            summary: `${existing ? "更新" : "创建"} DAG 节点「${finalNode.title}」(${finalNode.id})`,
            boardsAffected: ["topology"],
            changedFiles: [`node:${finalNode.id}`],
          });

          sseHub.broadcast(slug, "board_mutated", {
            slug,
            boards: ["topology", "architecture"],
            entityIds: [finalNode.id, ...(finalNode.parentNodeId ? [finalNode.parentNodeId] : [])],
            tool: "mcp:moot_upsert_dag_node",
            summary: `${user.name} via MCP ${existing ? "更新" : "添加"}了节点「${finalNode.title}」`,
            ts: Date.now(),
          });

          return okJson({
            action: existing ? "updated" : "created",
            actor: user.name,
            node: finalNode,
            autoLayoutUpdated: layoutResult?.updatedCount || 0,
          });
        }
      );
    },
  },

  {
    name: "moot_upsert_dag_edge",
    description: "在指定层级画布中新增或更新有向逻辑连线，受排他锁保护并推送 SSE。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        id: { type: "string", description: "可选：连线 ID；留空自动生成" },
        parentNodeId: { type: "string", description: "可选：父节点 ID（留空为 L0 根画布）" },
        from: { type: "string", description: "起点节点 ID" },
        to: { type: "string", description: "终点节点 ID" },
        label: { type: "string", description: "连线关系标签（建议 2~6 字）" },
        kind: {
          type: "string",
          enum: ["flow", "sync", "event", "feedback", "webhook"],
        },
        color: { type: "string" },
        dashed: { type: "boolean" },
        leaseToken: { type: "string" },
      },
      required: ["projectSlug", "from", "to"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      const from = String(args?.from || "").trim();
      const to = String(args?.to || "").trim();
      if (!from || !to) return errJson({ error: "缺少起点 from 或终点 to" });
      if (from === to) return errJson({ error: "不支持自环连线 (from === to)" });

      const parentNodeId = args?.parentNodeId ? String(args.parentNodeId).trim() : null;
      const lockKey = normalizeResourceKey(slug, `dag:${parentNodeId || "root"}`);

      return withExclusiveResourceLock(
        lockKey,
        mcpActor(user, args?.leaseToken),
        { reason: `MCP 更新连线 ${from} -> ${to}` },
        async () => {
          const meta = await getProjectMeta(slug);
          if (!meta) return errJson({ error: `项目不存在: ${slug}` });

          const edge: SpatialFlowEdge = {
            id:
              (args?.id ? String(args.id).trim() : "") ||
              `${parentNodeId ? "subedge" : "edge"}-${from}-${to}`,
            parentNodeId,
            from,
            to,
            label: String(args?.label || "").trim().slice(0, 24),
            kind: (args?.kind || "flow") as SpatialFlowEdge["kind"],
            color: args?.color ? String(args.color) : "#3f76ff",
            dashed: Boolean(args?.dashed),
          };

          await upsertDagEdge(slug, edge);
          await recordAuditEvent(slug, {
            actor: user.name,
            tool: "mcp:moot_upsert_dag_edge",
            summary: `建立连线 ${edge.from} → ${edge.to}${edge.label ? `（${edge.label}）` : ""}`,
            boardsAffected: ["topology"],
            changedFiles: [`edge:${edge.id}`],
          });

          sseHub.broadcast(slug, "board_mutated", {
            slug,
            boards: ["topology", "architecture"],
            entityIds: [edge.from, edge.to],
            tool: "mcp:moot_upsert_dag_edge",
            summary: `${user.name} via MCP 更新了连线 ${edge.from} → ${edge.to}`,
            ts: Date.now(),
          });

          return okJson({ actor: user.name, edge });
        }
      );
    },
  },

  {
    name: "moot_remove_dag_node",
    description: "移除指定的动态 DAG 节点及其子树（核心 L0 产研节点受保护不可删除），受排他锁保护并推送 SSE。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        nodeId: { type: "string", description: "要删除的节点 ID" },
        autoLayout: { type: "boolean", description: "删除后是否重新整理同层布局（默认 true）" },
        leaseToken: { type: "string" },
      },
      required: ["projectSlug", "nodeId"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      const nodeId = String(args?.nodeId || "").trim();
      if (!nodeId) return errJson({ error: "缺少参数 nodeId" });
      if (PROTECTED_CORE_NODES.has(nodeId)) {
        return errJson({ error: `产研全景核心节点 ${nodeId} 受保护不可删除` });
      }

      const existing = await getDagNodeById(slug, nodeId);
      if (!existing) return errJson({ error: `未找到节点 ${nodeId}` });

      const parentNodeId = existing.parentNodeId || null;
      return withExclusiveResourceLock(
        normalizeResourceKey(slug, `dag:${parentNodeId || "root"}`),
        mcpActor(user, args?.leaseToken),
        { reason: `MCP 删除 DAG 节点 ${nodeId}` },
        async () => {
          await deleteDagNodeAndSubtree(slug, nodeId);
          if (args?.autoLayout !== false) {
            await autoLayoutProjectCanvas(slug, { parentNodeId, force: true });
          }

          await recordAuditEvent(slug, {
            actor: user.name,
            tool: "mcp:moot_remove_dag_node",
            summary: `移除 DAG 节点「${existing.title}」(${nodeId})`,
            boardsAffected: ["topology"],
            changedFiles: [`node:${nodeId}`],
          });

          sseHub.broadcast(slug, "board_mutated", {
            slug,
            boards: ["topology", "architecture"],
            entityIds: [nodeId, ...(parentNodeId ? [parentNodeId] : [])],
            tool: "mcp:moot_remove_dag_node",
            summary: `${user.name} via MCP 移除了节点「${existing.title}」`,
            ts: Date.now(),
          });

          return okJson({ ok: true, actor: user.name, deletedNodeId: nodeId });
        }
      );
    },
  },

  {
    name: "moot_auto_layout",
    description:
      "调用确定性空间 DAG 布局算法整理指定层级画布（L0 根画布、L1 架构、L2 领域子画布等）并持久化坐标与广播 SSE。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        parentNodeId: {
          type: "string",
          description: "可选：父节点 ID；留空表示整理 L0 根画布，'node-architecture' 表示 L1，'domain-*' 表示 L2",
        },
        force: { type: "boolean", description: "默认 true" },
        leaseToken: { type: "string" },
      },
      required: ["projectSlug"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      const parentNodeId = args?.parentNodeId ? String(args.parentNodeId).trim() : null;
      const force = args?.force !== false;

      return withExclusiveResourceLock(
        normalizeResourceKey(slug, `dag:${parentNodeId || "root"}`),
        mcpActor(user, args?.leaseToken),
        { reason: `MCP 整理画布布局 (${parentNodeId || "root"})` },
        async () => {
          const meta = await getProjectMeta(slug);
          if (!meta) return errJson({ error: `项目不存在: ${slug}` });

          const result = await autoLayoutProjectCanvas(slug, { parentNodeId, force });
          const boards: BoardId[] =
            result.scope === "architecture" || result.scope === "domain"
              ? ["architecture", "topology"]
              : ["topology"];

          await recordAuditEvent(slug, {
            actor: user.name,
            tool: "mcp:moot_auto_layout",
            summary: `自动整理画布布局（${result.scope} · ${result.updatedCount} 个节点）`,
            boardsAffected: boards,
            changedFiles: [`layout:${parentNodeId || "root"}`],
          });

          sseHub.broadcast(slug, "board_mutated", {
            slug,
            boards,
            entityIds: result.nodes.map((n) => n.id),
            tool: "mcp:moot_auto_layout",
            summary: `${user.name} via MCP 整理了画布布局`,
            ts: Date.now(),
          });

          return okJson({ ok: true, actor: user.name, ...result });
        }
      );
    },
  },

  {
    name: "moot_upload_document",
    description:
      "将本地 AI 编写或收集的 Markdown/文本文档直接提交到 Moot 指定项目或架构领域：自动分层切片存入 PostgreSQL 与 Blob 卷、生成文档节点并排齐布局，可选触发 Moot 理解编排全局 DAG。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        title: { type: "string", description: "文档标题" },
        content: { type: "string", description: "Markdown / 纯文本正文内容" },
        fileName: { type: "string", description: "可选：文件名如 design-spec.md" },
        parentNodeId: { type: "string", description: "可选：挂载的父节点 ID（如 domain-* 或 node-architecture；留空且提供 domainId 时自动归入该域）" },
        domainId: { type: "string", description: "可选：归属架构领域 ID" },
        docCategory: {
          type: "string",
          enum: ["prd", "architecture", "design", "api_spec", "dev_note", "meeting", "reference"],
        },
        summary: { type: "string", description: "可选：一句话摘要" },
        tags: { type: "array", items: { type: "string" } },
        integrateWithMoot: {
          type: "boolean",
          description: "是否异步触发 Moot 深度理解并编排全局 DAG（默认 false，立即落库就绪并排齐）",
        },
        leaseToken: { type: "string" },
      },
      required: ["projectSlug", "title", "content"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      const title = String(args?.title || "").trim();
      const content = String(args?.content || "");
      if (!title || !content.trim()) {
        return errJson({ error: "请提供文档标题 title 与正文 content" });
      }

      const domainId = args?.domainId ? String(args.domainId).trim() : "";
      const parentNodeId = args?.parentNodeId
        ? String(args.parentNodeId).trim()
        : domainId || null;

      return withExclusiveResourceLock(
        normalizeResourceKey(slug, `dag:${parentNodeId || "root"}`),
        mcpActor(user, args?.leaseToken),
        { reason: `MCP 上传文档「${title}」` },
        async () => {
          const meta = await getProjectMeta(slug);
          if (!meta || !meta.id) return errJson({ error: `项目不存在: ${slug}` });

          const arch = await readArchitecture(slug);
          const matchedDomain = domainId
            ? arch.domains.find((d) => d.id === domainId)
            : parentNodeId
            ? arch.domains.find((d) => d.id === parentNodeId)
            : undefined;

          const safeStem = sanitizeSlug(title).slice(0, 26) || "doc";
          const fileName =
            (args?.fileName ? String(args.fileName).trim() : "") || `${safeStem}.md`;
          const nodeId = `doc-${safeStem}-${crypto.randomBytes(2).toString("hex")}`;

          const tmpFile = path.join(os.tmpdir(), `moot-mcp-doc-${Date.now()}-${safeStem}.md`);
          await fs.writeFile(tmpFile, content, "utf-8");
          try {
            const stat = await fs.stat(tmpFile);
            const ingest = await ingestProjectUpload({
              projectId: meta.id,
              slug,
              uploadedBy: user.name,
              tempFilePath: tmpFile,
              originalName: fileName,
              sizeBytes: stat.size,
              scopeNodeId: parentNodeId || "root",
              ingestAsDocumentNodeId: nodeId,
              createFallbackDocument: true,
            });

            const topo = await readTopology(slug);
            const siblings = parentNodeId
              ? (topo.childNodes || []).filter((n) => n.parentNodeId === parentNodeId)
              : topo.nodes;
            const nodeSize = { w: L0_DOC_CARD_W, h: L0_DOC_CARD_H };
            const pos = pickNonOverlappingDropPosition(siblings, nodeSize);
            const integrateWithMoot = Boolean(args?.integrateWithMoot);

            const createdNode: SpatialFlowNode = {
              id: nodeId,
              type: "document",
              parentNodeId,
              title: title.slice(0, 40),
              subtitle: `${ingest.classification.categoryLabel} · ${user.name}`,
              accent: ingest.classification.accent,
              position: pos,
              size: nodeSize,
              status: integrateWithMoot ? "analyzing" : "materialized",
              uploadId: ingest.upload.id,
              documentId: ingest.document?.id || null,
              config: {
                fileName,
                fileExt: ingest.fileExt,
                docCategory: args?.docCategory || ingest.classification.docCategory,
                author: user.name,
                ...(matchedDomain
                  ? { domainId: matchedDomain.id, domainName: matchedDomain.name }
                  : {}),
                summary:
                  (args?.summary ? String(args.summary).trim() : "") ||
                  ingest.document?.summary ||
                  ingest.summaryText.slice(0, 140),
                tags: strArray(args?.tags),
                blobKey: ingest.primaryBlobKey || null,
                analysisStatus: integrateWithMoot ? "analyzing" : "materialized",
              },
            };

            await upsertDagNode(slug, createdNode);

            if (!integrateWithMoot) {
              if (matchedDomain && matchedDomain.components?.[0]) {
                await upsertDagEdge(slug, {
                  id: `subedge-${nodeId}-${matchedDomain.components[0].id}`,
                  parentNodeId: matchedDomain.id,
                  from: nodeId,
                  to: matchedDomain.components[0].id,
                  label: "设计输入",
                  kind: "flow",
                  color: "#3f76ff",
                });
              } else if (!parentNodeId && topo.nodes.some((n) => n.id === "node-prd")) {
                await upsertDagEdge(slug, {
                  id: `edge-${nodeId}-node-prd`,
                  parentNodeId: null,
                  from: nodeId,
                  to: "node-prd",
                  label: "需求补充",
                  kind: "event",
                  color: "#6366f1",
                  dashed: true,
                });
              }
              await autoLayoutProjectCanvas(slug, { parentNodeId, force: true });
            }

            await recordAuditEvent(slug, {
              actor: user.name,
              tool: "mcp:moot_upload_document",
              summary: `提交文档「${createdNode.title}」(${nodeId})`,
              boardsAffected: ["topology", "prd"],
              changedFiles: [`node:${nodeId}`, ingest.upload.id],
            });

            sseHub.broadcast(slug, "board_mutated", {
              slug,
              boards: matchedDomain ? ["topology", "architecture"] : ["topology"],
              entityIds: [nodeId, ...(matchedDomain ? [matchedDomain.id] : [])],
              tool: "mcp:moot_upload_document",
              summary: `${user.name} via MCP 提交了文档「${createdNode.title}」`,
              ts: Date.now(),
            });

            let mootJob = null;
            if (integrateWithMoot) {
              mootJob = await dispatchDropFileAnalysisJob({
                slug,
                actorId: user.id,
                actorName: user.name,
                node: createdNode,
                ingest,
                scope: matchedDomain ? "domain" : "root",
              });
            }

            return okJson({
              actor: user.name,
              node: (await getDagNodeById(slug, nodeId)) || createdNode,
              document: ingest.document,
              mootJob,
            });
          } finally {
            await fs.unlink(tmpFile).catch(() => {});
          }
        }
      );
    },
  },

  {
    name: "moot_save_domain_or_contract",
    description:
      "维护项目架构领域（新增/更新领域、子模块、跨领域连线或架构摘要）与跨领域共享契约（contractsMd），受排他锁保护并广播 SSE。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        architectureSummary: { type: "string", description: "可选：更新整体架构概述" },
        domain: {
          type: "object",
          description: "可选：新增或更新某个架构域",
          properties: {
            id: { type: "string" },
            name: { type: "string" },
            layer: { type: "string", enum: ["experience", "orchestration", "domain", "foundation"] },
            color_token: { type: "string", enum: ["linen", "amber", "sage", "terracotta", "slate", "ochre"] },
            owner: { type: "string" },
            responsibility: { type: "string" },
            code_roots: { type: "array", items: { type: "string" } },
            prd_refs: { type: "array", items: { type: "string" } },
            components: { type: "array", items: { type: "object" } },
            internal_edges: { type: "array", items: { type: "object" } },
          },
        },
        edge: {
          type: "object",
          description: "可选：新增或更新一条跨领域连线",
          properties: {
            id: { type: "string" },
            from: { type: "string" },
            to: { type: "string" },
            kind: { type: "string", enum: ["api", "event", "data", "shared"] },
            label: { type: "string" },
            contract_ref: { type: "string" },
          },
        },
        contractsMd: { type: "string", description: "可选：更新跨领域共享契约 Markdown 全文" },
        leaseToken: { type: "string" },
      },
      required: ["projectSlug"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      return withExclusiveResourceLock(
        normalizeResourceKey(slug, "architecture"),
        mcpActor(user, args?.leaseToken),
        { reason: "MCP 维护架构域或共享契约" },
        async () => {
          const meta = await getProjectMeta(slug);
          if (!meta) return errJson({ error: `项目不存在: ${slug}` });

          const beforeSnapshots: Record<string, string | null> = {};
          const boardsAffected: BoardId[] = [];
          const entityIds: string[] = [];
          const changes: string[] = [];

          let updatedArch = await readArchitecture(slug);
          let archChanged = false;

          if (typeof args?.architectureSummary === "string") {
            beforeSnapshots.architecture = JSON.stringify(updatedArch);
            updatedArch.summary = args.architectureSummary.trim();
            archChanged = true;
            changes.push("更新架构概述");
          }

          if (args?.domain && typeof args.domain === "object") {
            if (!beforeSnapshots.architecture) {
              beforeSnapshots.architecture = JSON.stringify(updatedArch);
            }
            const d = args.domain;
            const domId =
              String(d.id || "").trim() || `domain-${sanitizeSlug(String(d.name || "new"))}`;
            const existingIdx = updatedArch.domains.findIndex((x) => x.id === domId);
            const prev = existingIdx >= 0 ? updatedArch.domains[existingIdx] : null;
            const nextDomain: ArchitectureDomain = {
              id: domId,
              name: String(d.name || prev?.name || domId).trim(),
              layer: d.layer || prev?.layer || "domain",
              color_token: d.color_token || prev?.color_token || "sage",
              owner: String(d.owner || prev?.owner || user.name).trim(),
              responsibility: String(d.responsibility ?? prev?.responsibility ?? "").trim(),
              code_roots: d.code_roots ? strArray(d.code_roots) : prev?.code_roots || [],
              prd_refs: d.prd_refs ? strArray(d.prd_refs) : prev?.prd_refs || [],
              position: prev?.position || { x: 120 + updatedArch.domains.length * 320, y: 120 },
              components: Array.isArray(d.components) ? d.components : prev?.components || [],
              internal_edges: Array.isArray(d.internal_edges)
                ? d.internal_edges
                : prev?.internal_edges || [],
            };
            if (existingIdx >= 0) {
              updatedArch.domains[existingIdx] = nextDomain;
            } else {
              updatedArch.domains.push(nextDomain);
            }
            entityIds.push(domId);
            archChanged = true;
            changes.push(`${prev ? "更新" : "新增"}领域「${nextDomain.name}」`);
          }

          if (args?.edge && typeof args.edge === "object" && args.edge.from && args.edge.to) {
            if (!beforeSnapshots.architecture) {
              beforeSnapshots.architecture = JSON.stringify(updatedArch);
            }
            const e = args.edge;
            const edgeId = String(e.id || "").trim() || `edge-${e.from}-${e.to}`;
            const nextEdge: ArchitectureEdge = {
              id: edgeId,
              from: String(e.from).trim(),
              to: String(e.to).trim(),
              kind: (e.kind || "api") as ArchitectureEdge["kind"],
              label: String(e.label || "").trim(),
              contract_ref: e.contract_ref ? String(e.contract_ref).trim() : undefined,
            };
            const idx = updatedArch.edges.findIndex((x) => x.id === edgeId);
            if (idx >= 0) updatedArch.edges[idx] = nextEdge;
            else updatedArch.edges.push(nextEdge);
            archChanged = true;
            changes.push(`更新域间连线 ${nextEdge.from} → ${nextEdge.to}`);
          }

          if (archChanged) {
            updatedArch = await writeArchitecture(slug, updatedArch);
            boardsAffected.push("architecture", "topology");
          }

          let contractsUpdated = false;
          if (typeof args?.contractsMd === "string") {
            beforeSnapshots.contracts = await readContracts(slug);
            await writeContracts(slug, args.contractsMd);
            contractsUpdated = true;
            boardsAffected.push("mailbox");
            entityIds.push("node-mailbox");
            changes.push("更新跨领域共享契约");
          }

          if (changes.length === 0) {
            return errJson({ error: "请至少提供 domain、edge、architectureSummary 或 contractsMd 之一" });
          }

          const uniqueBoards = Array.from(new Set(boardsAffected));
          await recordAuditEvent(slug, {
            actor: user.name,
            tool: "mcp:moot_save_domain_or_contract",
            summary: changes.join("；"),
            boardsAffected: uniqueBoards,
            changedFiles: [
              ...(archChanged ? ["architecture"] : []),
              ...(contractsUpdated ? ["contracts"] : []),
            ],
            beforeSnapshots,
          });

          sseHub.broadcast(slug, "board_mutated", {
            slug,
            boards: uniqueBoards,
            entityIds: [...entityIds, "node-architecture"],
            tool: "mcp:moot_save_domain_or_contract",
            summary: `${user.name} via MCP ${changes.join("；")}`,
            ts: Date.now(),
          });

          return okJson({
            actor: user.name,
            changes,
            architectureVersion: updatedArch.version,
            contractsUpdated,
          });
        }
      );
    },
  },

  {
    name: "moot_send_mailbox",
    description:
      "以当前 MCP 绑定成员的真实身份，向队友或全员（broadcast）发送协作对齐信件，实时推送 SSE 通知。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        recipient: { type: "string", description: "收件人成员姓名或 'broadcast'（全员广播）" },
        kind: {
          type: "string",
          enum: [
            "handoff_note",
            "contract_or_prd_delta",
            "scope_conflict",
            "task_ready",
            "system_welcome",
          ],
        },
        title: { type: "string", description: "信件标题" },
        summary: { type: "string", description: "可选：一句话摘要" },
        body: { type: "string", description: "信件正文（支持 Markdown）" },
        relatedTaskIds: { type: "array", items: { type: "string" } },
        relatedDomainIds: { type: "array", items: { type: "string" } },
        leaseToken: { type: "string" },
      },
      required: ["projectSlug", "recipient", "title", "body"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      const recipient = String(args?.recipient || "").trim();
      const title = String(args?.title || "").trim();
      const body = String(args?.body || "").trim();
      if (!recipient || !title || !body) {
        return errJson({ error: "请填写 recipient、title 与 body" });
      }

      return withExclusiveResourceLock(
        normalizeResourceKey(slug, "mailbox"),
        mcpActor(user, args?.leaseToken),
        { reason: `MCP 发送信件给 ${recipient}` },
        async () => {
          const meta = await getProjectMeta(slug);
          if (!meta) return errJson({ error: `项目不存在: ${slug}` });

          const letter = await appendMailboxLetter(slug, {
            recipient,
            kind: (args?.kind || "handoff_note") as MailboxLetterKind,
            title,
            summary: String(args?.summary || body.slice(0, 110)).trim(),
            body,
            relatedTaskIds: strArray(args?.relatedTaskIds),
            relatedDomainIds: strArray(args?.relatedDomainIds),
            from: user.name,
          });

          await recordAuditEvent(slug, {
            actor: user.name,
            tool: "mcp:moot_send_mailbox",
            summary: `向 ${recipient} 发送协作信件「${title}」`,
            boardsAffected: ["mailbox"],
            changedFiles: [`mailbox/${letter.id}`],
          });

          sseHub.broadcast(slug, "mailbox_delivered", {
            slug,
            letter,
            ts: Date.now(),
          });
          sseHub.broadcast(slug, "board_mutated", {
            slug,
            boards: ["mailbox"],
            entityIds: ["node-mailbox"],
            tool: "mcp:moot_send_mailbox",
            summary: `${user.name} 给 ${recipient} 发送了新信件`,
            ts: Date.now(),
          });

          void publishMootNotification({
            projectSlug: slug,
            kind: "mailbox_letter",
            severity: letter.kind === "scope_conflict" ? "warning" : "info",
            actor: user.name,
            recipient,
            title: `新协作信件 · ${title}`,
            summary: `${user.name} 发给 ${recipient}：${letter.summary}`,
            resourceUris: [`moot://projects/${slug}/mailbox`, `moot://projects/${slug}/overview`],
            entityIds: [letter.id, ...letter.relatedTaskIds],
            payload: { letterId: letter.id, kind: letter.kind, recipient, from: user.name },
          }).catch(() => {});

          return okJson({ actor: user.name, letter });
        }
      );
    },
  },

  // ======================== 3. Full Moot Global Brain Orchestration ========================
  {
    name: "moot_chat",
    description:
      "直接驱动服务端 Moot 全局架构大脑执行对话与统筹编排：自动注入当前成员真实身份与所负责的领域/任务、读取全局视角、调用落库工具更新 PostgreSQL 并通过 SSE 实时同步刷新所有在线协作者画布。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        message: { type: "string", description: "要发给 Moot 全局大脑的指令或协调请求" },
        scope: {
          type: "string",
          description: "可选作用域提示：root / prd / architecture / domain / tasks / mailbox",
        },
        focusContext: {
          type: "object",
          description: "可选画布焦点上下文（canvasKind, canvasNodeId, scopeType, scopeId, scopeLabel）",
        },
        waitForCompletion: {
          type: "boolean",
          description: "是否等待本轮编排完成并返回结构化变更摘要（默认 true）",
        },
        leaseToken: { type: "string", description: "可选：排他锁 leaseToken" },
      },
      required: ["projectSlug", "message"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      const message = String(args?.message || "").trim();
      if (!message) return errJson({ error: "缺少参数 message" });

      const snap = await loadProjectSnapshot(slug, user.name);
      if (!snap) return errJson({ error: `项目不存在: ${slug}` });

      const myDomains = snap.architecture.domains
        .filter((d) => namesMatchMember(d.owner, user.name))
        .map((d) => `${d.id}(${d.name})`);
      const myTasks = snap.tasks
        .filter((t) => namesMatchMember(t.assignee, user.name))
        .map((t) => `${t.id}[${t.status}]`);

      const identityHeader = [
        `[MCP 真实发起成员: ${user.name} (${user.role}${user.isSuperAdmin ? " · 管理员" : ""})]`,
        myDomains.length ? `[其负责的架构域: ${myDomains.join(", ")}]` : "",
        myTasks.length ? `[其名下任务: ${myTasks.slice(0, 12).join(", ")}]` : "",
      ]
        .filter(Boolean)
        .join(" ");

      const rawFc = args?.focusContext && typeof args.focusContext === "object" ? args.focusContext : {};
      const scopeType = String(rawFc.scopeType || args?.scope || "root");
      const fc: SpatialFocusContext = {
        canvasKind: rawFc.canvasKind ? String(rawFc.canvasKind) : scopeType,
        canvasNodeId: rawFc.canvasNodeId ? String(rawFc.canvasNodeId) : undefined,
        canvasTitle: rawFc.canvasTitle ? String(rawFc.canvasTitle) : `产研全景 · ${snap.meta.name}`,
        canvasDepth: typeof rawFc.canvasDepth === "number" ? rawFc.canvasDepth : scopeType === "root" ? 0 : 1,
        scopeType,
        scopeId: rawFc.scopeId ? String(rawFc.scopeId) : undefined,
        scopeLabel: rawFc.scopeLabel ? String(rawFc.scopeLabel) : `MCP 全局统筹 · ${snap.meta.name}`,
        breadcrumb: Array.isArray(rawFc.breadcrumb) ? rawFc.breadcrumb.map(String) : [snap.meta.name],
      };

      const chatInput = {
        slug,
        senderId: user.id,
        senderName: user.name,
        senderRole: user.role,
        actorSource: "mcp" as const,
        leaseToken: args?.leaseToken ? String(args.leaseToken) : undefined,
        text: `${identityHeader}\n${message}`,
        focusContext: fc,
        allowGlobalDagOrchestration: true,
        sessionId: `mcp:${user.id}`,
      };

      if (args?.waitForCompletion === false) {
        const queued = await sendMessageToMoot(chatInput);
        return okJson({
          status: "queued",
          actor: toPublicUser(user),
          job: queued.job,
          activeJobs: queued.activeJobs,
        });
      }

      const outcome = await runMootChatSync(chatInput);
      return outcome.status === "error"
        ? errJson({
            status: outcome.status,
            jobId: outcome.jobId,
            actor: toPublicUser(user),
            error: outcome.error,
            reply: outcome.reply,
            toolCalls: outcome.toolCalls,
            mutatedBoards: outcome.mutatedBoards,
            mutatedEntityIds: outcome.mutatedEntityIds,
          })
        : okJson({
            status: outcome.status,
            jobId: outcome.jobId,
            actor: toPublicUser(user),
            reply: outcome.reply,
            toolCalls: outcome.toolCalls,
            mutatedBoards: outcome.mutatedBoards,
            mutatedEntityIds: outcome.mutatedEntityIds,
          });
    },
  },

  // ======================== 4. Distributed Exclusive Lock Tools ========================
  {
    name: "moot_acquire_lock",
    description:
      "在执行多步连续写操作前申请短期分布式排他租约锁，防止他人或他人的本地 AI 同时覆盖修改。支持细粒度资源键（如 task:T-001、dag:root、architecture、global）。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        resourceKey: {
          type: "string",
          description: "资源键（如 project:<slug>:task:T-001 或简写 task:T-001 / dag:root / architecture / global）",
        },
        scope: {
          type: "string",
          enum: ["global", "tasks", "architecture", "mailbox", "dag"],
          description: "快捷作用域（当未直接传 resourceKey 时使用）",
        },
        taskId: { type: "string", description: "快捷指定锁定某个任务 ID（如 T-001）" },
        parentNodeId: { type: "string", description: "快捷指定锁定某个 DAG 层级（如 root 或 domain-*）" },
        ttlSeconds: { type: "number", description: "租约时长（秒，默认 120，范围 2~600）" },
        reason: { type: "string", description: "锁定原因（会展示给其他协作者）" },
      },
      required: ["projectSlug"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      let rawKey = args?.resourceKey ? String(args.resourceKey).trim() : "";
      if (!rawKey) {
        if (args?.taskId) {
          rawKey = `task:${String(args.taskId).trim().toUpperCase()}`;
        } else if (args?.parentNodeId) {
          rawKey = `dag:${String(args.parentNodeId).trim()}`;
        } else if (args?.scope === "dag") {
          rawKey = "dag:root";
        } else if (args?.scope) {
          rawKey = String(args.scope);
        } else {
          rawKey = "global";
        }
      }

      const result = await acquireResourceLock({
        projectSlug: slug,
        resourceKey: rawKey,
        actor: mcpActor(user),
        ttlSeconds: args?.ttlSeconds !== undefined ? Number(args.ttlSeconds) : 120,
        reason: args?.reason ? String(args.reason) : "MCP 多步编排排他锁",
      });

      return okJson({
        acquired: true,
        renewed: result.renewed,
        leaseToken: result.leaseToken,
        lock: result.lock,
      });
    },
  },

  {
    name: "moot_release_lock",
    description: "主动释放当前成员持有的排他锁（可按 leaseToken、resourceKey 或全部本人在该项目持有的锁释放）。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        resourceKey: { type: "string", description: "可选：指定释放的资源键" },
        leaseToken: { type: "string", description: "可选：指定释放的 leaseToken" },
      },
      required: ["projectSlug"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      const res = await releaseResourceLock({
        projectSlug: slug,
        resourceKey: args?.resourceKey ? String(args.resourceKey) : undefined,
        leaseToken: args?.leaseToken ? String(args.leaseToken) : undefined,
        actor: mcpActor(user, args?.leaseToken),
        isSuperAdmin: Boolean(user.isSuperAdmin),
      });
      return okJson({ ok: true, actor: user.name, ...res });
    },
  },

  {
    name: "moot_list_locks",
    description: "查看指定项目当前所有生效的分布式排他锁（包含持锁人、来源、锁定资源、原因与剩余秒数）。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
      },
      required: ["projectSlug"],
    },
    handler: async (_user, args) => {
      const slug = requireSlug(args);
      const meta = await getProjectMeta(slug);
      if (!meta) return errJson({ error: `项目不存在: ${slug}` });
      const locks = await listActiveProjectLocks(slug);
      return okJson({ projectSlug: slug, count: locks.length, locks });
    },
  },

  // ======================== 5. Proactive Notifications, Mailbox Ack & PR Eval Gate Tools ========================
  {
    name: "moot_mark_mailbox_read",
    description: "将指定协作信件或当前成员全部未读信件标记为已读，并实时同步在线看板。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        letterId: { type: "string", description: "可选：单封信件 ID（若传 all: true 可省略）" },
        all: { type: "boolean", description: "是否将本人在该项目的全部未读信件一键标为已读" },
      },
      required: ["projectSlug"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      const meta = await getProjectMeta(slug);
      if (!meta) return errJson({ error: `项目不存在: ${slug}` });

      let markedIds: string[] = [];
      if (args?.all === true) {
        const letters = await listMailboxLetters(slug);
        for (const l of letters) {
          const targeted =
            l.recipient.toLowerCase() === "broadcast" || namesMatchMember(l.recipient, user.name);
          const alreadyRead = l.readBy.some((r) => namesMatchMember(r, user.name));
          if (targeted && !alreadyRead) {
            await markMailboxLetterRead(slug, l.id, user.name);
            markedIds.push(l.id);
          }
        }
      } else {
        const letterId = String(args?.letterId || "").trim();
        if (!letterId) return errJson({ error: "请提供 letterId 或传 all: true" });
        const ok = await markMailboxLetterRead(slug, letterId, user.name);
        if (!ok) return errJson({ error: `未找到信件 ${letterId}` });
        markedIds = [letterId];
      }

      if (markedIds.length > 0) {
        sseHub.broadcast(slug, "board_mutated", {
          slug,
          boards: ["mailbox"],
          entityIds: ["node-mailbox"],
          tool: "mcp:moot_mark_mailbox_read",
          summary: `${user.name} 标记了 ${markedIds.length} 封信件已读`,
          ts: Date.now(),
        });
      }
      return okJson({ actor: user.name, markedCount: markedIds.length, markedIds });
    },
  },

  {
    name: "moot_poll_notifications",
    description:
      "拉取推送给当前成员的实时协作通知（含新协作信件、任务状态变更、下游任务解锁、路径冲突与 PR 自动化 E2E 评测结果）。可传入 sinceId 增量拉取并可选 markAck 确认已读；同时返回当前 GET /mcp 主动推送 SSE 连接状态。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "可选：按项目 slug 过滤" },
        sinceId: { type: "number", description: "可选：仅拉取 id 大于此游标的新通知" },
        unreadOnly: { type: "boolean", description: "是否仅返回未确认通知（默认 true）" },
        markAck: { type: "boolean", description: "拉取后是否自动标记这些通知为已确认（默认 false）" },
        limit: { type: "number", description: "返回条数上限（默认 25，最大 100）" },
      },
    },
    handler: async (user, args) => {
      const notifications = await listNotificationsForUser(user, {
        projectSlug: args?.projectSlug ? String(args.projectSlug).trim() : undefined,
        sinceId: typeof args?.sinceId === "number" ? args.sinceId : undefined,
        unreadOnly: args?.unreadOnly !== false,
        limit: typeof args?.limit === "number" ? args.limit : 25,
      });

      let ackedCount = 0;
      if (args?.markAck === true && notifications.length > 0) {
        ackedCount = await ackNotificationsForUser(
          user,
          notifications.map((n) => n.id)
        );
      }

      const latestId = notifications.reduce((max, n) => Math.max(max, n.id), Number(args?.sinceId || 0));
      return okJson({
        viewer: user.name,
        count: notifications.length,
        latestId,
        ackedCount,
        mcpPushStreams: mcpPushHub.getConnectedStreamStats(user.id),
        notifications,
      });
    },
  },

  {
    name: "moot_list_prs",
    description: "查看项目绑定的 Bitbucket 代码交付节点中的 PR 列表以及每个 PR 最新的合并态 E2E 自动化评测门禁状态。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        nodeId: { type: "string", description: "可选：Bitbucket 节点 ID（默认自动匹配第一个代码交付节点）" },
        state: { type: "string", enum: ["ALL", "OPEN", "MERGED", "DECLINED"], description: "可选 PR 状态过滤" },
      },
      required: ["projectSlug"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      const snap = await loadProjectSnapshot(slug, user.name);
      if (!snap || !snap.meta.id) return errJson({ error: `项目不存在: ${slug}` });

      const bbNode = args?.nodeId
        ? snap.topology.nodes.find((n) => n.id === String(args.nodeId))
        : snap.topology.nodes.find((n) => n.type === "bitbucket");
      if (!bbNode) return errJson({ error: "该项目尚未配置 Bitbucket 代码交付节点" });

      const syncData: any = snap.connectorData?.[bbNode.id] || {};
      const evalOverview = await listNodeEvalOverview(snap.meta.id, bbNode.id);
      const filterState = String(args?.state || "ALL").toUpperCase();
      const rawPrs: any[] = Array.isArray(syncData.pullRequests) ? syncData.pullRequests : [];
      const filtered =
        filterState === "ALL"
          ? rawPrs
          : rawPrs.filter((p) => String(p.state || "").toUpperCase() === filterState);

      return okJson({
        projectSlug: slug,
        nodeId: bbNode.id,
        repoDisplay: syncData.repoDisplay || bbNode.subtitle || "",
        runnerStatus: evalOverview.runnerStatus,
        pullRequests: filtered.map((p) => {
          const ev = evalOverview.latestByPr?.[String(p.id)] || null;
          return {
            id: p.id,
            title: p.title,
            state: p.state,
            author: p.author,
            sourceBranch: p.sourceBranch,
            targetBranch: p.targetBranch,
            sourceCommit: p.sourceCommit,
            linkedTaskIds: p.linkedTaskIds || [],
            evalGate: ev
              ? {
                  runId: ev.id,
                  status: ev.status,
                  mergeCommit: ev.mergeCommit,
                  summary: ev.summary,
                  phaseMessage: ev.phaseMessage,
                  finishedAt: ev.finishedAt,
                }
              : null,
          };
        }),
      });
    },
  },

  {
    name: "moot_trigger_pr_eval",
    description:
      "为指定 PR 触发一次基于合并态代码的 4 阶段轻量 E2E DAG 自动化评测（由服务端 Eval Runner 在隔离工作树中合成合并态并逐阶段执行，完成后自动推送通知）。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        prId: { type: "string", description: "PR 编号（如 '32'）" },
        nodeId: { type: "string", description: "可选：Bitbucket 节点 ID" },
        tierMode: { type: "string", enum: ["diff", "full"], description: "路由模式（默认 diff）" },
      },
      required: ["projectSlug", "prId"],
    },
    handler: async (user, args) => {
      const slug = requireSlug(args);
      const prId = String(args?.prId || "").trim();
      if (!prId) return errJson({ error: "缺少参数 prId" });

      const projectId = await getProjectIdBySlug(slug);
      if (!projectId) return errJson({ error: `项目不存在: ${slug}` });
      const topo = await readTopology(slug);
      const bbNode = args?.nodeId
        ? topo.nodes.find((n) => n.id === String(args.nodeId))
        : topo.nodes.find((n) => n.type === "bitbucket");
      if (!bbNode || bbNode.type !== "bitbucket") {
        return errJson({ error: "该项目未找到 Bitbucket 代码交付节点" });
      }

      const prCtx = await fetchBitbucketPrEvalContext(bbNode.config || {}, prId);
      const run = await enqueuePrEvalRun({
        projectId,
        projectSlug: slug,
        nodeId: bbNode.id,
        prId: prCtx.prId,
        prTitle: prCtx.title,
        sourceBranch: prCtx.sourceBranch,
        targetBranch: prCtx.targetBranch,
        sourceCommit: prCtx.sourceCommit,
        targetCommit: prCtx.targetCommit,
        changedFiles: prCtx.changedFiles,
        conflicted: prCtx.conflicted,
        triggerSource: "manual",
        triggeredBy: `${user.name} via MCP`,
        tierMode: args?.tierMode === "full" ? "full" : "diff",
      });

      return okJson({
        actor: user.name,
        runId: run.id,
        prId: run.prId,
        status: run.status,
        changedFilesCount: run.changedFiles.length,
        message: `已触发 PR #${run.prId} 合并态 E2E DAG 评测，完成后将通过 MCP 推送结果`,
      });
    },
  },

  {
    name: "moot_get_pr_eval_status",
    description:
      "查询指定 PR（或 runId）的 4 阶段 E2E DAG 评测详细状态、各阶段通过/失败/阻断节点清单以及失败用例的断言报错细节，便于本地 Agent 自动定位并修复问题。",
    inputSchema: {
      type: "object",
      properties: {
        projectSlug: { type: "string", description: "项目 slug" },
        prId: { type: "string", description: "PR 编号（与 runId 二选一）" },
        runId: { type: "string", description: "评测运行 ID（可选，优先于 prId）" },
        nodeId: { type: "string", description: "可选：Bitbucket 节点 ID" },
      },
      required: ["projectSlug"],
    },
    handler: async (_user, args) => {
      const slug = requireSlug(args);
      const projectId = await getProjectIdBySlug(slug);
      if (!projectId) return errJson({ error: `项目不存在: ${slug}` });

      let targetRunId = args?.runId ? String(args.runId).trim() : "";
      if (!targetRunId) {
        const topo = await readTopology(slug);
        const bbNode = args?.nodeId
          ? topo.nodes.find((n) => n.id === String(args.nodeId))
          : topo.nodes.find((n) => n.type === "bitbucket");
        if (!bbNode) return errJson({ error: "该项目未找到 Bitbucket 代码交付节点" });

        const overview = await listNodeEvalOverview(projectId, bbNode.id);
        const prId = args?.prId ? String(args.prId).trim() : "";
        const pick = prId ? overview.latestByPr?.[prId] : overview.recentRuns?.[0];
        if (!pick) return errJson({ error: prId ? `PR #${prId} 尚无评测记录` : "暂无 PR 评测记录" });
        targetRunId = pick.id;
      }

      const detail = await getEvalRunDetail(projectId, targetRunId);
      if (!detail) return errJson({ error: `未找到评测记录 ${targetRunId}` });

      return okJson({
        run: {
          id: detail.run.id,
          prId: detail.run.prId,
          prTitle: detail.run.prTitle,
          status: detail.run.status,
          mergeCommit: detail.run.mergeCommit,
          phaseMessage: detail.run.phaseMessage,
          summary: detail.run.summary,
          errorMessage: detail.run.errorMessage,
          changedFiles: detail.run.changedFiles,
        },
        cases: detail.run.cases.map((c) => ({
          caseId: c.caseId,
          title: c.title,
          stage: c.stage,
          stageLabel: c.stageLabel,
          dependsOn: c.dependsOn,
          status: c.status,
          durationMs: c.durationMs,
          errorSummary: c.errorSummary,
          failedAssertions: c.assertions.filter((a) => a.status === "fail"),
          passedAssertionsCount: c.assertions.filter((a) => a.status === "pass").length,
        })),
      });
    },
  },
];

const TOOL_MAP = new Map<string, McpToolDefinition>(MCP_TOOLS.map((t) => [t.name, t]));

export function listMcpToolDescriptors() {
  return MCP_TOOLS.map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema,
  }));
}

export async function invokeMcpTool(
  user: UserRecord,
  toolName: string,
  rawArgs: Record<string, any>
): Promise<McpToolResult> {
  const tool = TOOL_MAP.get(toolName);
  if (!tool) {
    return errJson({ error: `Unknown MCP tool: ${toolName}` });
  }
  try {
    return await tool.handler(user, rawArgs || {});
  } catch (err: any) {
    if (isLockConflictError(err)) {
      return errJson(err.toHttpPayload());
    }
    return errJson({
      error: err?.message || String(err),
      code: err?.code || "TOOL_ERROR",
    });
  }
}
