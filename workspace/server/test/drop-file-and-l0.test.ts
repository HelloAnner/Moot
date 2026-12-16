import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDefaultTopology,
  pickNonOverlappingDropPosition,
} from "../src/store/project-store.js";
import { BUILTIN_BLUEPRINTS } from "../src/store/blueprint-store.js";
import {
  classifyDroppedFile,
  extractPdfTextBestEffort,
} from "../src/store/upload-store.js";
import { sanitizeNodeConfig } from "../src/nodes/registry.js";

test("L0 default panoramic topology includes 5 core R&D nodes and 8 non-overlapping edges", () => {
  const topo = buildDefaultTopology();
  const ids = topo.nodes.map((n) => n.id);
  assert.deepEqual(ids, [
    "node-prd",
    "node-architecture",
    "node-mailbox",
    "node-tasks",
    "node-bitbucket",
  ]);
  assert.equal(topo.edges.length, 8);

  // Verify zero bounding-box overlap among the 5 core L0 nodes
  for (let i = 0; i < topo.nodes.length; i++) {
    for (let j = i + 1; j < topo.nodes.length; j++) {
      const a = topo.nodes[i];
      const b = topo.nodes[j];
      const aw = a.size?.w || 300;
      const ah = a.size?.h || 248;
      const bw = b.size?.w || 300;
      const bh = b.size?.h || 248;
      const overlaps =
        a.position.x < b.position.x + bw &&
        a.position.x + aw > b.position.x &&
        a.position.y < b.position.y + bh &&
        a.position.y + ah > b.position.y;
      assert.equal(overlaps, false, `${a.id} should not overlap ${b.id}`);
    }
  }
});

test("BUILTIN_BLUEPRINTS defines multi-instance document blueprint across L0/L1/L2 scopes", () => {
  const docBp = BUILTIN_BLUEPRINTS.find((b) => b.id === "document");
  assert.ok(docBp, "document blueprint must be built-in");
  assert.equal(docBp.cardinality, "multi");
  assert.ok(docBp.allowedScopes.includes("root"));
  assert.ok(docBp.allowedScopes.includes("architecture"));
  assert.ok(docBp.allowedScopes.includes("domain"));

  const preserved = sanitizeNodeConfig(docBp, {
    fileName: "payment-retry.md",
    tags: ["支付重试", "幂等"],
    author: "Levy",
  });
  assert.deepEqual(preserved.tags, ["支付重试", "幂等"]);
  assert.equal(preserved.author, "Levy");
});

test("pickNonOverlappingDropPosition keeps clean drop coordinates and avoids node collisions", () => {
  const topo = buildDefaultTopology();
  const docSize = { w: 288, h: 218 };

  // Clean open coordinate below PRD should be kept verbatim
  const openPos = pickNonOverlappingDropPosition(topo.nodes, docSize, 0, 460);
  assert.deepEqual(openPos, { x: 0, y: 460 });

  // Dropping right on top of node-architecture (392, 12) must shift away without overlapping any node
  const shifted = pickNonOverlappingDropPosition(topo.nodes, docSize, 400, 30);
  assert.ok(shifted.x !== 400 || shifted.y !== 30);
  for (const n of topo.nodes) {
    const nw = n.size?.w || 300;
    const nh = n.size?.h || 248;
    const overlaps =
      shifted.x < n.position.x + nw &&
      shifted.x + docSize.w > n.position.x &&
      shifted.y < n.position.y + nh &&
      shifted.y + docSize.h > n.position.y;
    assert.equal(overlaps, false, `shifted drop should not overlap ${n.id}`);
  }
});

test("classifyDroppedFile and extractPdfTextBestEffort classify diverse file types safely", () => {
  assert.equal(classifyDroppedFile("openapi.yaml", ".yaml", "paths: /v1/orders").docCategory, "api_spec");
  assert.equal(classifyDroppedFile("order-architecture-adr.md", ".md", "# 领域架构设计").docCategory, "architecture");
  assert.equal(classifyDroppedFile("payment-retry-design.md", ".md", "# 支付重试技术方案").docCategory, "design");
  assert.equal(classifyDroppedFile("weekly-review-meeting.md", ".md", "# 评审会议纪要").docCategory, "meeting");
  assert.equal(classifyDroppedFile("spec.pdf", ".pdf", "").docCategory, "reference");

  const minimalPdf = Buffer.from(
    "%PDF-1.4\n1 0 obj << /Type /Page >>\n(Payment Retry Design Specification) Tj\nendobj\n%%EOF",
    "latin1"
  );
  const parsed = extractPdfTextBestEffort(minimalPdf);
  assert.equal(parsed.pageCount, 1);
  assert.match(parsed.extractedText, /Payment Retry Design Specification/);

  // Corrupt binary buffer must never throw
  const garbage = extractPdfTextBestEffort(Buffer.from([0x00, 0xff, 0x13, 0x88]));
  assert.equal(typeof garbage.extractedText, "string");
});
