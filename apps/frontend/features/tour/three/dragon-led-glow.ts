import * as THREE from "three";
import { createDragonRgbUniforms, DRAGON_RGB_GLSL } from "./dragon-rgb";

/** One point per connected lamp, taken from the authored emissive geometry. */
export function createDragonLedGlow(root: THREE.Object3D, rgb = createDragonRgbUniforms()): THREE.Points | null {
  const positions: number[] = [];
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  const body: THREE.Mesh[] = [];
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    if (materials.some((material) => material.name.startsWith("CR_LED_ThepSon_NhanAnhSang"))) body.push(object);
  });
  const bodyBox = new THREE.Box3();
  for (const mesh of body) bodyBox.union(new THREE.Box3().setFromObject(mesh));
  const bodyCenter = bodyBox.getCenter(new THREE.Vector3());
  const bodySize = bodyBox.getSize(new THREE.Vector3());
  // glTF uses Y up. The bridge's narrow horizontal axis is the side of the dragon.
  const sideAxis = bodySize.x < bodySize.z ? "x" : "z";
  const raycaster = new THREE.Raycaster();
  const surfacePoint = (point: THREE.Vector3): THREE.Vector3 => {
    if (!body.length) return point;
    const world = root.localToWorld(point.clone());
    const outward = new THREE.Vector3();
    outward[sideAxis] = world[sideAxis] >= bodyCenter[sideAxis] ? 1 : -1;
    const reach = bodySize[sideAxis] + 1;
    raycaster.set(world.clone().addScaledVector(outward, reach), outward.clone().negate());
    raycaster.far = reach;
    const hit = raycaster.intersectObjects(body, false)[0];
    // Some authored Burst lenses sit inside the steel. Place their halo at the steel surface.
    if (hit && hit.point.clone().sub(world).dot(outward) > 0) {
      return root.worldToLocal(hit.point.addScaledVector(outward, 0.15));
    }
    return point;
  };
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    const geometry = object.geometry;
    const attribute = geometry.getAttribute("position");
    if (!attribute) return;
    const transform = inverse.clone().multiply(object.matrixWorld);
    const index = geometry.index;
    const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: index?.count ?? attribute.count, materialIndex: 0 }];
    for (const group of groups) {
      const material = materials[group.materialIndex ?? 0];
      const match = /^LED_Flex_RGB_Phase_(\d+)/.exec(material?.name ?? "");
      if (!match && !material?.name.startsWith("LED_Burst_Lentille_RGB")) continue;
      const vertices: THREE.Vector3[] = [];
      const parents: number[] = [];
      const keys = new Map<string, number>();
      const find = (value: number): number => {
        while (parents[value] !== value) {
          parents[value] = parents[parents[value]];
          value = parents[value];
        }
        return value;
      };
      const vertex = (offset: number) => {
        const point = new THREE.Vector3().fromBufferAttribute(attribute, index ? index.getX(offset) : offset);
        const key = `${Math.round(point.x * 1000)},${Math.round(point.y * 1000)},${Math.round(point.z * 1000)}`;
        let id = keys.get(key);
        if (id === undefined) {
          id = vertices.length;
          keys.set(key, id);
          vertices.push(point);
          parents.push(id);
        }
        return id;
      };
      for (let i = group.start; i + 2 < group.start + group.count; i += 3) {
        const a = vertex(i), b = vertex(i + 1), c = vertex(i + 2);
        parents[find(b)] = find(a);
        parents[find(c)] = find(a);
      }
      const islands = new Map<number, THREE.Box3>();
      vertices.forEach((point, i) => {
        const id = find(i);
        let box = islands.get(id);
        if (!box) { box = new THREE.Box3(); islands.set(id, box); }
        box.expandByPoint(point);
      });
      for (const box of islands.values()) {
        let point = box.getCenter(new THREE.Vector3()).applyMatrix4(transform);
        if (!match) point = surfacePoint(point);
        positions.push(...point.toArray());
      }
    }
  });
  if (!positions.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  const material = new THREE.ShaderMaterial({
    uniforms: { night: { value: 0 }, seconds: rgb.dragonRgbSeconds, ...rgb },
    vertexShader: `
      ${DRAGON_RGB_GLSL}
      varying vec3 ledColor;
      void main() {
        ledColor = dragonRgbAt((modelMatrix * vec4(position, 1.0)).x);
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        // The lamp centre is inside its lens; move only to the lens surface.
        viewPosition.xyz += normalize(-viewPosition.xyz) * .8;
        gl_Position = projectionMatrix * viewPosition;
        gl_PointSize = 4.5;
      }`,
    fragmentShader: `
      uniform float night;
      varying vec3 ledColor;
      void main() {
        float r = length(gl_PointCoord - .5) * 2.0;
        if (r > 1.0) discard;
        gl_FragColor = vec4(ledColor, (1.0 - smoothstep(.15, 1.0, r)) * night);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const points = new THREE.Points(geometry, material);
  points.name = "Dragon_Authored_LED_Glow";
  points.visible = false;
  points.raycast = () => {};
  root.add(points);
  return points;
}
