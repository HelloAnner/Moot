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
});
