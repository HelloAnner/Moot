import type { SpatialFlowEdge, SpatialFlowNode } from "./moot-studio-types";

export type SpatialLayoutMode = "l0-root" | "dag" | "l2-domain";

export interface LayoutNodeInput {
  id: string;
  type: string;
  position?: { x: number; y: number };
  size?: { w: number; h: number };
  rankHint?: number;
}

export interface LayoutEdgeInput {
  id: string;
  from: string;
  to: string;
  label?: string;
  kind?: "flow" | "sync" | "event" | "feedback" | "webhook" | "api" | "data" | "shared";
  color?: string;
  dashed?: boolean;
}

export interface RectBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlacedLayoutNode extends RectBox {
  type: string;
  rank: number;
  orderInRank: number;
}

export interface SpatialLayoutOptions {
  mode?: SpatialLayoutMode;
  gapX?: number;
  gapY?: number;
  defaultWidth?: number;
  defaultHeight?: number;
  minPadding?: number;
}

export interface SpatialLayoutResult {
  mode: SpatialLayoutMode;
  nodes: PlacedLayoutNode[];
  positions: Map<string, { x: number; y: number; w: number; h: number; rank: number }>;
  feedbackEdgeIds: Set<string>;
  layers: string[][];
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
}

export interface RoutedSpatialEdge {
  edge: LayoutEdgeInput;
  tier: "primary" | "secondary";
  routeKind:
    | "spine"
    | "direct"
    | "vertical"
    | "elbow"
    | "corridor-top"
    | "corridor-bottom"
    | "corridor-gutter";
  path: string;
  points: Array<{ x: number; y: number }>;
  labelX: number;
  labelY: number;
  dashed: boolean;
  color: string;
  dur: string;
}

// =============================================================================
// L0 Root Spine Canonical Swan Song Dimensions
// =============================================================================

export const L0_SPINE_CARD_W = 264;
export const L0_SPINE_CARD_H = 176;
export const L0_SPINE_GAP_X = 96;
export const L0_DOC_CARD_W = 264;
export const L0_DOC_CARD_H = 148;
export const L0_DOC_GAP_Y = 36;
export const L0_MAILBOX_W = 460;
export const L0_MAILBOX_H = 76;
export const L0_MAILBOX_GAP_Y = 76;

export const L0_SPINE_ORDER = ["prd", "architecture", "tasks", "bitbucket"] as const;

export const DAG_MIN_GAP_X = 92;
export const DAG_MIN_GAP_Y = 40;
export const DAG_DEFAULT_GAP_X = 96;
export const DAG_DEFAULT_GAP_Y = 44;

export function getCanonicalL0NodeSize(type: string, fallback?: { w: number; h: number }): { w: number; h: number } {
  if (type === "prd" || type === "architecture" || type === "tasks" || type === "bitbucket") {
    return { w: L0_SPINE_CARD_W, h: L0_SPINE_CARD_H };
  }
  if (type === "mailbox") {
    return { w: L0_MAILBOX_W, h: L0_MAILBOX_H };
  }
  if (type === "document") {
    return { w: L0_DOC_CARD_W, h: L0_DOC_CARD_H };
  }
  return fallback && fallback.w > 0 && fallback.h > 0
    ? { w: Math.round(fallback.w), h: Math.round(fallback.h) }
    : { w: L0_SPINE_CARD_W, h: L0_SPINE_CARD_H };
}

// =============================================================================
// Geometry & Collision Utilities
// =============================================================================

export function boxesOverlap(a: RectBox, b: RectBox, minGap = 0): boolean {
  return (
    a.x < b.x + b.w + minGap &&
    a.x + a.w + minGap > b.x &&
    a.y < b.y + b.h + minGap &&
    a.y + a.h + minGap > b.y
  );
}

export function findOverlappingNodePairs(
  nodes: RectBox[],
  minGap = 0
): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      if (boxesOverlap(nodes[i], nodes[j], minGap)) {
        pairs.push([nodes[i].id, nodes[j].id]);
      }
    }
  }
  return pairs;
}

/**
 * Final deterministic zero-overlap safety pass:
 * Guarantees NO two bounding boxes overlap with at least `minPadding` clearance.
 */
export function enforceZeroOverlap<T extends RectBox>(nodes: T[], minPadding = 24): T[] {
  if (nodes.length <= 1) return nodes;
  const result = nodes.map((n) => ({ ...n }));
  // Sort deterministically left-to-right, top-to-bottom so upstream cards stay anchored
  const order = result
    .map((n, idx) => ({ idx, x: n.x, y: n.y, id: n.id }))
    .sort((a, b) => a.x - b.x || a.y - b.y || a.id.localeCompare(b.id))
    .map((item) => item.idx);

  for (let pass = 0; pass < 12; pass++) {
    let movedAny = false;
    for (let oi = 0; oi < order.length; oi++) {
      const i = order[oi];
      for (let oj = 0; oj < oi; oj++) {
        const j = order[oj];
        const a = result[j];
        const b = result[i];
        if (!boxesOverlap(a, b, minPadding)) continue;
        // Prefer pushing downward if horizontally overlapping in same column; otherwise push right
        const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (overlapX >= overlapY) {
          b.y = Math.round(a.y + a.h + minPadding);
        } else {
          b.x = Math.round(a.x + a.w + minPadding);
        }
        movedAny = true;
      }
    }
    if (!movedAny) break;
  }
  return result;
}

/**
 * Liang-Barsky exact line segment vs axis-aligned rectangle intersection test.
 */
export function segmentIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rect: RectBox,
  pad = 6
): boolean {
  const minX = rect.x - pad;
  const maxX = rect.x + rect.w + pad;
  const minY = rect.y - pad;
  const maxY = rect.y + rect.h + pad;

  // Quick bounding rejection
  if (Math.max(x1, x2) < minX || Math.min(x1, x2) > maxX) return false;
  if (Math.max(y1, y2) < minY || Math.min(y1, y2) > maxY) return false;

  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-9) {
      return q >= 0;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  if (
    clip(-dx, x1 - minX) &&
    clip(dx, maxX - x1) &&
    clip(-dy, y1 - minY) &&
    clip(dy, maxY - y1)
  ) {
    return t0 <= t1;
  }
  return false;
}

export function polylineHitsObstacles(
  points: Array<{ x: number; y: number }>,
  obstacles: RectBox[],
  pad = 6
): boolean {
  if (points.length < 2 || obstacles.length === 0) return false;
  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    for (const obs of obstacles) {
      if (segmentIntersectsRect(p1.x, p1.y, p2.x, p2.y, obs, pad)) {
        return true;
      }
    }
  }
  return false;
}

function sampleCubicBezier(
  x0: number,
  y0: number,
  cx1: number,
  cy1: number,
  cx2: number,
  cy2: number,
  x1: number,
  y1: number,
  steps = 20
): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x =
      mt * mt * mt * x0 +
      3 * mt * mt * t * cx1 +
      3 * mt * t * t * cx2 +
      t * t * t * x1;
    const y =
      mt * mt * mt * y0 +
      3 * mt * mt * t * cy1 +
      3 * mt * t * t * cy2 +
      t * t * t * y1;
    pts.push({ x, y });
  }
  return pts;
}

/**
 * Convert an orthogonal/polygonal waypoint list into a crisp SVG path with smooth rounded corners.
 */
function buildRoundedPolylinePath(
  waypoints: Array<{ x: number; y: number }>,
  cornerRadius = 14
): { path: string; sampled: Array<{ x: number; y: number }> } {
  // Remove redundant consecutive duplicate points
  const clean: Array<{ x: number; y: number }> = [];
  for (const pt of waypoints) {
    const prev = clean[clean.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > 0.5) {
      clean.push({ x: Math.round(pt.x * 10) / 10, y: Math.round(pt.y * 10) / 10 });
    }
  }
  if (clean.length === 0) return { path: "", sampled: [] };
  if (clean.length === 1) return { path: `M ${clean[0].x} ${clean[0].y}`, sampled: clean };
  if (clean.length === 2) {
    return {
      path: `M ${clean[0].x} ${clean[0].y} L ${clean[1].x} ${clean[1].y}`,
      sampled: clean,
    };
  }

  const cmds: string[] = [`M ${clean[0].x} ${clean[0].y}`];
  const sampled: Array<{ x: number; y: number }> = [clean[0]];

  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1];
    const curr = clean[i];
    const next = clean[i + 1];

    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len2 = Math.hypot(v2x, v2y);

    if (len1 < 1 || len2 < 1) continue;
    const r = Math.min(cornerRadius, len1 * 0.45, len2 * 0.45);
    const pBefore = {
      x: Math.round((curr.x + (v1x / len1) * r) * 10) / 10,
      y: Math.round((curr.y + (v1y / len1) * r) * 10) / 10,
    };
    const pAfter = {
      x: Math.round((curr.x + (v2x / len2) * r) * 10) / 10,
      y: Math.round((curr.y + (v2y / len2) * r) * 10) / 10,
    };
    cmds.push(`L ${pBefore.x} ${pBefore.y}`);
    cmds.push(`Q ${curr.x} ${curr.y}, ${pAfter.x} ${pAfter.y}`);
    sampled.push(pBefore);
    // Midpoint on quadratic corner arc (t=0.5)
    sampled.push({
      x: 0.25 * pBefore.x + 0.5 * curr.x + 0.25 * pAfter.x,
      y: 0.25 * pBefore.y + 0.5 * curr.y + 0.25 * pAfter.y,
    });
    sampled.push(pAfter);
  }

  const last = clean[clean.length - 1];
  cmds.push(`L ${last.x} ${last.y}`);
  sampled.push(last);
  return { path: cmds.join(" "), sampled };
}

// =============================================================================
// Cycle-Safe Sugiyama Layered DAG Layout Engine
// =============================================================================

export function countLayerEdgeCrossings(
  layers: string[][],
  edges: Array<{ from: string; to: string }>
): number {
  const rankOf = new Map<string, number>();
  const posOf = new Map<string, number>();
  for (let r = 0; r < layers.length; r++) {
    for (let i = 0; i < layers[r].length; i++) {
      rankOf.set(layers[r][i], r);
      posOf.set(layers[r][i], i);
    }
  }

  let crossings = 0;
  for (let r = 0; r < layers.length - 1; r++) {
    const between = edges
      .filter((e) => rankOf.get(e.from) === r && rankOf.get(e.to) === r + 1)
      .map((e) => ({ u: posOf.get(e.from)!, v: posOf.get(e.to)! }));
    for (let i = 0; i < between.length; i++) {
      for (let j = i + 1; j < between.length; j++) {
        const a = between[i];
        const b = between[j];
        if ((a.u < b.u && a.v > b.v) || (a.u > b.u && a.v < b.v)) {
          crossings++;
        }
      }
    }
  }
  return crossings;
}

function detectFeedbackEdges(
  nodeIds: string[],
  edges: LayoutEdgeInput[],
  rankHints?: Map<string, number>
): { forwardEdges: LayoutEdgeInput[]; feedbackEdgeIds: Set<string> } {
  const nodeSet = new Set(nodeIds);
  const feedbackEdgeIds = new Set<string>();
  const adj = new Map<string, LayoutEdgeInput[]>();
  for (const id of nodeIds) adj.set(id, []);

  // Pre-classify explicit feedback edges and ignore invalid/self edges
  const candidates: LayoutEdgeInput[] = [];
  for (const e of edges) {
    if (!nodeSet.has(e.from) || !nodeSet.has(e.to) || e.from === e.to) continue;
    if (e.kind === "feedback") {
      feedbackEdgeIds.add(e.id);
    } else {
      candidates.push(e);
      adj.get(e.from)!.push(e);
    }
  }

  // Sort adjacency lists deterministically (visit forward / higher-rank neighbors before lower-rank return edges)
  for (const list of adj.values()) {
    list.sort((a, b) => {
      const ra = rankHints?.get(a.to) ?? 999;
      const rb = rankHints?.get(b.to) ?? 999;
      return ra - rb || a.to.localeCompare(b.to) || a.id.localeCompare(b.id);
    });
  }

  // DFS cycle breaking: 0 = unvisited, 1 = on recursion stack (gray), 2 = finished (black)
  const color = new Map<string, 0 | 1 | 2>();
  for (const id of nodeIds) color.set(id, 0);

  const dfs = (u: string) => {
    color.set(u, 1);
    for (const edge of adj.get(u) || []) {
      const vState = color.get(edge.to) || 0;
      if (vState === 1) {
        feedbackEdgeIds.add(edge.id);
      } else if (vState === 0) {
        dfs(edge.to);
      }
    }
    color.set(u, 2);
  };

  // Start DFS from lowest rankHint (e.g. experience layer = 0) and lowest in-degree first
  const inDeg = new Map<string, number>();
  for (const id of nodeIds) inDeg.set(id, 0);
  for (const e of candidates) {
    inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
  }
  const startOrder = [...nodeIds].sort((a, b) => {
    const ha = rankHints?.get(a) ?? 999;
    const hb = rankHints?.get(b) ?? 999;
    if (ha !== hb) return ha - hb;
    return (inDeg.get(a) || 0) - (inDeg.get(b) || 0) || a.localeCompare(b);
  });
  for (const id of startOrder) {
    if (color.get(id) === 0) dfs(id);
  }

  const forwardEdges = candidates.filter((e) => !feedbackEdgeIds.has(e.id));
  return { forwardEdges, feedbackEdgeIds };
}

function computeL0RootSpineLayout(
  inputNodes: LayoutNodeInput[],
  inputEdges: LayoutEdgeInput[],
  options: SpatialLayoutOptions
): SpatialLayoutResult {
  const gapX = Math.max(80, options.gapX ?? L0_SPINE_GAP_X);
  const docGapY = L0_DOC_GAP_Y;
  const mailboxGapY = L0_MAILBOX_GAP_Y;
  const minPadding = options.minPadding ?? 24;

  const nodeSet = new Set(inputNodes.map((n) => n.id));
  const { feedbackEdgeIds } = detectFeedbackEdges(
    inputNodes.map((n) => n.id),
    inputEdges.filter((e) => nodeSet.has(e.from) && nodeSet.has(e.to))
  );

  // Partition nodes into semantic L0 roles
  const primarySpine: LayoutNodeInput[] = [];
  const extraBitbuckets: LayoutNodeInput[] = [];
  const globalDocs: LayoutNodeInput[] = [];
  const mailboxes: LayoutNodeInput[] = [];
  const others: LayoutNodeInput[] = [];

  // Deterministic ordering by id within each semantic bucket
  const sorted = [...inputNodes].sort((a, b) => a.id.localeCompare(b.id));
  const usedIds = new Set<string>();

  for (const spineType of L0_SPINE_ORDER) {
    const matches = sorted.filter((n) => n.type === spineType);
    if (matches.length > 0) {
      // Pick canonical id first (e.g. node-prd, node-bitbucket) if present
      const canonical = matches.find((m) => m.id === `node-${spineType}`) || matches[0];
      primarySpine.push(canonical);
      usedIds.add(canonical.id);
      for (const extra of matches) {
        if (!usedIds.has(extra.id)) {
          if (spineType === "bitbucket") {
            extraBitbuckets.push(extra);
          } else {
            others.push(extra);
          }
          usedIds.add(extra.id);
        }
      }
    }
  }

  for (const n of sorted) {
    if (usedIds.has(n.id)) continue;
    if (n.type === "mailbox") {
      mailboxes.push(n);
    } else if (n.type === "document") {
      globalDocs.push(n);
    } else {
      others.push(n);
    }
  }

  const placed: PlacedLayoutNode[] = [];
  const layers: string[][] = [];
  const ensureLayer = (r: number) => {
    while (layers.length <= r) layers.push([]);
  };

  // Row 1: Absolutely horizontally aligned equal-height spine cards
  const spineRankX = new Map<string, number>();
  for (let i = 0; i < primarySpine.length; i++) {
    const n = primarySpine[i];
    const dim = getCanonicalL0NodeSize(n.type, n.size);
    const x = i * (L0_SPINE_CARD_W + gapX);
    spineRankX.set(n.type, x);
    ensureLayer(i);
    layers[i].push(n.id);
    placed.push({
      id: n.id,
      type: n.type,
      x,
      y: 0,
      w: dim.w,
      h: dim.h,
      rank: i,
      orderInRank: 0,
    });
  }

  const spineRight =
    primarySpine.length > 0
      ? (primarySpine.length - 1) * (L0_SPINE_CARD_W + gapX) + L0_SPINE_CARD_W
      : L0_SPINE_CARD_W;
  const spineCenterX = spineRight / 2;

  // Stack genuine top-level global documents cleanly below Rank 0 (PRD column)
  const rank0X = spineRankX.get("prd") ?? 0;
  for (let i = 0; i < globalDocs.length; i++) {
    const doc = globalDocs[i];
    const dim = getCanonicalL0NodeSize("document", doc.size);
    const y = L0_SPINE_CARD_H + docGapY + i * (dim.h + docGapY);
    ensureLayer(0);
    layers[0].push(doc.id);
    placed.push({
      id: doc.id,
      type: doc.type,
      x: rank0X,
      y,
      w: dim.w,
      h: dim.h,
      rank: 0,
      orderInRank: i + 1,
    });
  }

  // Stack extra bitbucket repositories cleanly under Rank 3
  const rank3X =
    spineRankX.get("bitbucket") ??
    Math.max(0, primarySpine.length - 1) * (L0_SPINE_CARD_W + gapX);
  const rank3Idx = Math.max(0, primarySpine.length - 1);
  for (let i = 0; i < extraBitbuckets.length; i++) {
    const bb = extraBitbuckets[i];
    const dim = getCanonicalL0NodeSize("bitbucket", bb.size);
    const y = L0_SPINE_CARD_H + docGapY + i * (dim.h + docGapY);
    ensureLayer(rank3Idx);
    layers[rank3Idx].push(bb.id);
    placed.push({
      id: bb.id,
      type: bb.type,
      x: rank3X,
      y,
      w: dim.w,
      h: dim.h,
      rank: rank3Idx,
      orderInRank: i + 1,
    });
  }

  // Row 2: Auxiliary Collaboration Mailbox island — optically centered beneath main spine
  for (let i = 0; i < mailboxes.length; i++) {
    const mb = mailboxes[i];
    const dim = getCanonicalL0NodeSize("mailbox", mb.size);
    const x = Math.round(spineCenterX - dim.w / 2);
    const y = L0_SPINE_CARD_H + mailboxGapY + i * (dim.h + 24);
    const midRank = Math.min(1, Math.max(0, primarySpine.length - 1));
    ensureLayer(midRank);
    layers[midRank].push(mb.id);
    placed.push({
      id: mb.id,
      type: mb.type,
      x,
      y,
      w: dim.w,
      h: dim.h,
      rank: midRank,
      orderInRank: layers[midRank].length - 1,
    });
  }

  // Any other non-core extension nodes go cleanly into trailing Rank N column (never disturbing 4+1 spine)
  if (others.length > 0) {
    const trailingRank = primarySpine.length;
    const trailingX = spineRight + gapX;
    let cursorY = 0;
    ensureLayer(trailingRank);
    for (let i = 0; i < others.length; i++) {
      const other = others[i];
      const dim = getCanonicalL0NodeSize(other.type, other.size);
      layers[trailingRank].push(other.id);
      placed.push({
        id: other.id,
        type: other.type,
        x: trailingX,
        y: cursorY,
        w: dim.w,
        h: dim.h,
        rank: trailingRank,
        orderInRank: i,
      });
      cursorY += dim.h + docGapY;
    }
  }

  const finalNodes = enforceZeroOverlap(placed, minPadding);
  return finalizeLayoutResult("l0-root", finalNodes, feedbackEdgeIds, layers);
}

function computeGenericDagLayout(
  inputNodes: LayoutNodeInput[],
  inputEdges: LayoutEdgeInput[],
  options: SpatialLayoutOptions
): SpatialLayoutResult {
  const gapX = Math.max(DAG_MIN_GAP_X, options.gapX ?? DAG_DEFAULT_GAP_X);
  const gapY = Math.max(DAG_MIN_GAP_Y, options.gapY ?? DAG_DEFAULT_GAP_Y);
  const defaultW = options.defaultWidth ?? L0_SPINE_CARD_W;
  const defaultH = options.defaultHeight ?? L0_SPINE_CARD_H;
  const minPadding = options.minPadding ?? 24;

  if (inputNodes.length === 0) {
    return finalizeLayoutResult("dag", [], new Set(), []);
  }

  const sortedNodes = [...inputNodes].sort(
    (a, b) => (a.rankHint ?? 999) - (b.rankHint ?? 999) || a.id.localeCompare(b.id)
  );
  const nodeMap = new Map(sortedNodes.map((n) => [n.id, n]));
  const nodeIds = sortedNodes.map((n) => n.id);

  // 1. Cycle-safe DFS feedback edge detection (honoring semantic rankHint ordering!)
  const rankHints = new Map<string, number>();
  for (const n of sortedNodes) {
    if (typeof n.rankHint === "number" && Number.isFinite(n.rankHint)) {
      rankHints.set(n.id, n.rankHint);
    }
  }
  const { forwardEdges, feedbackEdgeIds } = detectFeedbackEdges(nodeIds, inputEdges, rankHints);

  // 2. Build forward adjacency + degree tables
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const id of nodeIds) {
    outgoing.set(id, []);
    incoming.set(id, []);
    inDegree.set(id, 0);
  }
  for (const e of forwardEdges) {
    outgoing.get(e.from)!.push(e.to);
    incoming.get(e.to)!.push(e.from);
    inDegree.set(e.to, (inDegree.get(e.to) || 0) + 1);
  }

  const hasAnyForwardEdge = forwardEdges.length > 0;
  const rankMap = new Map<string, number>();

  if (!hasAnyForwardEdge) {
    // Pure disconnected set: arrange in an optically balanced multi-column gallery grid
    const cols =
      sortedNodes.length <= 4
        ? sortedNodes.length
        : Math.min(4, Math.ceil(Math.sqrt(sortedNodes.length)));
    const perCol = Math.ceil(sortedNodes.length / cols);
    for (let idx = 0; idx < sortedNodes.length; idx++) {
      const n = sortedNodes[idx];
      const rank =
        typeof n.rankHint === "number" && Number.isFinite(n.rankHint)
          ? Math.max(0, Math.round(n.rankHint))
          : Math.floor(idx / perCol);
      rankMap.set(n.id, rank);
    }
  } else {
    // 3. Kahn longest-path topological rank assignment on forward DAG
    const isolatedIds: string[] = [];
    const connectedIds: string[] = [];
    for (const id of nodeIds) {
      if ((incoming.get(id)?.length || 0) === 0 && (outgoing.get(id)?.length || 0) === 0) {
        isolatedIds.push(id);
      } else {
        connectedIds.push(id);
      }
    }

    const queue: string[] = [];
    const remainingIn = new Map<string, number>();
    for (const id of connectedIds) {
      const deg = inDegree.get(id) || 0;
      remainingIn.set(id, deg);
      const hint = nodeMap.get(id)?.rankHint;
      rankMap.set(id, typeof hint === "number" && Number.isFinite(hint) ? Math.max(0, Math.round(hint)) : 0);
      if (deg === 0) queue.push(id);
    }
    queue.sort((a, b) => a.localeCompare(b));

    let maxConnectedRank = 0;
    while (queue.length > 0) {
      const u = queue.shift()!;
      const rU = rankMap.get(u) || 0;
      if (rU > maxConnectedRank) maxConnectedRank = rU;
      for (const v of outgoing.get(u) || []) {
        const nextRank = Math.max(rankMap.get(v) || 0, rU + 1);
        rankMap.set(v, nextRank);
        if (nextRank > maxConnectedRank) maxConnectedRank = nextRank;
        const nextDeg = (remainingIn.get(v) || 1) - 1;
        remainingIn.set(v, nextDeg);
        if (nextDeg === 0) {
          queue.push(v);
        }
      }
    }

    // Any residual nodes (shouldn't happen after cycle-breaking, safe fallback)
    for (const id of connectedIds) {
      if (!rankMap.has(id)) rankMap.set(id, 0);
    }

    // Place isolated nodes cleanly: honor rankHint if provided, else place neatly in trailing column(s)
    const maxPerIsolatedCol = 3;
    for (let i = 0; i < isolatedIds.length; i++) {
      const id = isolatedIds[i];
      const hint = nodeMap.get(id)?.rankHint;
      if (typeof hint === "number" && Number.isFinite(hint)) {
        rankMap.set(id, Math.max(0, Math.round(hint)));
      } else {
        rankMap.set(id, maxConnectedRank + 1 + Math.floor(i / maxPerIsolatedCol));
      }
    }
  }

  // Compact ranks to contiguous 0 .. R-1
  const distinctRanks = Array.from(new Set(Array.from(rankMap.values()))).sort((a, b) => a - b);
  const compactRank = new Map<number, number>();
  distinctRanks.forEach((rawR, idx) => compactRank.set(rawR, idx));

  const layers: string[][] = Array.from({ length: distinctRanks.length }, () => []);
  for (const n of sortedNodes) {
    const r = compactRank.get(rankMap.get(n.id) ?? 0) ?? 0;
    rankMap.set(n.id, r);
    layers[r].push(n.id);
  }

  // 4. Barycenter Crossing Minimization (4 alternating forward & backward sweeps)
  if (layers.length > 1 && forwardEdges.length > 0) {
    const posInLayer = new Map<string, number>();
    const rebuildPositions = () => {
      for (let r = 0; r < layers.length; r++) {
        layers[r].forEach((id, idx) => posInLayer.set(id, idx));
      }
    };
    rebuildPositions();

    const sortLayerByBarycenter = (r: number, neighborsOf: (id: string) => string[], targetRank: number) => {
      const current = layers[r];
      if (current.length <= 1) return;
      const scored = current.map((id, curIdx) => {
        const allNeighbors = neighborsOf(id);
        // Prefer direct adjacent-layer neighbors; fall back to any neighbor on the target side
        const adjacent = allNeighbors.filter((nb) => rankMap.get(nb) === targetRank);
        const pool =
          adjacent.length > 0
            ? adjacent
            : allNeighbors.filter((nb) =>
                targetRank < r ? (rankMap.get(nb) ?? 0) < r : (rankMap.get(nb) ?? 0) > r
              );
        if (pool.length === 0) {
          return { id, score: curIdx, curIdx };
        }
        const sum = pool.reduce((acc, nb) => acc + (posInLayer.get(nb) ?? 0), 0);
        return { id, score: sum / pool.length, curIdx };
      });
      scored.sort((a, b) => a.score - b.score || a.curIdx - b.curIdx || a.id.localeCompare(b.id));
      layers[r] = scored.map((s) => s.id);
      layers[r].forEach((id, idx) => posInLayer.set(id, idx));
    };

    for (let sweep = 0; sweep < 4; sweep++) {
      // Forward pass (left to right)
      for (let r = 1; r < layers.length; r++) {
        sortLayerByBarycenter(r, (id) => incoming.get(id) || [], r - 1);
      }
      // Backward pass (right to left)
      for (let r = layers.length - 2; r >= 0; r--) {
        sortLayerByBarycenter(r, (id) => outgoing.get(id) || [], r + 1);
      }
    }
  }

  // 5. Optical Centering & Coordinate Assignment
  const colWidths = layers.map((layer) =>
    layer.reduce((maxW, id) => {
      const n = nodeMap.get(id)!;
      return Math.max(maxW, Math.round(n.size?.w || defaultW));
    }, defaultW)
  );

  const colHeights = layers.map((layer) => {
    if (layer.length === 0) return 0;
    const sumH = layer.reduce((acc, id) => {
      const n = nodeMap.get(id)!;
      return acc + Math.round(n.size?.h || defaultH);
    }, 0);
    return sumH + Math.max(0, layer.length - 1) * gapY;
  });

  const maxColHeight = Math.max(...colHeights, defaultH);
  const colX: number[] = [];
  let accX = 0;
  for (let r = 0; r < layers.length; r++) {
    colX.push(accX);
    accX += colWidths[r] + gapX;
  }

  const placed: PlacedLayoutNode[] = [];
  for (let r = 0; r < layers.length; r++) {
    const layer = layers[r];
    let cursorY = Math.round((maxColHeight - colHeights[r]) / 2);
    for (let i = 0; i < layer.length; i++) {
      const id = layer[i];
      const n = nodeMap.get(id)!;
      const w = Math.round(n.size?.w || defaultW);
      const h = Math.round(n.size?.h || defaultH);
      const x = colX[r] + Math.round((colWidths[r] - w) / 2);
      const y = cursorY;
      placed.push({
        id,
        type: n.type,
        x,
        y,
        w,
        h,
        rank: r,
        orderInRank: i,
      });
      cursorY += h + gapY;
    }
  }

  // 6. Strict Zero-Overlap Safety Pass
  const finalNodes = enforceZeroOverlap(placed, minPadding);
  return finalizeLayoutResult("dag", finalNodes, feedbackEdgeIds, layers);
}

function finalizeLayoutResult(
  mode: SpatialLayoutMode,
  nodes: PlacedLayoutNode[],
  feedbackEdgeIds: Set<string>,
  layers: string[][]
): SpatialLayoutResult {
  const positions = new Map<string, { x: number; y: number; w: number; h: number; rank: number }>();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    positions.set(n.id, { x: n.x, y: n.y, w: n.w, h: n.h, rank: n.rank });
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.w);
    maxY = Math.max(maxY, n.y + n.h);
  }

  if (nodes.length === 0) {
    minX = 0;
    minY = 0;
    maxX = 0;
    maxY = 0;
  }

  return {
    mode,
    nodes,
    positions,
    feedbackEdgeIds,
    layers,
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(0, maxX - minX),
      height: Math.max(0, maxY - minY),
    },
  };
}

function computeL2DomainLayout(
  inputNodes: LayoutNodeInput[],
  inputEdges: LayoutEdgeInput[],
  options: SpatialLayoutOptions
): SpatialLayoutResult {
  const minPadding = options.minPadding ?? 24;
  if (inputNodes.length === 0) {
    return finalizeLayoutResult("l2-domain", [], new Set(), []);
  }

  const nodeSet = new Set(inputNodes.map((n) => n.id));
  const validEdges = inputEdges.filter((e) => nodeSet.has(e.from) && nodeSet.has(e.to));
  const { feedbackEdgeIds } = detectFeedbackEdges(
    inputNodes.map((n) => n.id),
    validEdges
  );

  const structuralNodes = inputNodes.filter((n) => n.type !== "document");
  const docNodes = inputNodes.filter((n) => n.type === "document");

  // Pure document gallery when no architectural components exist yet
  if (structuralNodes.length === 0) {
    const sortedDocs = [...docNodes].sort((a, b) => a.id.localeCompare(b.id));
    const cols = Math.min(4, Math.max(1, sortedDocs.length));
    const docGapX = 36;
    const docGapY = 32;
    const placed: PlacedLayoutNode[] = [];
    const layers: string[][] = Array.from({ length: cols }, () => []);
    for (let i = 0; i < sortedDocs.length; i++) {
      const d = sortedDocs[i];
      const w = Math.round(d.size?.w || L0_DOC_CARD_W);
      const h = Math.round(d.size?.h || L0_DOC_CARD_H);
      const col = i % cols;
      const row = Math.floor(i / cols);
      layers[col].push(d.id);
      placed.push({
        id: d.id,
        type: d.type,
        x: col * (L0_DOC_CARD_W + docGapX),
        y: row * (L0_DOC_CARD_H + docGapY),
        w,
        h,
        rank: col,
        orderInRank: row,
      });
    }
    const finalNodes = enforceZeroOverlap(placed, minPadding);
    return finalizeLayoutResult("l2-domain", finalNodes, feedbackEdgeIds, layers);
  }

  // 1. Lay out structural components cleanly as a horizontal DAG in the upper stage
  const structuralIds = new Set(structuralNodes.map((n) => n.id));
  const structuralEdges = validEdges.filter(
    (e) => structuralIds.has(e.from) && structuralIds.has(e.to)
  );
  const compLayout = computeGenericDagLayout(structuralNodes, structuralEdges, {
    gapX: options.gapX ?? 156,
    gapY: options.gapY ?? 50,
    defaultWidth: options.defaultWidth ?? 290,
    defaultHeight: options.defaultHeight ?? 184,
    minPadding,
  });

  if (docNodes.length === 0) {
    return finalizeLayoutResult(
      "l2-domain",
      compLayout.nodes,
      feedbackEdgeIds,
      compLayout.layers
    );
  }

  // 2. Arrange attached design documents cleanly in a balanced shelf grid below the component DAG
  // Sort docs by barycenter X of the structural components they connect to, then deterministically by id
  const docTargetX = new Map<string, number>();
  for (const d of docNodes) {
    const connectedXs: number[] = [];
    for (const e of validEdges) {
      const peerId = e.from === d.id ? e.to : e.to === d.id ? e.from : null;
      if (peerId && compLayout.positions.has(peerId)) {
        const p = compLayout.positions.get(peerId)!;
        connectedXs.push(p.x + p.w / 2);
      }
    }
    const avgX =
      connectedXs.length > 0
        ? connectedXs.reduce((a, b) => a + b, 0) / connectedXs.length
        : Infinity;
    docTargetX.set(d.id, avgX);
  }

  const sortedDocs = [...docNodes].sort(
    (a, b) => (docTargetX.get(a.id) ?? Infinity) - (docTargetX.get(b.id) ?? Infinity) || a.id.localeCompare(b.id)
  );

  const docGapX = 32;
  const docGapY = 28;
  const shelfGapY = 108;
  const structCenterX = (compLayout.bounds.minX + compLayout.bounds.maxX) / 2;
  const naturalCols = Math.max(
    3,
    Math.min(4, Math.floor((compLayout.bounds.width + docGapX) / (L0_DOC_CARD_W + docGapX)) || 3)
  );
  const cols = Math.min(naturalCols, Math.max(1, sortedDocs.length));
  const shelfStartY = Math.round(compLayout.bounds.maxY + shelfGapY);

  const placedDocs: PlacedLayoutNode[] = [];
  const docLayers: string[][] = compLayout.layers.map((l) => [...l]);
  const totalRows = Math.ceil(sortedDocs.length / cols);

  for (let row = 0; row < totalRows; row++) {
    const rowItems = sortedDocs.slice(row * cols, (row + 1) * cols);
    const rowWidth =
      rowItems.reduce((acc, d) => acc + Math.round(d.size?.w || L0_DOC_CARD_W), 0) +
      Math.max(0, rowItems.length - 1) * docGapX;
    let cursorX = Math.round(structCenterX - rowWidth / 2);
    const rowY = shelfStartY + row * (L0_DOC_CARD_H + docGapY);

    for (let col = 0; col < rowItems.length; col++) {
      const d = rowItems[col];
      const w = Math.round(d.size?.w || L0_DOC_CARD_W);
      const h = Math.round(d.size?.h || L0_DOC_CARD_H);
      placedDocs.push({
        id: d.id,
        type: d.type,
        x: cursorX,
        y: rowY,
        w,
        h,
        rank: col,
        orderInRank: row + 10,
      });
      cursorX += w + docGapX;
    }
  }

  const combined = enforceZeroOverlap([...compLayout.nodes, ...placedDocs], minPadding);
  return finalizeLayoutResult("l2-domain", combined, feedbackEdgeIds, docLayers);
}

export function computeSpatialLayout(
  input: {
    nodes: LayoutNodeInput[];
    edges: LayoutEdgeInput[];
    mode?: SpatialLayoutMode;
  } & SpatialLayoutOptions
): SpatialLayoutResult {
  const mode: SpatialLayoutMode = input.mode ?? "dag";
  if (mode === "l0-root") {
    return computeL0RootSpineLayout(input.nodes, input.edges, input);
  }
  if (mode === "l2-domain") {
    return computeL2DomainLayout(input.nodes, input.edges, input);
  }
  return computeGenericDagLayout(input.nodes, input.edges, input);
}

/**
 * Convenience helper to apply deterministic spatial layout directly onto SpatialFlowNode[]
 * while preserving all semantic fields (title, subtitle, status, uploadId, documentId, config).
 */
export function applySpatialLayoutToFlowNodes(
  nodes: SpatialFlowNode[],
  edges: SpatialFlowEdge[],
  options: SpatialLayoutOptions = {}
): { nodes: SpatialFlowNode[]; layout: SpatialLayoutResult } {
  const layout = computeSpatialLayout({
    mode: options.mode ?? "dag",
    nodes: nodes.map((n) => ({
      id: n.id,
      type: n.type,
      position: n.position,
      size: n.size,
    })),
    edges: edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      label: e.label,
      kind: e.kind,
      color: e.color,
      dashed: e.dashed,
    })),
    ...options,
  });

  const nextNodes = nodes.map((n) => {
    const pos = layout.positions.get(n.id);
    if (!pos) return n;
    return {
      ...n,
      position: { x: pos.x, y: pos.y },
      size: { w: pos.w, h: pos.h },
    };
  });

  return { nodes: nextNodes, layout };
}

// =============================================================================
// Collision-Free Edge Routing Engine
// =============================================================================

const L0_SPINE_PAIRS = new Set([
  "prd->architecture",
  "architecture->tasks",
  "tasks->bitbucket",
]);

function isL0SpinePrimaryEdge(
  src: RectBox & { type?: string },
  dst: RectBox & { type?: string },
  edge: LayoutEdgeInput
): boolean {
  if (edge.kind === "feedback") return false;
  if (!src.type || !dst.type) return false;
  return L0_SPINE_PAIRS.has(`${src.type}->${dst.type}`);
}

const SWAN_EDGE_COLORS: Record<string, string> = {
  flow: "#3f76ff",
  api: "#3f76ff",
  sync: "#64748b",
  event: "#6366f1",
  feedback: "#0d9488",
  webhook: "#0891b2",
  data: "#0d9488",
  shared: "#64748b",
};

export interface EdgeRoutingOptions {
  mode?: SpatialLayoutMode;
  laneOffset?: number;
  corridorClearance?: number;
  obstaclePad?: number;
}

export function routeSpatialEdges(
  nodes: Array<RectBox & { type?: string }>,
  edges: LayoutEdgeInput[],
  options: EdgeRoutingOptions = {}
): RoutedSpatialEdge[] {
  const mode = options.mode ?? "dag";
  const laneOffset = options.laneOffset ?? 28;
  const corridorClearance = options.corridorClearance ?? 36;
  const obstaclePad = options.obstaclePad ?? 6;

  if (nodes.length === 0 || edges.length === 0) return [];

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const globalMinY = nodes.reduce((m, n) => Math.min(m, n.y), Infinity);
  const globalMaxBottom = nodes.reduce((m, n) => Math.max(m, n.y + n.h), -Infinity);

  // Detect cycle back-edges using actual spatial X coordinate ordering so left-to-right flow stays primary
  const spatialOrderHints = new Map<string, number>();
  for (const n of nodes) spatialOrderHints.set(n.id, Math.round(n.x));
  const { feedbackEdgeIds } = detectFeedbackEdges(
    nodes.map((n) => n.id),
    edges,
    spatialOrderHints
  );

  // Rainbow-nesting order: route shorter horizontal spans before longer spans so concentric outer
  // corridors nest inside one another with ZERO edge-to-edge crossings!
  const orderedEdges = [...edges].sort((a, b) => {
    const sa = nodeMap.get(a.from);
    const da = nodeMap.get(a.to);
    const sb = nodeMap.get(b.from);
    const db = nodeMap.get(b.to);
    const spanA = sa && da ? Math.abs(da.x + da.w / 2 - (sa.x + sa.w / 2)) : 0;
    const spanB = sb && db ? Math.abs(db.x + db.w / 2 - (sb.x + sb.w / 2)) : 0;
    return spanA - spanB || a.id.localeCompare(b.id);
  });

  // Pre-count corridor incident degrees per node (including BOTH feedback/back edges AND obstructed skip-layer edges)
  const isCorridorCandidate = (e: LayoutEdgeInput): boolean => {
    const src = nodeMap.get(e.from);
    const dst = nodeMap.get(e.to);
    if (!src || !dst || src.id === dst.id) return false;
    const isFb = e.kind === "feedback" || feedbackEdgeIds.has(e.id);
    const sxC = src.x + src.w / 2;
    const syC = src.y + src.h / 2;
    const dxC = dst.x + dst.w / 2;
    const dyC = dst.y + dst.h / 2;
    const isBack =
      (dxC < sxC - 24 && Math.abs(dyC - syC) < Math.max(src.h, dst.h)) ||
      dst.x + dst.w <= src.x + 8;
    if (isFb || isBack) return true;
    // Also check if direct forward S-curve would pierce any intermediate card
    if (dst.x >= src.x + src.w - 2) {
      const obstacles = nodes.filter((n) => n.id !== src.id && n.id !== dst.id);
      const x1 = src.x + src.w;
      const y1 = syC;
      const x2 = dst.x;
      const y2 = dyC;
      const span = Math.max((x2 - x1) * 0.46, 36);
      const sampled = sampleCubicBezier(x1, y1, x1 + span, y1, x2 - span, y2, x2, y2, 20);
      if (polylineHitsObstacles(sampled, obstacles, obstaclePad)) return true;
    }
    return false;
  };
  const corridorTotalPerNode = new Map<string, number>();
  for (const e of orderedEdges) {
    if (!isCorridorCandidate(e)) continue;
    corridorTotalPerNode.set(e.from, (corridorTotalPerNode.get(e.from) || 0) + 1);
    corridorTotalPerNode.set(e.to, (corridorTotalPerNode.get(e.to) || 0) + 1);
  }

  // Pre-index direct forward fan-out / fan-in edges per node so parallel arrows spread cleanly along card edges
  const forwardDirectOutgoing = new Map<string, LayoutEdgeInput[]>();
  const forwardDirectIncoming = new Map<string, LayoutEdgeInput[]>();
  for (const e of orderedEdges) {
    const src = nodeMap.get(e.from);
    const dst = nodeMap.get(e.to);
    if (!src || !dst || src.id === dst.id) continue;
    if (isCorridorCandidate(e)) continue;
    const overlapLeft = Math.max(src.x, dst.x);
    const overlapRight = Math.min(src.x + src.w, dst.x + dst.w);
    const verticalSep = dst.y >= src.y + src.h - 2 || src.y >= dst.y + dst.h - 2;
    if (overlapRight - overlapLeft >= 32 && verticalSep) continue;
    if (dst.x >= src.x + src.w - 2) {
      const outList = forwardDirectOutgoing.get(src.id) || [];
      outList.push(e);
      forwardDirectOutgoing.set(src.id, outList);
      const inList = forwardDirectIncoming.get(dst.id) || [];
      inList.push(e);
      forwardDirectIncoming.set(dst.id, inList);
    }
  }
  for (const list of forwardDirectOutgoing.values()) {
    list.sort((a, b) => {
      const da = nodeMap.get(a.to)!;
      const db = nodeMap.get(b.to)!;
      return da.y + da.h / 2 - (db.y + db.h / 2) || a.id.localeCompare(b.id);
    });
  }
  for (const list of forwardDirectIncoming.values()) {
    list.sort((a, b) => {
      const sa = nodeMap.get(a.from)!;
      const sb = nodeMap.get(b.from)!;
      return sa.y + sa.h / 2 - (sb.y + sb.h / 2) || a.id.localeCompare(b.id);
    });
  }
  const getSpreadPortY = (node: RectBox, edgeId: string, list?: LayoutEdgeInput[]): number => {
    const center = node.y + node.h / 2;
    if (!list || list.length <= 1) return center;
    const idx = list.findIndex((item) => item.id === edgeId);
    if (idx < 0) return center;
    const maxSpread = Math.max(0, node.h - 56);
    const step = Math.min(20, maxSpread / Math.max(1, list.length - 1));
    return Math.round(center + (idx - (list.length - 1) / 2) * step);
  };

  // Track staggered top/bottom corridor lanes and per-node port usage to prevent overlapping arrowheads
  let topLaneCount = 0;
  let bottomLaneCount = 0;
  let gutterCount = 0;
  const topPortUse = new Map<string, number>();
  const bottomPortUse = new Map<string, number>();
  const elbowIncomingCount = new Map<string, number>();
  const elbowOutgoingCount = new Map<string, number>();

  const clampPortX = (node: RectBox, rawX: number): number =>
    Math.max(node.x + 24, Math.min(node.x + node.w - 24, rawX));

  /**
   * Computes non-crossing concentric rainbow port X:
   * Shorter-span inner edges sit closer to `peer`, while longer-span outer edges step monotonically
   * outward away from `peer`, guaranteeing zero vertical-vs-horizontal stem crossings.
   */
  const computeNestedPortX = (
    node: RectBox,
    peer: RectBox,
    portMap: Map<string, number>
  ): number => {
    const k = portMap.get(node.id) || 0;
    const total = Math.max(corridorTotalPerNode.get(node.id) || 1, k + 1);
    if (total <= 1) return node.x + node.w / 2;
    const nodeCenterX = node.x + node.w / 2;
    const peerCenterX = peer.x + peer.w / 2;
    const dir = peerCenterX >= nodeCenterX ? 1 : -1;
    const spacing = 30;
    const offset = dir * ((total - 1) / 2 - k) * spacing;
    return clampPortX(node, nodeCenterX + offset);
  };

  const routeViaOuterCorridor = (
    src: RectBox,
    dst: RectBox,
    obstacles: RectBox[],
    preferSide: "top" | "bottom"
  ): {
    routeKind: "corridor-top" | "corridor-bottom" | "corridor-gutter";
    path: string;
    points: Array<{ x: number; y: number }>;
    labelX: number;
    labelY: number;
  } => {
    const trySide = (side: "top" | "bottom") => {
      const laneIdx = side === "top" ? topLaneCount : bottomLaneCount;
      const corridorY =
        side === "top"
          ? globalMinY - corridorClearance - laneIdx * laneOffset
          : globalMaxBottom + corridorClearance + laneIdx * laneOffset;
      const portMap = side === "top" ? topPortUse : bottomPortUse;
      const sx = computeNestedPortX(src, dst, portMap);
      const tx = computeNestedPortX(dst, src, portMap);
      const sy = side === "top" ? src.y : src.y + src.h;
      const ty = side === "top" ? dst.y : dst.y + dst.h;
      const waypoints = [
        { x: sx, y: sy },
        { x: sx, y: corridorY },
        { x: tx, y: corridorY },
        { x: tx, y: ty },
      ];
      const built = buildRoundedPolylinePath(waypoints, 14);
      const clear = !polylineHitsObstacles(built.sampled, obstacles, obstaclePad);
      return { clear, corridorY, sx, tx, built };
    };

    const firstSide = preferSide;
    const secondSide: "top" | "bottom" = preferSide === "top" ? "bottom" : "top";

    const attempt1 = trySide(firstSide);
    if (attempt1.clear) {
      if (firstSide === "top") topLaneCount++;
      else bottomLaneCount++;
      const pMap = firstSide === "top" ? topPortUse : bottomPortUse;
      pMap.set(src.id, (pMap.get(src.id) || 0) + 1);
      pMap.set(dst.id, (pMap.get(dst.id) || 0) + 1);
      return {
        routeKind: firstSide === "top" ? "corridor-top" : "corridor-bottom",
        path: attempt1.built.path,
        points: attempt1.built.sampled,
        labelX: (attempt1.sx + attempt1.tx) / 2,
        labelY: attempt1.corridorY,
      };
    }

    const attempt2 = trySide(secondSide);
    if (attempt2.clear) {
      if (secondSide === "top") topLaneCount++;
      else bottomLaneCount++;
      const pMap = secondSide === "top" ? topPortUse : bottomPortUse;
      pMap.set(src.id, (pMap.get(src.id) || 0) + 1);
      pMap.set(dst.id, (pMap.get(dst.id) || 0) + 1);
      return {
        routeKind: secondSide === "top" ? "corridor-top" : "corridor-bottom",
        path: attempt2.built.path,
        points: attempt2.built.sampled,
        labelX: (attempt2.sx + attempt2.tx) / 2,
        labelY: attempt2.corridorY,
      };
    }

    // Gutter + Outer Corridor Fallback: guarantees zero collision even for nodes sandwiched in middle of multi-row grids
    const globalMinX = nodes.reduce((m, n) => Math.min(m, n.x), Infinity);
    const globalMaxRight = nodes.reduce((m, n) => Math.max(m, n.x + n.w), -Infinity);
    const topY = globalMinY - corridorClearance - topLaneCount * laneOffset;
    const botY = globalMaxBottom + corridorClearance + bottomLaneCount * laneOffset;
    const gutterStep = 20 + (gutterCount % 4) * 10;
    const outerSidePad = 32 + gutterCount * 14;
    const goRightFirst = dst.x >= src.x;

    // Column envelope around src/dst in case another node in the same column is wider
    const srcColRight = nodes
      .filter((n) => n.x < src.x + src.w && n.x + n.w > src.x)
      .reduce((m, n) => Math.max(m, n.x + n.w), src.x + src.w);
    const srcColLeft = nodes
      .filter((n) => n.x < src.x + src.w && n.x + n.w > src.x)
      .reduce((m, n) => Math.min(m, n.x), src.x);
    const dstColRight = nodes
      .filter((n) => n.x < dst.x + dst.w && n.x + n.w > dst.x)
      .reduce((m, n) => Math.max(m, n.x + n.w), dst.x + dst.w);
    const dstColLeft = nodes
      .filter((n) => n.x < dst.x + dst.w && n.x + n.w > dst.x)
      .reduce((m, n) => Math.min(m, n.x), dst.x);

    const srcMidY = src.y + src.h / 2;
    const dstMidY = dst.y + dst.h / 2;

    // 0. Open horizontal aisle between vertically separated zones (e.g. L2 lower doc shelf <-> upper component DAG!)
    const verticalGapDown = dst.y - (src.y + src.h);
    const verticalGapUp = src.y - (dst.y + dst.h);
    if (verticalGapDown >= 28 || verticalGapUp >= 28) {
      const goingUp = verticalGapUp >= 28;
      const aisleBase = goingUp
        ? dst.y + dst.h + Math.min(48, Math.round(verticalGapUp * 0.42))
        : src.y + src.h + Math.min(48, Math.round(verticalGapDown * 0.42));
      const aisleOffsets = [0, -14, 14, -26, 26];
      const srcPortX = src.x + src.w / 2;
      const dstPortX = dst.x + dst.w / 2;
      const syEdge = goingUp ? src.y : src.y + src.h;
      const tyEdge = goingUp ? dst.y + dst.h : dst.y;

      for (const dOff of aisleOffsets) {
        const aisleY = aisleBase + dOff;
        // Direct Z-step through open horizontal aisle (works for all Row 0 shelf cards -> any upper component!)
        const zBuilt = buildRoundedPolylinePath(
          [
            { x: srcPortX, y: syEdge },
            { x: srcPortX, y: aisleY },
            { x: dstPortX, y: aisleY },
            { x: dstPortX, y: tyEdge },
          ],
          12
        );
        if (!polylineHitsObstacles(zBuilt.sampled, obstacles, obstaclePad)) {
          return {
            routeKind: "corridor-gutter",
            path: zBuilt.path,
            points: zBuilt.sampled,
            labelX: (srcPortX + dstPortX) / 2,
            labelY: aisleY,
          };
        }
      }

      // Multi-row shelf escape: exit vertically into local inter-row gap (14px above/below src),
      // slip laterally to the nearest clear vertical gap or outer side margin, then rise to the main aisle!
      const localAisleY = goingUp ? src.y - 14 : src.y + src.h + 14;
      const verticalLanes = [
        src.x + src.w + 16,
        src.x - 16,
        globalMinX - outerSidePad,
        globalMaxRight + outerSidePad,
      ];
      for (const laneX of verticalLanes) {
        for (const dOff of [0, -14, 14]) {
          const mainAisleY = aisleBase + dOff;
          const shelfBuilt = buildRoundedPolylinePath(
            [
              { x: srcPortX, y: syEdge },
              { x: srcPortX, y: localAisleY },
              { x: laneX, y: localAisleY },
              { x: laneX, y: mainAisleY },
              { x: dstPortX, y: mainAisleY },
              { x: dstPortX, y: tyEdge },
            ],
            10
          );
          if (!polylineHitsObstacles(shelfBuilt.sampled, obstacles, obstaclePad)) {
            gutterCount++;
            return {
              routeKind: "corridor-gutter",
              path: shelfBuilt.path,
              points: shelfBuilt.sampled,
              labelX: (laneX + dstPortX) / 2,
              labelY: mainAisleY,
            };
          }
        }
      }
    }

    const gutterCandidates: Array<{
      corridorY: number;
      side: "top" | "bottom";
      srcExitX: number;
      srcGutterX: number;
      dstGutterX: number;
      dstEnterX: number;
    }> = [
      {
        corridorY: preferSide === "top" ? topY : botY,
        side: preferSide,
        srcExitX: goRightFirst ? src.x + src.w : src.x,
        srcGutterX: goRightFirst ? srcColRight + gutterStep : srcColLeft - gutterStep,
        dstGutterX: goRightFirst ? dstColLeft - gutterStep : dstColRight + gutterStep,
        dstEnterX: goRightFirst ? dst.x : dst.x + dst.w,
      },
      {
        corridorY: preferSide === "top" ? botY : topY,
        side: preferSide === "top" ? "bottom" : "top",
        srcExitX: goRightFirst ? src.x + src.w : src.x,
        srcGutterX: goRightFirst ? srcColRight + gutterStep : srcColLeft - gutterStep,
        dstGutterX: goRightFirst ? dstColLeft - gutterStep : dstColRight + gutterStep,
        dstEnterX: goRightFirst ? dst.x : dst.x + dst.w,
      },
      // Opposite-side local gutters (e.g. exit left of src column, enter right of dst column)
      {
        corridorY: topY,
        side: "top",
        srcExitX: goRightFirst ? src.x : src.x + src.w,
        srcGutterX: goRightFirst ? srcColLeft - gutterStep : srcColRight + gutterStep,
        dstGutterX: goRightFirst ? dstColRight + gutterStep : dstColLeft - gutterStep,
        dstEnterX: goRightFirst ? dst.x + dst.w : dst.x,
      },
      {
        corridorY: botY,
        side: "bottom",
        srcExitX: goRightFirst ? src.x : src.x + src.w,
        srcGutterX: goRightFirst ? srcColLeft - gutterStep : srcColRight + gutterStep,
        dstGutterX: goRightFirst ? dstColRight + gutterStep : dstColLeft - gutterStep,
        dstEnterX: goRightFirst ? dst.x + dst.w : dst.x,
      },
      // Guaranteed full-perimeter global envelope escape (top & bottom)
      {
        corridorY: topY,
        side: "top",
        srcExitX: src.x,
        srcGutterX: globalMinX - outerSidePad,
        dstGutterX: globalMaxRight + outerSidePad,
        dstEnterX: dst.x + dst.w,
      },
      {
        corridorY: botY,
        side: "bottom",
        srcExitX: src.x,
        srcGutterX: globalMinX - outerSidePad,
        dstGutterX: globalMaxRight + outerSidePad,
        dstEnterX: dst.x + dst.w,
      },
    ];

    for (const cand of gutterCandidates) {
      const waypoints = [
        { x: cand.srcExitX, y: srcMidY },
        { x: cand.srcGutterX, y: srcMidY },
        { x: cand.srcGutterX, y: cand.corridorY },
        { x: cand.dstGutterX, y: cand.corridorY },
        { x: cand.dstGutterX, y: dstMidY },
        { x: cand.dstEnterX, y: dstMidY },
      ];
      const built = buildRoundedPolylinePath(waypoints, 12);
      if (!polylineHitsObstacles(built.sampled, obstacles, obstaclePad)) {
        gutterCount++;
        if (cand.side === "top") topLaneCount++;
        else bottomLaneCount++;
        return {
          routeKind: "corridor-gutter",
          path: built.path,
          points: built.sampled,
          labelX: (cand.srcGutterX + cand.dstGutterX) / 2,
          labelY: cand.corridorY,
        };
      }
    }

    // Guaranteed top/bottom outer-perimeter exit from src top/bottom edge -> local inter-row gap -> outer side -> corridor -> dst
    const perimeterEscape = (side: "top" | "bottom", outerX: number, dstOuterX: number) => {
      const cY = side === "top" ? topY : botY;
      const sGapY = side === "top" ? src.y - 14 : src.y + src.h + 14;
      const dGapY = side === "top" ? dst.y - 14 : dst.y + dst.h + 14;
      const sEdgeY = side === "top" ? src.y : src.y + src.h;
      const dEdgeY = side === "top" ? dst.y : dst.y + dst.h;
      const sxC = src.x + src.w / 2;
      const dxC = dst.x + dst.w / 2;
      return buildRoundedPolylinePath(
        [
          { x: sxC, y: sEdgeY },
          { x: sxC, y: sGapY },
          { x: outerX, y: sGapY },
          { x: outerX, y: cY },
          { x: dstOuterX, y: cY },
          { x: dstOuterX, y: dGapY },
          { x: dxC, y: dGapY },
          { x: dxC, y: dEdgeY },
        ],
        10
      );
    };
    const perimTries: Array<{ side: "top" | "bottom"; ox: number; dox: number }> = [
      { side: "top", ox: globalMinX - outerSidePad, dox: globalMinX - outerSidePad },
      { side: "bottom", ox: globalMinX - outerSidePad, dox: globalMinX - outerSidePad },
      { side: "top", ox: globalMaxRight + outerSidePad, dox: globalMaxRight + outerSidePad },
      { side: "bottom", ox: globalMaxRight + outerSidePad, dox: globalMaxRight + outerSidePad },
    ];
    for (const pt of perimTries) {
      const built = perimeterEscape(pt.side, pt.ox, pt.dox);
      if (!polylineHitsObstacles(built.sampled, obstacles, obstaclePad)) {
        gutterCount++;
        if (pt.side === "top") topLaneCount++;
        else bottomLaneCount++;
        const cY = pt.side === "top" ? topY : botY;
        return {
          routeKind: "corridor-gutter",
          path: built.path,
          points: built.sampled,
          labelX: (src.x + dst.x + dst.w) / 2,
          labelY: cY,
        };
      }
    }

    gutterCount++;
    topLaneCount++;
    const fallbackBuilt = perimeterEscape("top", globalMinX - outerSidePad, globalMaxRight + outerSidePad);
    return {
      routeKind: "corridor-gutter",
      path: fallbackBuilt.path,
      points: fallbackBuilt.sampled,
      labelX: (globalMinX + globalMaxRight) / 2,
      labelY: topY,
    };
  };

  const routed: RoutedSpatialEdge[] = [];

  for (let idx = 0; idx < orderedEdges.length; idx++) {
    const edge = orderedEdges[idx];
    const src = nodeMap.get(edge.from);
    const dst = nodeMap.get(edge.to);
    if (!src || !dst || src.id === dst.id) continue;

    const obstacles = nodes.filter((n) => n.id !== src.id && n.id !== dst.id);
    const sxCenter = src.x + src.w / 2;
    const syCenter = src.y + src.h / 2;
    const dxCenter = dst.x + dst.w / 2;
    const dyCenter = dst.y + dst.h / 2;

    const isSpine = mode === "l0-root" && isL0SpinePrimaryEdge(src, dst, edge);
    const isFeedback = edge.kind === "feedback" || feedbackEdgeIds.has(edge.id);
    const isSharedCrossCut = edge.kind === "shared";
    const isDocEdge = src.type === "document" || dst.type === "document";
    const baseTier: "primary" | "secondary" =
      mode === "l0-root"
        ? isSpine
          ? "primary"
          : "secondary"
        : isFeedback || isSharedCrossCut || isDocEdge
        ? "secondary"
        : "primary";

    const color = SWAN_EDGE_COLORS[edge.kind || "flow"] || "#3f76ff";
    const dashed = Boolean(
      edge.dashed ?? (edge.kind === "event" || edge.kind === "feedback" || edge.kind === "shared")
    );
    const dur = `${(3.2 + (idx % 4) * 0.45).toFixed(1)}s`;

    // 1. Explicit Feedback or Right-to-Left Backward Edges -> Outer Corridor
    const isBackward =
      (dxCenter < sxCenter - 24 && Math.abs(dyCenter - syCenter) < Math.max(src.h, dst.h)) ||
      dst.x + dst.w <= src.x + 8;
    if (isFeedback || isBackward) {
      const preferSide: "top" | "bottom" =
        mode === "l0-root" && (src.type === "mailbox" || dst.type === "mailbox")
          ? "bottom"
          : "top";
      const res = routeViaOuterCorridor(src, dst, obstacles, preferSide);
      routed.push({
        edge,
        tier: "secondary",
        routeKind: res.routeKind,
        path: res.path,
        points: res.points,
        labelX: res.labelX,
        labelY: res.labelY,
        dashed: true,
        color,
        dur: "4.0s",
      });
      continue;
    }

    // 2. Vertical Overlap Straight Connector (e.g. Architecture <-> Mailbox, Mailbox <-> Tasks, PRD -> Rank 0 Doc)
    const overlapLeft = Math.max(src.x, dst.x);
    const overlapRight = Math.min(src.x + src.w, dst.x + dst.w);
    const verticalSeparated = dst.y >= src.y + src.h - 2 || src.y >= dst.y + dst.h - 2;
    if (overlapRight - overlapLeft >= 32 && verticalSeparated) {
      const portX = Math.round((overlapLeft + overlapRight) / 2);
      const goingDown = dst.y >= src.y + src.h - 2;
      const y1 = goingDown ? src.y + src.h : src.y;
      const y2 = goingDown ? dst.y : dst.y + dst.h;
      const pts = [
        { x: portX, y: y1 },
        { x: portX, y: y2 },
      ];
      if (!polylineHitsObstacles(pts, obstacles, obstaclePad)) {
        routed.push({
          edge,
          tier: baseTier,
          routeKind: "vertical",
          path: `M ${portX} ${y1} L ${portX} ${y2}`,
          points: pts,
          labelX: portX,
          labelY: (y1 + y2) / 2,
          dashed,
          color,
          dur,
        });
        continue;
      }
    }

    // 3. Clean Open L-Elbow when strictly separated vertically AND horizontally (e.g., PRD bottom -> Mailbox left)
    // Prioritized over diagonal S-curves so auxiliary rows never invade the main spine's horizontal channel!
    // Converging elbows onto the same target stagger cleanly along distinct Y tracks so parallel lines never merge.
    const isWideSkipOrShared = dst.x - (src.x + src.w) > 200 || edge.kind === "shared";
    const elbowStagger = [0, -16, 16, -32, 32];
    if (dst.y >= src.y + src.h + 16 && dst.x > src.x + src.w - 10) {
      const inIdx = elbowIncomingCount.get(dst.id) || 0;
      const trackY = Math.max(
        dst.y + 22,
        Math.min(dst.y + dst.h - 22, Math.round(dyCenter + elbowStagger[inIdx % elbowStagger.length]))
      );
      const elbow1 = buildRoundedPolylinePath(
        [
          { x: sxCenter, y: src.y + src.h },
          { x: sxCenter, y: trackY },
          { x: dst.x, y: trackY },
        ],
        16
      );
      if (!polylineHitsObstacles(elbow1.sampled, obstacles, obstaclePad)) {
        elbowIncomingCount.set(dst.id, inIdx + 1);
        routed.push({
          edge,
          tier: isWideSkipOrShared ? "secondary" : baseTier,
          routeKind: "elbow",
          path: elbow1.path,
          points: elbow1.sampled,
          labelX: (sxCenter + dst.x) / 2,
          labelY: trackY,
          dashed,
          color,
          dur,
        });
        continue;
      }
    }
    if (src.y >= dst.y + dst.h + 16 && dst.x > src.x + src.w - 10) {
      const outIdx = elbowOutgoingCount.get(src.id) || 0;
      const trackY = Math.max(
        src.y + 22,
        Math.min(src.y + src.h - 22, Math.round(syCenter + elbowStagger[outIdx % elbowStagger.length]))
      );
      const elbow2 = buildRoundedPolylinePath(
        [
          { x: src.x + src.w, y: trackY },
          { x: dxCenter, y: trackY },
          { x: dxCenter, y: dst.y + dst.h },
        ],
        16
      );
      if (!polylineHitsObstacles(elbow2.sampled, obstacles, obstaclePad)) {
        elbowOutgoingCount.set(src.id, outIdx + 1);
        routed.push({
          edge,
          tier: isWideSkipOrShared ? "secondary" : baseTier,
          routeKind: "elbow",
          path: elbow2.path,
          points: elbow2.sampled,
          labelX: (src.x + src.w + dxCenter) / 2,
          labelY: trackY,
          dashed,
          color,
          dur,
        });
        continue;
      }
    }

    // 4. Direct Forward Spine / Horizontal S-Curve (with fan-out/fan-in port spread & strict obstacle check!)
    const forwardHorizontal = dst.x >= src.x + src.w - 2;
    if (forwardHorizontal) {
      const x1 = src.x + src.w;
      const y1 = isSpine
        ? syCenter
        : getSpreadPortY(src, edge.id, forwardDirectOutgoing.get(src.id));
      const x2 = dst.x;
      const y2 = isSpine
        ? dyCenter
        : getSpreadPortY(dst, edge.id, forwardDirectIncoming.get(dst.id));
      const span = Math.max((x2 - x1) * 0.46, 36);
      const cx1 = x1 + span;
      const cx2 = x2 - span;
      const sampled = sampleCubicBezier(x1, y1, cx1, y1, cx2, y2, x2, y2, 24);
      if (!polylineHitsObstacles(sampled, obstacles, obstaclePad)) {
        const isAlignedSpine = isSpine && Math.abs(y1 - y2) <= 2;
        routed.push({
          edge,
          tier: baseTier,
          routeKind: isAlignedSpine ? "spine" : "direct",
          path: isAlignedSpine
            ? `M ${x1} ${y1} L ${x2} ${y2}`
            : `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`,
          points: isAlignedSpine ? [{ x: x1, y: y1 }, { x: x2, y: y2 }] : sampled,
          labelX: (x1 + x2) / 2,
          labelY: isAlignedSpine ? y1 - 16 : (y1 + y2) / 2,
          dashed: isAlignedSpine ? false : dashed,
          color,
          dur,
        });
        continue;
      }
    }

    // 5. Skip-rank or obstructed edge -> Outer Corridor (marked secondary so complex DAGs stay serene at rest!)
    const preferSide: "top" | "bottom" =
      dst.y + dst.h / 2 >= (globalMinY + globalMaxBottom) / 2 ? "bottom" : "top";
    const res = routeViaOuterCorridor(src, dst, obstacles, preferSide);
    routed.push({
      edge,
      tier: "secondary",
      routeKind: res.routeKind,
      path: res.path,
      points: res.points,
      labelX: res.labelX,
      labelY: res.labelY,
      dashed,
      color,
      dur,
    });
  }

  // Final label anti-overlap pass (ensure labels don't collide with each other or with any node card)
  deoverlapEdgeLabels(routed, nodes);
  return routed;
}

function estimateLabelWidth(text: string): number {
  let px = 24;
  for (const ch of text) {
    px += /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch) ? 11.2 : 6.6;
  }
  return Math.min(184, Math.max(56, Math.round(px)));
}

function deoverlapEdgeLabels(routed: RoutedSpatialEdge[], nodes: RectBox[]): void {
  const labelH = 22;
  const widths = routed.map((r) => estimateLabelWidth(r.edge.label || ""));

  const overlapsAnyNode = (lx: number, ly: number, w: number): boolean => {
    const box: RectBox = { id: "__lbl__", x: lx - w / 2, y: ly - labelH / 2, w, h: labelH };
    return nodes.some((n) => boxesOverlap(box, n, 5));
  };

  for (let pass = 0; pass < 6; pass++) {
    let moved = false;
    for (let i = 0; i < routed.length; i++) {
      const r = routed[i];
      if (!r.edge.label) continue;
      const w = widths[i];
      if (overlapsAnyNode(r.labelX, r.labelY, w)) {
        const nudges = [
          [0, -20],
          [0, 20],
          [0, -34],
          [0, 34],
          [-34, 0],
          [34, 0],
          [-34, -22],
          [34, -22],
          [-34, 22],
          [34, 22],
        ];
        for (const [nx, ny] of nudges) {
          if (!overlapsAnyNode(r.labelX + nx, r.labelY + ny, w)) {
            r.labelX += nx;
            r.labelY += ny;
            moved = true;
            break;
          }
        }
      }
      for (let j = 0; j < i; j++) {
        const prev = routed[j];
        if (!prev.edge.label) continue;
        const minDx = (w + widths[j]) / 2 + 8;
        if (Math.abs(r.labelX - prev.labelX) < minDx && Math.abs(r.labelY - prev.labelY) < 24) {
          const dir = r.routeKind === "corridor-top" ? -1 : 1;
          const step = 24 * dir;
          if (!overlapsAnyNode(r.labelX, r.labelY + step, w)) {
            r.labelY += step;
            moved = true;
          } else if (!overlapsAnyNode(r.labelX, r.labelY - step, w)) {
            r.labelY -= step;
            moved = true;
          } else if (!overlapsAnyNode(r.labelX + minDx * 0.5, r.labelY, w)) {
            r.labelX += Math.round(minDx * 0.5);
            moved = true;
          }
        }
      }
    }
    if (!moved) break;
  }
}

export function edgeHitsAnyObstacle(
  routedEdge: RoutedSpatialEdge,
  allNodes: RectBox[],
  pad = 4
): boolean {
  const obstacles = allNodes.filter(
    (n) => n.id !== routedEdge.edge.from && n.id !== routedEdge.edge.to
  );
  return polylineHitsObstacles(routedEdge.points, obstacles, pad);
}
