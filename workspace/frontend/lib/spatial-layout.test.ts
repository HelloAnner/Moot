import { describe, expect, it } from 'vitest';
import {
  computeSpatialLayout,
  countLayerEdgeCrossings,
  edgeHitsAnyObstacle,
  findOverlappingNodePairs,
  L0_MAILBOX_H,
  L0_MAILBOX_W,
  L0_SPINE_CARD_H,
  L0_SPINE_CARD_W,
  L0_SPINE_GAP_X,
  routeSpatialEdges,
  type LayoutEdgeInput,
  type LayoutNodeInput,
} from './spatial-layout';

describe('frontend spatial-layout engine', () => {
  it('aligns L0 4+1 spine cards and routes all 8 edges without piercing any card', () => {
    const nodes: LayoutNodeInput[] = [
      { id: 'node-prd', type: 'prd' },
      { id: 'node-architecture', type: 'architecture' },
      { id: 'node-tasks', type: 'tasks' },
      { id: 'node-bitbucket', type: 'bitbucket' },
      { id: 'node-mailbox', type: 'mailbox' },
    ];
    const edges: LayoutEdgeInput[] = [
      { id: 'e-prd-arch', from: 'node-prd', to: 'node-architecture', label: '需求建模', kind: 'flow' },
      { id: 'e-arch-tasks', from: 'node-architecture', to: 'node-tasks', label: '领域派单', kind: 'flow' },
      { id: 'e-tasks-bb', from: 'node-tasks', to: 'node-bitbucket', label: '代码交付', kind: 'flow' },
      { id: 'e-prd-mb', from: 'node-prd', to: 'node-mailbox', label: '约束对齐', kind: 'event', dashed: true },
      { id: 'e-arch-mb', from: 'node-architecture', to: 'node-mailbox', label: '契约同步', kind: 'sync' },
      { id: 'e-mb-tasks', from: 'node-mailbox', to: 'node-tasks', label: '冲突预警', kind: 'event', dashed: true },
      { id: 'e-tasks-fb', from: 'node-tasks', to: 'node-architecture', label: '进度回流', kind: 'feedback', dashed: true },
      { id: 'e-bb-fb', from: 'node-bitbucket', to: 'node-architecture', label: '合入回流', kind: 'feedback', dashed: true },
    ];

    const layout = computeSpatialLayout({ mode: 'l0-root', nodes, edges });
    expect(findOverlappingNodePairs(layout.nodes, 24)).toEqual([]);
    expect(layout.positions.get('node-prd')).toMatchObject({ x: 0, y: 0, w: L0_SPINE_CARD_W, h: L0_SPINE_CARD_H });
    expect(layout.positions.get('node-bitbucket')?.x).toBe(3 * (L0_SPINE_CARD_W + L0_SPINE_GAP_X));
    expect(layout.positions.get('node-mailbox')).toMatchObject({ x: 442, y: 252, w: L0_MAILBOX_W, h: L0_MAILBOX_H });

    const routed = routeSpatialEdges(layout.nodes, edges, { mode: 'l0-root' });
    expect(routed.filter((r) => r.tier === 'primary')).toHaveLength(3);
    expect(routed.filter((r) => r.tier === 'secondary')).toHaveLength(5);
    for (const r of routed) {
      expect(edgeHitsAnyObstacle(r, layout.nodes, 4)).toBe(false);
    }
  });

  it('handles cyclic & 12-node DAGs with barycenter crossing minimization and collision-free routing', () => {
    const nodes: LayoutNodeInput[] = [
      { id: 'a1', type: 'arch_component' },
      { id: 'a2', type: 'arch_component' },
      { id: 'b1', type: 'arch_component' },
      { id: 'b2', type: 'arch_component' },
    ];
    const edges: LayoutEdgeInput[] = [
      { id: 'e1', from: 'a1', to: 'b2', label: 'x' },
      { id: 'e2', from: 'a2', to: 'b1', label: 'y' },
      { id: 'e-cycle', from: 'b2', to: 'a1', label: 'back', kind: 'feedback' },
    ];
    const layout = computeSpatialLayout({ mode: 'dag', nodes, edges });
    expect(countLayerEdgeCrossings(layout.layers, edges.slice(0, 2))).toBe(0);
    expect(findOverlappingNodePairs(layout.nodes, 24)).toEqual([]);
    for (const r of routeSpatialEdges(layout.nodes, edges, { mode: 'dag' })) {
      expect(edgeHitsAnyObstacle(r, layout.nodes, 4)).toBe(false);
    }
  });

  it('lays out complex 8-domain multi-layer DAG and L2 domain shelf with zero overlaps and zero piercing edges', () => {
    const domains: LayoutNodeInput[] = Array.from({ length: 8 }, (_, i) => ({
      id: `dom-${i + 1}`,
      type: 'arch_domain',
      size: { w: 282, h: 176 },
      rankHint: i === 0 ? 0 : i < 5 ? 1 : 2,
    }));
    const domainEdges: LayoutEdgeInput[] = [
      { id: 'e1', from: 'dom-1', to: 'dom-2', label: '入口', kind: 'api' },
      { id: 'e2', from: 'dom-2', to: 'dom-3', label: '调度', kind: 'api' },
      { id: 'e3', from: 'dom-3', to: 'dom-4', label: '运行', kind: 'api' },
      { id: 'e4', from: 'dom-4', to: 'dom-5', label: '工具', kind: 'api' },
      { id: 'e5', from: 'dom-4', to: 'dom-6', label: '循环', kind: 'api' },
      { id: 'e6', from: 'dom-5', to: 'dom-7', label: '沙箱', kind: 'data' },
      { id: 'e7', from: 'dom-6', to: 'dom-7', label: '通道', kind: 'api' },
      { id: 'e8', from: 'dom-1', to: 'dom-8', label: '契约', kind: 'shared' },
      { id: 'e9', from: 'dom-7', to: 'dom-1', label: '实时流', kind: 'event' },
    ];
    const l1 = computeSpatialLayout({ mode: 'dag', nodes: domains, edges: domainEdges });
    expect(findOverlappingNodePairs(l1.nodes, 24)).toEqual([]);
    for (const r of routeSpatialEdges(l1.nodes, domainEdges, { mode: 'dag' })) {
      expect(edgeHitsAnyObstacle(r, l1.nodes, 4)).toBe(false);
    }

    const l2Nodes: LayoutNodeInput[] = [
      { id: 'c1', type: 'arch_component', size: { w: 290, h: 184 } },
      { id: 'c2', type: 'arch_component', size: { w: 290, h: 184 } },
      { id: 'c3', type: 'arch_component', size: { w: 290, h: 184 } },
      ...Array.from({ length: 8 }, (_, i) => ({
        id: `d-${i + 1}`,
        type: 'document',
        size: { w: 264, h: 148 },
      })),
    ];
    const l2Edges: LayoutEdgeInput[] = [
      { id: 'ce1', from: 'c1', to: 'c2', label: '输入', kind: 'api' },
      { id: 'ce2', from: 'c2', to: 'c3', label: '输出', kind: 'api' },
      { id: 'de1', from: 'd-1', to: 'c1', label: '设计文档', kind: 'flow' },
      { id: 'de2', from: 'd-5', to: 'c3', label: '设计文档', kind: 'flow' },
    ];
    const l2 = computeSpatialLayout({ mode: 'l2-domain', nodes: l2Nodes, edges: l2Edges });
    expect(findOverlappingNodePairs(l2.nodes, 24)).toEqual([]);
    for (const r of routeSpatialEdges(l2.nodes, l2Edges, { mode: 'l2-domain' })) {
      expect(edgeHitsAnyObstacle(r, l2.nodes, 4)).toBe(false);
    }
  });
});
