import test from "node:test";
import assert from "node:assert/strict";
import {
  computeSpatialLayout,
  countLayerEdgeCrossings,
  edgeHitsAnyObstacle,
  enforceZeroOverlap,
  findOverlappingNodePairs,
  L0_DOC_CARD_H,
  L0_DOC_CARD_W,
  L0_DOC_GAP_Y,
  L0_MAILBOX_GAP_Y,
  L0_MAILBOX_H,
  L0_MAILBOX_W,
  L0_SPINE_CARD_H,
  L0_SPINE_CARD_W,
  L0_SPINE_GAP_X,
  routeSpatialEdges,
  type LayoutEdgeInput,
  type LayoutNodeInput,
} from "../src/layout/spatial-layout.js";
import { buildDefaultTopology } from "../src/store/project-store.js";

test("L0 Root Spine: strictly aligns 4 equal-size spine cards + centered mailbox island with zero overlap", () => {
  const topo = buildDefaultTopology();
  const layout = computeSpatialLayout({
    mode: "l0-root",
    nodes: topo.nodes.map((n) => ({ id: n.id, type: n.type, size: n.size })),
    edges: topo.edges,
  });

  const prd = layout.positions.get("node-prd")!;
  const arch = layout.positions.get("node-architecture")!;
  const tasks = layout.positions.get("node-tasks")!;
  const bb = layout.positions.get("node-bitbucket")!;
  const mb = layout.positions.get("node-mailbox")!;

  // Row 1: exact equal size & exact y=0 horizontal datum
  for (const card of [prd, arch, tasks, bb]) {
    assert.equal(card.y, 0);
    assert.equal(card.w, L0_SPINE_CARD_W);
    assert.equal(card.h, L0_SPINE_CARD_H);
  }
  assert.equal(prd.x, 0);
  assert.equal(arch.x, L0_SPINE_CARD_W + L0_SPINE_GAP_X);
  assert.equal(tasks.x, 2 * (L0_SPINE_CARD_W + L0_SPINE_GAP_X));
  assert.equal(bb.x, 3 * (L0_SPINE_CARD_W + L0_SPINE_GAP_X));

  // Row 2: centered horizontal mailbox island with generous gapY
  const spineCenterX = (bb.x + bb.w) / 2;
  assert.equal(mb.w, L0_MAILBOX_W);
  assert.equal(mb.h, L0_MAILBOX_H);
  assert.equal(mb.y, L0_SPINE_CARD_H + L0_MAILBOX_GAP_Y);
  assert.equal(mb.x + mb.w / 2, spineCenterX);

  assert.deepEqual(findOverlappingNodePairs(layout.nodes, 24), []);
});

test("L0 Edge Routing: 3 primary spine lines + collision-free staggered corridors for all 8 edges", () => {
  const topo = buildDefaultTopology();
  const layout = computeSpatialLayout({
    mode: "l0-root",
    nodes: topo.nodes.map((n) => ({ id: n.id, type: n.type, size: n.size })),
    edges: topo.edges,
  });

  const routed = routeSpatialEdges(layout.nodes, topo.edges, { mode: "l0-root" });
  assert.equal(routed.length, 8);

  const primary = routed.filter((r) => r.tier === "primary");
  const secondary = routed.filter((r) => r.tier === "secondary");
  assert.equal(primary.length, 3);
  assert.equal(secondary.length, 5);

  for (const r of primary) {
    assert.equal(r.routeKind, "spine", `${r.edge.id} should route as crisp spine line`);
  }

  const archToMb = routed.find((r) => r.edge.id === "edge-arch-mailbox")!;
  const mbToTasks = routed.find((r) => r.edge.id === "edge-mailbox-tasks")!;
  const prdToMb = routed.find((r) => r.edge.id === "edge-prd-mailbox")!;
  const fbTasks = routed.find((r) => r.edge.id === "edge-tasks-feedback")!;
  const fbBb = routed.find((r) => r.edge.id === "edge-bitbucket-feedback")!;

  assert.equal(archToMb.routeKind, "vertical");
  assert.equal(mbToTasks.routeKind, "vertical");
  assert.equal(prdToMb.routeKind, "elbow");
  assert.equal(fbTasks.routeKind, "corridor-top");
  assert.equal(fbBb.routeKind, "corridor-top");
  // Concentric rainbow nesting: shorter-span feedback sits strictly inside longer-span feedback with zero crossings
  assert.ok(
    fbTasks.labelY > fbBb.labelY + 20,
    `shorter feedback (${fbTasks.labelY}) must sit inside/below longer feedback (${fbBb.labelY})`
  );
  const tasksArrivalX = fbTasks.points[fbTasks.points.length - 1].x;
  const bbArrivalX = fbBb.points[fbBb.points.length - 1].x;
  assert.ok(
    bbArrivalX < tasksArrivalX - 10,
    `outer feedback arrival (${bbArrivalX}) must land strictly left of inner feedback arrival (${tasksArrivalX}) so stems never cross`
  );

  for (const r of routed) {
    assert.equal(
      edgeHitsAnyObstacle(r, layout.nodes, 4),
      false,
      `L0 edge ${r.edge.id} (${r.routeKind}) must never penetrate any intermediate card`
    );
  }
});

test("L0 Root Spine with top-level global documents stacks cleanly under Rank 0 without collisions", () => {
  const topo = buildDefaultTopology();
  const nodes: LayoutNodeInput[] = [
    ...topo.nodes.map((n) => ({ id: n.id, type: n.type, size: n.size })),
    { id: "doc-rfc-1", type: "document" },
    { id: "doc-rfc-2", type: "document" },
    { id: "doc-rfc-3", type: "document" },
  ];
  const edges: LayoutEdgeInput[] = [
    ...topo.edges,
    { id: "e-doc1-prd", from: "doc-rfc-1", to: "node-prd", label: "全局规范", kind: "flow" },
    { id: "e-doc2-arch", from: "doc-rfc-2", to: "node-architecture", label: "RFC 约束", kind: "event" },
  ];

  const layout = computeSpatialLayout({ mode: "l0-root", nodes, edges });
  const doc1 = layout.positions.get("doc-rfc-1")!;
  const doc2 = layout.positions.get("doc-rfc-2")!;
  const doc3 = layout.positions.get("doc-rfc-3")!;

  assert.equal(doc1.x, 0);
  assert.equal(doc2.x, 0);
  assert.equal(doc3.x, 0);
  assert.equal(doc1.w, L0_DOC_CARD_W);
  assert.equal(doc1.h, L0_DOC_CARD_H);
  assert.equal(doc1.y, L0_SPINE_CARD_H + L0_DOC_GAP_Y);
  assert.equal(doc2.y, doc1.y + L0_DOC_CARD_H + L0_DOC_GAP_Y);
  assert.equal(doc3.y, doc2.y + L0_DOC_CARD_H + L0_DOC_GAP_Y);

  assert.deepEqual(findOverlappingNodePairs(layout.nodes, 24), []);

  const routed = routeSpatialEdges(layout.nodes, edges, { mode: "l0-root" });
  for (const r of routed) {
    assert.equal(
      edgeHitsAnyObstacle(r, layout.nodes, 4),
      false,
      `L0+docs edge ${r.edge.id} (${r.routeKind}) must not intersect any card`
    );
  }
});

test("Generic Dynamic DAG: handles 1, 4, 8, and 12 nodes with zero overlap, determinism, and collision-free routing", () => {
  // 1 node
  const lay1 = computeSpatialLayout({
    mode: "dag",
    nodes: [{ id: "n1", type: "arch_component" }],
    edges: [],
  });
  assert.equal(lay1.nodes.length, 1);
  assert.deepEqual(findOverlappingNodePairs(lay1.nodes, 24), []);

  // 4 nodes (diamond + feedback cycle)
  const nodes4: LayoutNodeInput[] = [
    { id: "a", type: "arch_domain" },
    { id: "b", type: "arch_domain" },
    { id: "c", type: "arch_domain" },
    { id: "d", type: "arch_domain" },
  ];
  const edges4: LayoutEdgeInput[] = [
    { id: "e1", from: "a", to: "b", label: "API", kind: "api" },
    { id: "e2", from: "a", to: "c", label: "Event", kind: "event" },
    { id: "e3", from: "b", to: "d", label: "Write", kind: "flow" },
    { id: "e4", from: "c", to: "d", label: "Sync", kind: "sync" },
    { id: "e5", from: "d", to: "a", label: "Notify", kind: "event" }, // creates cycle!
  ];
  const lay4 = computeSpatialLayout({ mode: "dag", nodes: nodes4, edges: edges4 });
  assert.ok(lay4.feedbackEdgeIds.has("e5"), "cycle back-edge must be detected");
  assert.ok(lay4.positions.get("a")!.x < lay4.positions.get("b")!.x);
  assert.ok(lay4.positions.get("b")!.x < lay4.positions.get("d")!.x);
  assert.deepEqual(findOverlappingNodePairs(lay4.nodes, 24), []);
  for (const r of routeSpatialEdges(lay4.nodes, edges4, { mode: "dag" })) {
    assert.equal(edgeHitsAnyObstacle(r, lay4.nodes, 4), false, `4-node edge ${r.edge.id} pierced card`);
  }

  // 8 nodes (multi-rank DAG with skip edge Rank 0 -> Rank 3 + isolated doc)
  const nodes8: LayoutNodeInput[] = Array.from({ length: 8 }, (_, i) => ({
    id: `n${i + 1}`,
    type: i === 7 ? "document" : "arch_component",
  }));
  const edges8: LayoutEdgeInput[] = [
    { id: "e12", from: "n1", to: "n2", label: "step1" },
    { id: "e13", from: "n1", to: "n3", label: "step2" },
    { id: "e24", from: "n2", to: "n4", label: "step3" },
    { id: "e35", from: "n3", to: "n5", label: "step4" },
    { id: "e46", from: "n4", to: "n6", label: "step5" },
    { id: "e56", from: "n5", to: "n6", label: "step6" },
    { id: "e67", from: "n6", to: "n7", label: "step7" },
    { id: "e-skip", from: "n1", to: "n6", label: "跨层直连" },
    { id: "e-back", from: "n7", to: "n2", label: "异常回流", kind: "feedback" },
  ];
  const lay8a = computeSpatialLayout({ mode: "dag", nodes: nodes8, edges: edges8 });
  const lay8b = computeSpatialLayout({
    mode: "dag",
    nodes: [...nodes8].reverse(),
    edges: [...edges8].reverse(),
  });
  // Strict determinism regardless of input array order
  for (const n of nodes8) {
    assert.deepEqual(lay8a.positions.get(n.id), lay8b.positions.get(n.id));
  }
  assert.deepEqual(findOverlappingNodePairs(lay8a.nodes, 24), []);
  for (const r of routeSpatialEdges(lay8a.nodes, edges8, { mode: "dag" })) {
    assert.equal(
      edgeHitsAnyObstacle(r, lay8a.nodes, 4),
      false,
      `8-node edge ${r.edge.id} (${r.routeKind}) pierced card`
    );
  }

  // 12 nodes (4 layers x 3 rows with skip edges + feedback edges)
  const nodes12: LayoutNodeInput[] = Array.from({ length: 12 }, (_, i) => ({
    id: `m-${String(i + 1).padStart(2, "0")}`,
    type: "arch_component",
  }));
  const edges12: LayoutEdgeInput[] = [
    { id: "f1", from: "m-01", to: "m-04", label: "a" },
    { id: "f2", from: "m-02", to: "m-05", label: "b" },
    { id: "f3", from: "m-03", to: "m-06", label: "c" },
    { id: "f4", from: "m-04", to: "m-07", label: "d" },
    { id: "f5", from: "m-05", to: "m-08", label: "e" },
    { id: "f6", from: "m-06", to: "m-09", label: "f" },
    { id: "f7", from: "m-07", to: "m-10", label: "g" },
    { id: "f8", from: "m-08", to: "m-11", label: "h" },
    { id: "f9", from: "m-09", to: "m-12", label: "i" },
    { id: "f-skip-mid", from: "m-02", to: "m-11", label: "中层跨跳" },
    { id: "f-back-top", from: "m-10", to: "m-01", label: "顶层回流", kind: "feedback" },
    { id: "f-back-mid", from: "m-11", to: "m-05", label: "中层回流", kind: "feedback" },
  ];
  const lay12 = computeSpatialLayout({ mode: "dag", nodes: nodes12, edges: edges12 });
  assert.equal(lay12.nodes.length, 12);
  assert.deepEqual(findOverlappingNodePairs(lay12.nodes, 24), []);
  for (const r of routeSpatialEdges(lay12.nodes, edges12, { mode: "dag" })) {
    assert.equal(
      edgeHitsAnyObstacle(r, lay12.nodes, 4),
      false,
      `12-node edge ${r.edge.id} (${r.routeKind}) pierced card`
    );
  }
});

test("Barycenter heuristic eliminates avoidable crossings between adjacent DAG layers", () => {
  // Alphabetical ordering puts L0=[a1, a2] and L1=[b1, b2], while edges are a1->b2 and a2->b1 (1 crossing)
  const nodes: LayoutNodeInput[] = [
    { id: "a1", type: "arch_component" },
    { id: "a2", type: "arch_component" },
    { id: "b1", type: "arch_component" },
    { id: "b2", type: "arch_component" },
  ];
  const edges: LayoutEdgeInput[] = [
    { id: "e1", from: "a1", to: "b2", label: "x" },
    { id: "e2", from: "a2", to: "b1", label: "y" },
  ];
  const layout = computeSpatialLayout({ mode: "dag", nodes, edges });
  const crossings = countLayerEdgeCrossings(layout.layers, edges);
  assert.equal(crossings, 0, "barycenter sweep should untangle crossing edges to 0");
});

test("enforceZeroOverlap guarantees non-overlapping bounding boxes even on colliding inputs", () => {
  const colliding = [
    { id: "a", x: 100, y: 100, w: 264, h: 176 },
    { id: "b", x: 110, y: 120, w: 264, h: 176 },
    { id: "c", x: 120, y: 140, w: 264, h: 176 },
    { id: "d", x: 100, y: 100, w: 460, h: 76 },
  ];
  const resolved = enforceZeroOverlap(colliding, 24);
  assert.deepEqual(findOverlappingNodePairs(resolved, 24), []);
});

test("Complex 8-domain multi-layer architecture DAG: zero overlap, collision-free routing, and primary/secondary tiering", () => {
  const nodes: LayoutNodeInput[] = [
    { id: "dom-ui", type: "arch_domain", size: { w: 282, h: 176 }, rankHint: 0 },
    { id: "dom-biz", type: "arch_domain", size: { w: 282, h: 176 }, rankHint: 1 },
    { id: "dom-sched", type: "arch_domain", size: { w: 282, h: 176 }, rankHint: 1 },
    { id: "dom-exec", type: "arch_domain", size: { w: 282, h: 176 }, rankHint: 1 },
    { id: "dom-tools", type: "arch_domain", size: { w: 282, h: 176 }, rankHint: 1 },
    { id: "dom-engine", type: "arch_domain", size: { w: 282, h: 176 }, rankHint: 2 },
    { id: "dom-infra", type: "arch_domain", size: { w: 282, h: 176 }, rankHint: 2 },
    { id: "dom-shared", type: "arch_domain", size: { w: 282, h: 176 }, rankHint: 2 },
  ];
  const edges: LayoutEdgeInput[] = [
    { id: "e1", from: "dom-ui", to: "dom-biz", label: "命令请求", kind: "api" },
    { id: "e2", from: "dom-ui", to: "dom-shared", label: "路由契约", kind: "shared" },
    { id: "e3", from: "dom-biz", to: "dom-sched", label: "提交任务", kind: "api" },
    { id: "e4", from: "dom-biz", to: "dom-shared", label: "身份鉴权", kind: "shared" },
    { id: "e5", from: "dom-sched", to: "dom-exec", label: "持锁拉起", kind: "api" },
    { id: "e6", from: "dom-exec", to: "dom-tools", label: "工具绑定", kind: "api" },
    { id: "e7", from: "dom-exec", to: "dom-engine", label: "循环驱动", kind: "api" },
    { id: "e8", from: "dom-tools", to: "dom-infra", label: "沙箱读写", kind: "data" },
    { id: "e9", from: "dom-engine", to: "dom-infra", label: "模型通道", kind: "api" },
    { id: "e10", from: "dom-exec", to: "dom-infra", label: "账本落盘", kind: "data" },
    { id: "e11", from: "dom-infra", to: "dom-ui", label: "实时推送", kind: "event" },
    { id: "e12", from: "dom-exec", to: "dom-biz", label: "终态回执", kind: "event" },
  ];

  const layA = computeSpatialLayout({
    mode: "dag",
    nodes,
    edges,
    gapX: 112,
    gapY: 50,
    defaultWidth: 282,
    defaultHeight: 176,
  });
  const layB = computeSpatialLayout({
    mode: "dag",
    nodes: [...nodes].reverse(),
    edges: [...edges].reverse(),
    gapX: 112,
    gapY: 50,
    defaultWidth: 282,
    defaultHeight: 176,
  });

  assert.equal(layA.nodes.length, 8);
  assert.deepEqual(findOverlappingNodePairs(layA.nodes, 24), []);
  for (const n of nodes) {
    assert.deepEqual(layA.positions.get(n.id), layB.positions.get(n.id));
  }
  assert.ok(layA.positions.get("dom-ui")!.x < layA.positions.get("dom-biz")!.x);
  assert.ok(layA.positions.get("dom-biz")!.x < layA.positions.get("dom-sched")!.x);
  assert.ok(layA.positions.get("dom-sched")!.x < layA.positions.get("dom-exec")!.x);

  const routed = routeSpatialEdges(layA.nodes, edges, { mode: "dag" });
  assert.equal(routed.length, edges.length);
  for (const r of routed) {
    assert.equal(
      edgeHitsAnyObstacle(r, layA.nodes, 4),
      false,
      `8-domain edge ${r.edge.id} (${r.routeKind}) pierced an intermediate domain card`
    );
  }
  // Feedback return edges, outer-corridor skip edges, and shared cross-cutting elbows should be secondary
  const pushEdge = routed.find((r) => r.edge.id === "e11")!;
  assert.equal(pushEdge.tier, "secondary");
  const sharedEdges = routed.filter((r) => r.edge.kind === "shared");
  for (const se of sharedEdges) {
    assert.equal(se.tier, "secondary", `shared edge ${se.edge.id} should stay quiet at rest`);
  }
  const sharedElbows = sharedEdges.filter((r) => r.routeKind === "elbow");
  if (sharedElbows.length >= 2) {
    const endYs = new Set(sharedElbows.map((r) => Math.round(r.points[r.points.length - 1].y)));
    assert.equal(
      endYs.size,
      sharedElbows.length,
      "converging L-elbows onto the same target must stagger onto distinct horizontal tracks"
    );
  }
});

test("L2 Domain mode separates 5 sub-modules in upper DAG and 10 design docs in balanced lower gallery shelf", () => {
  const comps: LayoutNodeInput[] = [
    { id: "c1", type: "arch_component", size: { w: 290, h: 184 } },
    { id: "c2", type: "arch_component", size: { w: 290, h: 184 } },
    { id: "c3", type: "arch_component", size: { w: 290, h: 184 } },
    { id: "c4", type: "arch_component", size: { w: 290, h: 184 } },
    { id: "c5", type: "arch_component", size: { w: 290, h: 184 } },
  ];
  const docs: LayoutNodeInput[] = Array.from({ length: 10 }, (_, i) => ({
    id: `doc-${String(i + 1).padStart(2, "0")}`,
    type: "document",
    size: { w: L0_DOC_CARD_W, h: L0_DOC_CARD_H },
  }));
  const edges: LayoutEdgeInput[] = [
    { id: "ce1", from: "c1", to: "c2", label: "校验", kind: "api" },
    { id: "ce2", from: "c2", to: "c3", label: "执行", kind: "api" },
    { id: "ce3", from: "c2", to: "c4", label: "整形", kind: "data" },
    { id: "ce4", from: "c3", to: "c5", label: "挂载", kind: "api" },
    ...docs.map((d, i) => ({
      id: `de-${i}`,
      from: d.id,
      to: comps[i % comps.length].id,
      label: "设计规格",
      kind: "flow" as const,
    })),
  ];

  const layout = computeSpatialLayout({
    mode: "l2-domain",
    nodes: [...comps, ...docs],
    edges,
    gapX: 156,
    gapY: 50,
    defaultWidth: 290,
    defaultHeight: 184,
  });

  assert.equal(layout.nodes.length, 15);
  assert.deepEqual(findOverlappingNodePairs(layout.nodes, 24), []);

  const maxCompBottom = Math.max(
    ...comps.map((c) => {
      const p = layout.positions.get(c.id)!;
      return p.y + p.h;
    })
  );
  const minDocTop = Math.min(...docs.map((d) => layout.positions.get(d.id)!.y));
  assert.ok(
    minDocTop >= maxCompBottom + 80,
    `doc shelf (${minDocTop}) must sit cleanly below component DAG (${maxCompBottom})`
  );

  // Verify docs form a balanced multi-column grid (<= 4 rows for 10 docs, never a 10-row noodle!)
  const distinctDocYs = new Set(docs.map((d) => layout.positions.get(d.id)!.y));
  assert.ok(distinctDocYs.size >= 2 && distinctDocYs.size <= 4, `expected 2-4 doc rows, got ${distinctDocYs.size}`);

  const routed = routeSpatialEdges(layout.nodes, edges, { mode: "l2-domain" });
  for (const r of routed) {
    assert.equal(
      edgeHitsAnyObstacle(r, layout.nodes, 4),
      false,
      `L2 edge ${r.edge.id} (${r.routeKind}) pierced a card`
    );
  }
});
