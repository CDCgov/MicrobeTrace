import * as Three from 'three';
import { createThreeDLighting } from './three-d-lighting';

describe('3D shape lighting', () => {
  it('uses the optimized key and neutral fill lighting', () => {
    const { lights } = createThreeDLighting(Three);
    expect(lights.map(light => light.intensity)).toEqual([0.28, 3.4, 0.38]);
    expect(lights[2].color.getHexString()).toBe('ffffff');
  });
  it('keeps the main and fill lights at the same angles relative to the camera as it rotates', () => {
    const camera = new Three.PerspectiveCamera(); camera.position.set(0, 0, 100); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
    const following = createThreeDLighting(Three, true), fixed = createThreeDLighting(Three);
    const target = new Three.Vector3(10, 20, 30), position = camera.position.clone();
    following.update(camera, target); fixed.update(camera, target);
    const directionalLights = following.lights.slice(1) as Three.DirectionalLight[];
    const startDirections = directionalLights.map(light => light.position.clone().sub(target));
    camera.rotateY(Math.PI / 2); camera.updateMatrixWorld(); following.update(camera, target); fixed.update(camera, target);
    directionalLights.forEach((light, index) => {
      const direction = light.position.clone().sub(target);
      expect(direction.distanceTo(startDirections[index])).toBeGreaterThan(1);
      expect(direction.applyQuaternion(camera.quaternion.clone().invert()).distanceTo(startDirections[index])).toBeCloseTo(0);
      expect(light.target.position.toArray()).toEqual(target.toArray());
    });
    expect(fixed.lights[1].position.toArray()).toEqual([-3, 6, 10]);
    expect(fixed.lights[2].position.toArray()).toEqual([6, 1, -4]);
    expect(camera.position.toArray()).toEqual(position.toArray());
  });
});
