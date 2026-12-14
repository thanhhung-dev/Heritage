import * as THREE from "three";

export const STREET_LAMP_COLOR = 0xffcb88;
export const BRIDGE_ASPHALT = "WEB_SH_Mat_duong_Nhua_hat_min";

const ROAD_LIGHT = new Map([
  [BRIDGE_ASPHALT, 0x948d80],
  ["WEB_SH_Vach_tim_Vang_cu_nhe", 0xffd04c],
  ["WEB_SH_Bo_via_be_tong_xam", 0xc8bfaa],
  ["WEB_SH_Via_he_Gach_do_mach_nho", 0x865643],
]);

// GLB gộp cả mặt trên và đáy cầu vào cùng một mesh. Chỉ bù sáng phía trên,
// sau tone mapping để vẫn thấy đường giữa các cột đèn khi phơi sáng bằng 0.
export function lightRoadSurface(original: THREE.Material) {
  const color = ROAD_LIGHT.get(original.name);
  if (color === undefined || !(original instanceof THREE.MeshStandardMaterial)) return null;
  const lit = original.clone();
  lit.fog = false;
  lit.onBeforeCompile = (shader) => {
    shader.uniforms.hanRoadLight = { value: new THREE.Color(color) };
    shader.vertexShader = `varying float hanRoadTop;
      ` + shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
      hanRoadTop = smoothstep(0.15, 0.85, normal.y);`);
    shader.fragmentShader = `uniform vec3 hanRoadLight;
      varying float hanRoadTop;
      ` + shader.fragmentShader.replace("#include <tonemapping_fragment>", `#include <tonemapping_fragment>
      vec3 roadLight = hanRoadLight;
      #ifdef USE_MAP
        roadLight *= 0.72 + 0.96 * sqrt(diffuseColor.rgb);
      #endif
      gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0), roadLight * hanRoadTop);`);
  };
  return lit;
}

export function isStreetLamp(name: string) {
  return name === "WEB_SH_Den_Kinh_tan_quang" || name === "WEB_SH_LED_Den_duong_3000K";
}

// Hai bản ngày và đêm của GLB cũ có thể chứa hai chóa đèn cùng vị trí.
export function createStreetLights(root: THREE.Object3D, lenses: THREE.Mesh[], roads: THREE.Mesh[]) {
  if (!lenses.length) return null;
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  const centers: THREE.Vector3[] = [];
  for (const lens of lenses) {
    const center = new THREE.Box3().setFromObject(lens).getCenter(new THREE.Vector3()).applyMatrix4(inverse);
    if (!centers.some((p) => p.distanceToSquared(center) < 0.01)) centers.push(center);
  }

  const geometry = new THREE.BufferGeometry().setFromPoints(centers);
  const halos = new THREE.Points(geometry, new THREE.ShaderMaterial({
    vertexShader: `
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        view.xyz += normalize(-view.xyz) * 0.32;
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp(950.0 * projectionMatrix[1][1] / max(1.0, -view.z), 8.0, 68.0);
      }`,
    fragmentShader: `
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float halo = exp(-5.0 * r * r);
        float core = 1.0 - smoothstep(0.04, 0.23, r);
        gl_FragColor = vec4(mix(vec3(1.0, 0.43, 0.09), vec3(1.0, 0.92, 0.68), core),
          min(1.0, 0.69 * halo + core) * (1.0 - smoothstep(0.8, 1.0, r)));
        #include <colorspace_fragment>
      }`,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false,
  }));
  halos.name = "HanStreetLampHalos";
  halos.raycast = () => {};
  root.add(halos);

  // Chiếu xuống đúng mặt đường dốc. Mọi vệt sáng dùng chung một lần vẽ.
  const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(24, 9.5), new THREE.ShaderMaterial({
    vertexShader: `
      varying vec2 offset;
      void main() {
        offset = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec2 offset;
      void main() {
        float falloff = 1.0 - smoothstep(0.0, 1.0, length(offset));
        gl_FragColor = vec4(1.0, 0.54, 0.2, 0.35 * falloff * mix(0.4, 1.0, falloff));
        #include <colorspace_fragment>
      }`,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false,
  }), centers.length);
  pools.name = "HanStreetLampPools";
  pools.raycast = () => {};
  pools.count = 0;
  const ray = new THREE.Raycaster();
  ray.ray.direction.set(0, -1, 0).transformDirection(root.matrixWorld);
  const plane = new THREE.Object3D();
  const up = new THREE.Vector3(0, 0, 1);
  for (const center of centers) {
    ray.ray.origin.copy(center).applyMatrix4(root.matrixWorld);
    const hit = ray.intersectObjects(roads, false)[0];
    if (!hit?.face) continue;
    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).transformDirection(inverse);
    if (normal.y < 0) normal.negate();
    plane.position.copy(hit.point).applyMatrix4(inverse).addScaledVector(normal, 0.035);
    plane.quaternion.setFromUnitVectors(up, normal);
    plane.updateMatrix();
    pools.setMatrixAt(pools.count++, plane.matrix);
  }
  if (pools.count) root.add(pools);

  return () => {
    halos.removeFromParent();
    geometry.dispose();
    halos.material.dispose();
    pools.removeFromParent();
    pools.dispose();
    pools.geometry.dispose();
    pools.material.dispose();
  };
}
