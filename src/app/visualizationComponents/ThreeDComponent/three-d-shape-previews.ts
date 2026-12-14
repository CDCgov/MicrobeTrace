import { TreeNode } from 'primeng/api';
import { THREE_D_DEFAULT_LIGHTING_MODE, THREE_D_NODE_SHAPES, type ThreeDSettings } from './three-d-network.model';
import { THREE_D_RENDERED_PREVIEWS } from './three-d-shape-previews.generated';

/** Embedded captures keep keys self-contained in image and SVG exports. */
export function threeDShapePreview(shape: string, lighting: ThreeDSettings['lightingMode'] = THREE_D_DEFAULT_LIGHTING_MODE): string {
  return THREE_D_RENDERED_PREVIEWS[`${lighting}:${shape}`] ?? THREE_D_RENDERED_PREVIEWS[`${lighting}:sphere`];
}

const trees = new Map<string, TreeNode[]>();
export function threeDShapeTree(lighting: ThreeDSettings['lightingMode'] = THREE_D_DEFAULT_LIGHTING_MODE): TreeNode[] {
  if (!trees.has(lighting)) trees.set(lighting, THREE_D_NODE_SHAPES.map(shape => ({
    key: shape.value, label: shape.label, leaf: true, selectable: true, icon: 'shape-tree-preview',
    data: { key: shape.value, name: shape.label, previewSrc: threeDShapePreview(shape.value, lighting) },
  })));
  return trees.get(lighting)!;
}
export const THREE_D_SHAPE_TREE = threeDShapeTree();
