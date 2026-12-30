import {
  Color, HemisphereLight, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, PlaneGeometry, PMREMGenerator, Scene,
} from 'three';

const SOFTBOXES = [
  { position: [-3, 4, 5], size: [4, 2], intensity: 14 },
  { position: [4, 1, 3], size: [3, 4], intensity: 0.6 },
];

export const createLogoMaterial = () => new MeshPhysicalMaterial({
  color: 0xffff00,
  metalness: 0,
  roughness: 0.12,
  clearcoat: 1,
  clearcoatRoughness: 0.06,
});

export const createAmbientLight = () => new HemisphereLight(0xffffff, 0x22222c, 0.06);

/**
 * Two fixed softboxes in a neutral studio, prefiltered for reflections. The same
 * environment lights the solid at every orientation; nothing follows its pose.
 * Returns a render target, which must be created again after a lost context.
 */
export function createStudio(renderer) {
  const studio = new Scene();
  studio.background = new Color(0x181820);
  const geometry = new PlaneGeometry(1, 1);
  const panels = SOFTBOXES.map(({ position, size, intensity }) => {
    const panel = new Mesh(geometry, new MeshBasicMaterial({ color: new Color(intensity, intensity, intensity) }));
    panel.position.set(...position);
    panel.scale.set(...size, 1);
    panel.lookAt(0, 0, 0);
    return panel;
  });
  studio.add(...panels);

  const generator = new PMREMGenerator(renderer);
  const target = generator.fromScene(studio, 0.025);
  generator.dispose();
  geometry.dispose();
  panels.forEach(panel => panel.material.dispose());
  return target;
}
