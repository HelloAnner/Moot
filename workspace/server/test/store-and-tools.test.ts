import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { closePool, dbQuery } from "../src/db/pool.js";
import { ensureDatabaseSchema, resetSchemaCacheForTests } from "../src/db/migrate.js";
import { ensureDemoSeed } from "../src/store/seed.js";
import {
  buildDownloadableTaskSpec,
  createProjectFolder,
  getDagNodeById,
  getProjectIdBySlug,
  loadProjectSnapshot,
  readTopology,
  undoLastMutation,
  upsertDagNode,
} from "../src/store/project-store.js";
import { fallbackMaterializeDroppedNode } from "../src/agent/drop-file-orchestrator.js";
import {
  getDocumentSummary,
  listDocumentSections,
  searchDocumentSections,
  upsertSingleDocumentSection,
} from "../src/store/document-store.js";
import {
  ingestProjectUpload,
  listProjectUploads,
  readUploadFileSlice,
  resolveBlobFilePath,
} from "../src/store/upload-store.js";
import {
  deleteCustomBlueprint,
  saveCustomBlueprint,
} from "../src/store/blueprint-store.js";
import { listNodeRecords } from "../src/store/node-instance-store.js";
import {
  captureDagSnapshot,
  finishConversationTrace,
  getConversationTraceDetail,
  listConversationTraces,
  startConversationTrace,
} from "../src/store/trace-store.js";
import { createMootTools } from "../src/agent/tools.js";

test.before(async () => {
  assert.ok(
    process.env.DATABASE_URL,
    "DATABASE_URL must be set to a real PostgreSQL instance for integration tests"
  );
  resetSchemaCacheForTests();
  await ensureDatabaseSchema(true);
  await ensureDemoSeed();
});

test.after(async () => {
  await closePool();
});

test("PostgreSQL 17: demo seed, chunked PRD, conflict radar, downloadable task & audit undo", async () => {
  const snap = await loadProjectSnapshot("spark-order-hub", "Anner");
  assert.ok(snap, "demo project should be seeded in PostgreSQL");
  assert.equal(snap.tasks.length, 7);
  assert.ok(snap.conflicts.length >= 1, "should detect routes/index.ts overlap");
  assert.ok(snap.visualSpace?.tokens?.canvasBg, "visual space config should be loaded");
  assert.ok(snap.documentSummaries?.["node-prd"]?.sectionCount >= 4, "PRD should be hierarchically chunked");

  const downloadable = await buildDownloadableTaskSpec("spark-order-hub", "T-004");
  assert.ok(downloadable);
  assert.match(downloadable.content, /services\/api\/src\/domains\/orders\/state-machine\.ts/);

  // Test tools writing atomically to PostgreSQL
  const tools = createMootTools({ slug: "spark-order-hub", actorName: "Anner" });
  const createTask = tools.find((t) => t.name === "create_task_memo")!;
  const res = await createTask.execute("tc-1", {
    handwritten_summary: "补齐退款对账单导出接口",
    assignee: "Levy",
    status: "ready",
    domain_id: "domain-payment",
    wave: 2,
    owned_paths: ["services/api/src/domains/payments/refund-export.ts"],
    body: "## 目标\n导出每日退款对账 CSV。",
  });
  assert.equal((res as any).isError, false);

  const afterCreate = await loadProjectSnapshot("spark-order-hub", "Anner");
  assert.equal(afterCreate!.tasks.length, 8);

  const undone = await undoLastMutation("spark-order-hub");
  assert.ok(undone.undone);
  const afterUndo = await loadProjectSnapshot("spark-order-hub", "Anner");
  assert.equal(afterUndo!.tasks.length, 7);
});

test("PostgreSQL 17: 600MB-ready streaming .zip archive upload, hierarchical section chunking & full-text search", async () => {
  const slug = `pg-doc-${Date.now().toString(36)}`;
  await createProjectFolder({
    slug,
    name: "超长文档测试项目",
    createdBy: "Anner",
  });
  const projectId = (await getProjectIdBySlug(slug))!;

  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "moot-pg-zip-"));
  const zipPath = path.join(workDir, "long-prd-bundle.zip");
  try {
    await fs.mkdir(path.join(workDir, "src", "images"), { recursive: true });
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    await fs.writeFile(path.join(workDir, "src", "images", "flow.png"), Buffer.from(pngBase64, "base64"));

    // Build a 12-section PRD + extra JSON spec file inside the archive
    const sectionsMd = Array.from({ length: 12 }, (_, i) =>
      `## ${i + 1}. 业务模块章节 ${i + 1} {#sec-mod-${i + 1}}\n\n这是第 ${i + 1} 章的详细需求，包含关键指标与风控规则${i === 7 ? "（含跨境灰度熔断阈值 99.95%）" : ""}。\n${
        i === 0 ? "\n![系统流图](./images/flow.png)\n" : ""
      }`
    ).join("\n\n");
    await fs.writeFile(
      path.join(workDir, "src", "PRD.md"),
      `# 超级订单平台 PRD\n\n${sectionsMd}`,
      "utf-8"
    );
    await fs.writeFile(
      path.join(workDir, "src", "release-checklist.json"),
      JSON.stringify({ env: "prod", checks: ["db-dry-run", "canary-10pct"] }),
      "utf-8"
    );

    execFileSync("zip", ["-rq", zipPath, "."], { cwd: path.join(workDir, "src") });
    const stat = await fs.stat(zipPath);

    const ingested = await ingestProjectUpload({
      projectId,
      slug,
      uploadedBy: "Anner",
      tempFilePath: zipPath,
      originalName: "long-prd-bundle.zip",
      sizeBytes: stat.size,
      scopeNodeId: "node-prd",
      ingestAsDocumentNodeId: "node-prd",
    });

    assert.equal(ingested.kind, "zip");
    assert.equal(ingested.imageCount, 1);
    assert.ok(ingested.document);
    assert.ok(ingested.document!.sectionCount >= 12);

    // Verify lazy pagination
    const page1 = await listDocumentSections(projectId, "node-prd", { offset: 0, limit: 5 });
    const page2 = await listDocumentSections(projectId, "node-prd", { offset: 5, limit: 5 });
    assert.equal(page1.sections.length, 5);
    assert.equal(page2.sections.length, 5);
    assert.match(page1.sections[1].contentMd, /\/v1\/projects\/.*\/blobs\//);

    // Verify blob exists on disk
    const blobAbs = await resolveBlobFilePath(ingested.imagePaths[0]);
    assert.ok(blobAbs, "extracted image blob should exist on blob volume");

    // Verify PostgreSQL search hits exact section 8
    const hits = await searchDocumentSections(projectId, "node-prd", "跨境灰度熔断阈值");
    assert.equal(hits.length, 1);
    assert.match(hits[0].section.heading, /业务模块章节 8/);

    // Verify surgical single-section update
    await upsertSingleDocumentSection({
      projectId,
      nodeId: "node-prd",
      sectionIdOrSlug: "sec-mod-8",
      heading: "8. 业务模块章节 8（已修订）",
      contentMd: "## 8. 业务模块章节 8（已修订）\n\n熔断阈值升级为 99.99%。",
    });
    const docAfter = await getDocumentSummary(projectId, "node-prd");
    assert.ok(docAfter!.version >= 2);

    // Verify Orchestrator upload inspection tools
    const uploads = await listProjectUploads(projectId);
    assert.equal(uploads.length, 1);
    const slice = await readUploadFileSlice(projectId, uploads[0].id, "release-checklist.json");
    assert.ok(slice && slice.content.includes("canary-10pct"));
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
    await dbQuery("DELETE FROM projects WHERE slug = $1", [slug]);
  }
});

test("PostgreSQL 17: high-freedom custom blueprint (JSX + data_schema) & schema-guided node_records", async () => {
  const slug = `pg-mol-${Date.now().toString(36)}`;
  const bpId = `release_gate_${Date.now().toString(36).slice(-4)}`;
  await createProjectFolder({ slug, name: "自由分子测试", createdBy: "Anner" });
  const projectId = (await getProjectIdBySlug(slug))!;

  try {
    const savedBp = await saveCustomBlueprint({
      id: bpId,
      name: "上线门禁",
      description: "发版前强门禁核验空间",
      icon: "shield-check",
      accent: "emerald",
      viewPrimitive: "custom",
      dataPrimitive: "storage:collection",
      dataModelKind: "collection",
      allowedScopes: ["root"],
      allowedChildren: [],
      cardinality: "multi",
      defaultTitle: "上线门禁",
      defaultSubtitle: "发版前核验",
      configSchema: [],
      dataSchema: {
        recordKind: "card",
        groupLabel: "阶段",
        allowedGroups: ["发版前", "灰度观测"],
        allowedStatuses: ["pending", "passed", "blocked"],
        fields: [
          {
            key: "severity",
            label: "阻断级别",
            type: "enum",
            enumValues: ["P0", "P1"],
            required: true,
            description: "未通过时的阻断级别",
          },
        ],
      },
      fillingInstructions: "每条门禁检查项必须包含 severity(P0/P1) 字段并按发版前/灰度观测分组。",
      surfaceCode: "function Surface({ node, stats }) { return <div>{node.title} ({stats.total})</div>; }",
      interiorCode: "function Interior({ records }) { return <div>{records.length} items</div>; }",
      previewMock: {
        records: [{ id: "m1", groupKey: "发版前", title: "回滚脚本演练", status: "passed", payload: { severity: "P0" } }],
      },
    });
    assert.equal(savedBp.id, bpId);
    assert.ok(savedBp.surfaceCode?.includes("function Surface"));

    const tools = createMootTools({ slug, actorName: "Anner" });
    const upsertNode = tools.find((t) => t.name === "upsert_flow_node")!;
    const batchRecords = tools.find((t) => t.name === "batch_upsert_node_records")!;

    // Reject unsupported type cleanly
    const bad = await upsertNode.execute("tc-bad", { type: "notion_fake", change_summary: "test" });
    assert.equal((bad as any).isError, true);

    // Instantiate custom blueprint
    const okNode = await upsertNode.execute("tc-ok", {
      id: `node-${bpId}`,
      type: bpId,
      title: "v2.4 上线门禁",
      change_summary: "添加上线门禁节点",
    });
    assert.equal((okNode as any).isError, false);

    // Batch populate structured records into PostgreSQL node_records
    const fillRes = await batchRecords.execute("tc-fill", {
      node_id: `node-${bpId}`,
      change_summary: "初始化 2 条上线检查项",
      records: [
        {
          group_key: "发版前",
          title: "数据库迁移回滚演练完成",
          status: "passed",
          owner_name: "Anner",
          payload: { severity: "P0" },
        },
        {
          group_key: "灰度观测",
          title: "10% 灰度错误率低于 0.05%",
          status: "pending",
          owner_name: "Levy",
          payload: { severity: "P0" },
        },
      ],
    });
    assert.equal((fillRes as any).isError, false);

    const rows = await listNodeRecords(projectId, `node-${bpId}`);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].payload.severity, "P0");

    const topo = await readTopology(slug);
    assert.ok(topo.nodes.some((n) => n.id === `node-${bpId}`));

    // Verify conversation trace + separate before/after DAG snapshots & diff
    const beforeSnap = await captureDagSnapshot(slug, "before");
    assert.ok(beforeSnap && beforeSnap.id.startsWith("snap-"));
    const traceId = await startConversationTrace({
      jobId: "job-test-1",
      slug,
      sessionId: "canvas:molecule:node-test",
      actorId: "u-anner",
      actorName: "Anner",
      canvasKind: "molecule",
      canvasNodeId: `node-${bpId}`,
      canvasTitle: "v2.4 上线门禁",
      canvasDepth: 1,
      breadcrumb: ["自由分子测试", "v2.4 上线门禁"],
      focusContext: { canvasKind: "molecule", canvasNodeId: `node-${bpId}` },
      userInput: "追加一条回滚检查项",
      decoratedPrompt: "[当前画布: v2.4 上线门禁]\n追加一条回滚检查项",
      modelLabel: "test-model",
      beforeSnapshot: beforeSnap,
    });
    assert.ok(traceId && traceId.startsWith("trc-"));

    // Mutate DAG by adding a child DAG node under node-${bpId}
    const upsertChild = tools.find((t) => t.name === "upsert_dag_child_node")!;
    const childRes = await upsertChild.execute("tc-child", {
      parent_node_id: `node-${bpId}`,
      type: bpId,
      title: "生产灰度子检查台",
      change_summary: "挂接下级 DAG 子画布",
    });
    assert.equal((childRes as any).isError, false);

    await finishConversationTrace({
      traceId: traceId!,
      slug,
      status: "completed",
      assistantOutput: "已添加下级 DAG 子画布",
      toolCalls: [
        {
          toolCallId: "tc-child",
          toolName: "upsert_dag_child_node",
          label: "挂接子画布",
          args: { parent_node_id: `node-${bpId}`, title: "生产灰度子检查台" },
          resultSummary: "ok",
          isError: false,
          durationMs: 12,
        },
      ],
      blockedCalls: [],
      mutatedBoards: ["topology"],
      mutatedEntityIds: [`node-${bpId}`],
      beforeSnapshot: beforeSnap,
      startedAtMs: Date.now() - 50,
    });

    const traces = await listConversationTraces(slug);
    assert.equal(traces.length, 1);
    assert.equal(traces[0].dagChanged, true);
    assert.equal(traces[0].dagDiff.addedNodes.length, 1);
    assert.equal(traces[0].dagDiff.addedNodes[0].title, "生产灰度子检查台");

    const detail = await getConversationTraceDetail(slug, traceId!);
    assert.ok(detail?.beforeSnapshot && detail?.afterSnapshot);
    assert.notEqual(detail.beforeSnapshot.dagHash, detail.afterSnapshot.dagHash);
    assert.equal(detail.afterSnapshot.snapshot.childNodes.length, 1);
  } finally {
    await deleteCustomBlueprint(bpId);
    await dbQuery("DELETE FROM projects WHERE slug = $1", [slug]);
  }
});

test("PostgreSQL 17: canvas drop-file document node -> integrate_document_node_into_dag & deterministic fallback", async () => {
  const slug = `pg-drop-${Date.now().toString(36)}`;
  await createProjectFolder({ slug, name: "拖文件DAG测试", createdBy: "Anner" });
  const projectId = (await getProjectIdBySlug(slug))!;
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "moot-drop-test-"));

  try {
    // 1. Default L0 panoramic topology has all 5 core nodes
    const topoInit = await readTopology(slug);
    assert.equal(topoInit.nodes.length, 5);
    assert.ok(topoInit.nodes.some((n) => n.id === "node-bitbucket"));

    // 2. Simulate dropping a Markdown design doc -> instant analyzing node
    const mdPath = path.join(tmpDir, "payment-retry-design.md");
    await fs.writeFile(
      mdPath,
      "# 支付回调重试与死信补偿方案\n\n作者：Levy\n\n## 1. 背景\n解决第三方支付回调网络超时问题。\n\n## 2. 指数退避重试队列\n失败后按 1m / 5m / 15m 重试，超过 5 次进死信表告警。\n",
      "utf-8"
    );
    const stat = await fs.stat(mdPath);
    const nodeId = "doc-payment-retry-t1";
    const ingest = await ingestProjectUpload({
      projectId,
      slug,
      uploadedBy: "Levy",
      tempFilePath: mdPath,
      originalName: "payment-retry-design.md",
      sizeBytes: stat.size,
      scopeNodeId: "root",
      ingestAsDocumentNodeId: nodeId,
      createFallbackDocument: true,
    });
    assert.ok(ingest.document && ingest.document.sectionCount >= 2);

    await upsertDagNode(slug, {
      id: nodeId,
      type: "document",
      parentNodeId: null,
      title: ingest.inferredTitle,
      subtitle: `${ingest.classification.categoryLabel} · Levy`,
      accent: ingest.classification.accent,
      position: { x: 20, y: 448 },
      size: { w: 288, h: 218 },
      status: "analyzing",
      uploadId: ingest.upload.id,
      documentId: ingest.document!.id,
      config: { fileName: "payment-retry-design.md", author: "Levy", analysisStatus: "analyzing" },
    });

    // 3. Moot calls integrate_document_node_into_dag
    const tools = createMootTools({ slug, actorName: "Moot" });
    const integrate = tools.find((t) => t.name === "integrate_document_node_into_dag")!;
    const res = await integrate.execute("tc-drop-1", {
      node_id: nodeId,
      title: "支付回调重试与死信方案",
      subtitle: "技术方案 · Levy",
      doc_category: "design",
      author: "Levy",
      domain_id: "domain-payment",
      domain_name: "支付回调与验签域",
      summary: "针对第三方支付通道超时抖动引入指数退避重试与死信补偿。",
      tags: ["支付重试", "死信队列"],
      accent: "emerald",
      suggested_placement: "keep",
      edges: [
        { from: "node-prd", to: nodeId, label: "需求细化", kind: "flow" },
        { from: nodeId, to: "node-architecture", label: "支付域方案输入", kind: "flow" },
      ],
      analysis_summary: "已识别为 Levy 编写的支付域技术设计并关联 PRD 与架构。",
    });
    assert.equal((res as any).isError, false);

    const updatedNode = await getDagNodeById(slug, nodeId);
    assert.equal(updatedNode?.status, "materialized");
    assert.equal(updatedNode?.title, "支付回调重试与死信方案");
    assert.equal(updatedNode?.config?.domainName, "支付回调与验签域");

    const topoAfter = await readTopology(slug);
    assert.ok(topoAfter.edges.some((e) => e.from === "node-prd" && e.to === nodeId));
    assert.ok(topoAfter.edges.some((e) => e.from === nodeId && e.to === "node-architecture"));

    // 4. Verify deterministic fallback materializer converges an analyzing PDF node gracefully
    const pdfPath = path.join(tmpDir, "api-spec.pdf");
    await fs.writeFile(
      pdfPath,
      "%PDF-1.4\n1 0 obj << /Type /Page >>\n(OpenAPI Payment Callback Contract) Tj\nendobj\n%%EOF",
      "latin1"
    );
    const pdfStat = await fs.stat(pdfPath);
    const pdfNodeId = "doc-api-spec-fb";
    const pdfIngest = await ingestProjectUpload({
      projectId,
      slug,
      uploadedBy: "Anner",
      tempFilePath: pdfPath,
      originalName: "api-spec.pdf",
      sizeBytes: pdfStat.size,
      scopeNodeId: "root",
      ingestAsDocumentNodeId: pdfNodeId,
      createFallbackDocument: true,
    });
    await upsertDagNode(slug, {
      id: pdfNodeId,
      type: "document",
      parentNodeId: null,
      title: pdfIngest.inferredTitle,
      subtitle: "PDF 文档 · Anner",
      accent: "slate",
      position: { x: 350, y: 580 },
      size: { w: 288, h: 218 },
      status: "analyzing",
      uploadId: pdfIngest.upload.id,
      documentId: pdfIngest.document?.id || null,
      config: { fileName: "api-spec.pdf", analysisStatus: "analyzing" },
    });

    const didFallback = await fallbackMaterializeDroppedNode(slug, pdfNodeId, pdfIngest, "LLM offline");
    assert.equal(didFallback, true);
    const fbNode = await getDagNodeById(slug, pdfNodeId);
    assert.equal(fbNode?.status, "materialized");
    assert.equal(fbNode?.config?.analysisStatus, "fallback");
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
    await dbQuery("DELETE FROM projects WHERE slug = $1", [slug]);
  }
});
