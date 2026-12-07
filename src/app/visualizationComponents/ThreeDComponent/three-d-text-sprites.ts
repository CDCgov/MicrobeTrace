import type * as Three from 'three';

export interface ThreeDLabelView { camera: Three.Camera; height: number; }

const labelFontSize = 48;
const labelHeight = 64;

export function labelWorldHeight(view: ThreeDLabelView, point: { x?: number; y?: number; z?: number }, fontSize: number): number {
  const m = view.camera.matrixWorldInverse.elements;
  const depth = Math.max(0.001, Math.abs(m[2] * (point.x ?? 0) + m[6] * (point.y ?? 0) + m[10] * (point.z ?? 0) + m[14]));
  return fontSize * (labelHeight / labelFontSize) * 2 * depth / (Math.abs(view.camera.projectionMatrix.elements[5]) * Math.max(1, view.height));
}

/** Textures are shared by text and released when labels leave the visible graph. */
export class ThreeDTextSprites {
  private materials = new Map<string, Three.SpriteMaterial>();
  constructor(private three: typeof Three) {}

  update(parent: Three.Object3D, name: string, text: string, height: number): Three.Sprite | null {
    let sprite = parent.getObjectByName(name) as Three.Sprite | undefined;
    if (!text) { if (sprite) parent.remove(sprite); return null; }
    let material = this.materials.get(text);
    if (!material) {
      material = new this.three.SpriteMaterial({ map: this.createTexture(text), transparent: true, depthTest: false });
      this.materials.set(text, material);
    }
    if (!sprite) { sprite = new this.three.Sprite(material); sprite.name = name; parent.add(sprite); }
    sprite.material = material;
    const { width, height: textureHeight } = material.map!.image;
    sprite.scale.set(height * width / textureHeight, height, 1);
    sprite.renderOrder = 20;
    return sprite;
  }

  withExportTextures(fontPixels: number, maxTextureSize: number, render: () => void): void {
    const density = Math.ceil(fontPixels / labelFontSize);
    if (density <= 1) { render(); return; }

    const originalTextures = new Map<Three.SpriteMaterial, Three.Texture>();
    try {
      this.materials.forEach((material, text) => {
        const original = material.map!;
        const { width, height } = original.image;
        const scale = Math.min(density, Math.floor(maxTextureSize / Math.max(width, height)));
        if (scale <= 1) return;
        material.map = this.createTexture(text, scale, width);
        originalTextures.set(material, original);
      });
      render();
    } finally {
      originalTextures.forEach((original, material) => {
        material.map?.dispose();
        material.map = original;
      });
    }
  }

  private createTexture(text: string, scale = 1, width?: number): Three.CanvasTexture {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    const font = `${labelFontSize}px Roboto, Arial, sans-serif`;
    context.font = font;
    const labelWidth = width ?? Math.min(4096, Math.ceil(context.measureText(text).width) + 16);
    canvas.width = labelWidth * scale;
    canvas.height = labelHeight * scale;
    context.scale(scale, scale);
    context.font = font;
    context.textBaseline = 'middle';
    context.lineWidth = 6;
    context.strokeStyle = '#ffffff';
    context.strokeText(text, 8, labelHeight / 2, labelWidth - 16);
    context.fillStyle = '#222222';
    context.fillText(text, 8, labelHeight / 2, labelWidth - 16);
    return new this.three.CanvasTexture(canvas);
  }

  retain(texts: Iterable<string>): void {
    const used = new Set(texts);
    this.materials.forEach((material, text) => {
      if (!used.has(text)) { material.map?.dispose(); material.dispose(); this.materials.delete(text); }
    });
  }
  destroy(): void { this.retain([]); }
}
