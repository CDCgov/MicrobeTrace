import type * as Three from 'three';

/** Shared by the network and cached legend captures. */
export function createThreeDLighting(three: typeof Three, followCamera = false): {
  lights: Three.Light[]; update: (camera: Three.Camera, target?: Three.Vector3) => void;
} {
  // A stronger oblique key and restrained ambient/fill separate adjacent faces
  // while keeping the shaded side readable in the node's category color.
  const ambient = new three.AmbientLight(0xffffff, 0.28);
  const key = new three.DirectionalLight(0xffffff, 3.4);
  const fill = new three.DirectionalLight(0xffffff, 0.38);
  const keyOffset = new three.Vector3(-3, 6, 10);
  const fillOffset = new three.Vector3(6, 1, -4);
  const origin = new three.Vector3();
  key.position.copy(keyOffset);
  fill.position.copy(fillOffset);
  fill.target = key.target;
  return { lights: [ambient, key, fill], update(camera, target) {
    if (!followCamera) return;
    const focus = target ?? origin;
    key.position.copy(keyOffset).applyQuaternion(camera.quaternion).add(focus);
    fill.position.copy(fillOffset).applyQuaternion(camera.quaternion).add(focus);
    key.target.position.copy(focus);
    key.target.updateMatrixWorld();
  } };
}
