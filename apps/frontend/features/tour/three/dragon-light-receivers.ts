import * as THREE from "three";
import { createDragonRgbUniforms, DRAGON_RGB_GLSL } from "./dragon-rgb";

function isDragonSurface(name: string): boolean {
  return name.startsWith("CR_LED_ThepSon_NhanAnhSang")
    || name.startsWith("CR_ThucTe_CR_VongLED_XanhNhat");
}

/** Receiver linking for this rig: all spots are RGB; RGB rectangles precede street rectangles. */
export function createDragonLightReceivers(rgb = createDragonRgbUniforms()) {
  const areaCount = { value: 0 };
  const saved = new Map<THREE.MeshStandardMaterial, {
    compile: THREE.Material["onBeforeCompile"];
    cacheKey: THREE.Material["customProgramCacheKey"];
  }>();
  const streetFragment = THREE.ShaderChunk.lights_fragment_begin
    .replace("#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )", "#if 0")
    .replace(
      "RE_Direct_RectArea( rectAreaLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );",
      `if ( float( UNROLLED_LOOP_INDEX ) >= tourDragonRgbAreaCount ) {
        RE_Direct_RectArea( rectAreaLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
      }`,
    );
  const dragonFragment = THREE.ShaderChunk.lights_fragment_begin.replace(
    "getSpotLightInfo( spotLight, geometryPosition, directLight );",
    "getSpotLightInfo( spotLight, geometryPosition, directLight );\n directLight.color *= dragonRgbAt(vDragonWorldX);",
  ).replace(
    "RE_Direct_RectArea( rectAreaLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );",
    `if ( float( UNROLLED_LOOP_INDEX ) < tourDragonRgbAreaCount ) {
      rectAreaLight.color *= dragonRgbAt(vDragonWorldX);
      RE_Direct_RectArea( rectAreaLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    }`,
  );
  return {
    capture(root: THREE.Object3D) {
      root.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          if (!(material instanceof THREE.MeshStandardMaterial) || saved.has(material)) continue;
          const dragon = isDragonSurface(material.name);
          const led = material.name.startsWith("LED_Flex_RGB_Phase_") || material.name.startsWith("LED_Burst_Lentille_RGB");
          const compile = material.onBeforeCompile;
          const cacheKey = material.customProgramCacheKey;
          // Evaluate the original key before replacing its compile hook.
          const originalKey = cacheKey.call(material);
          saved.set(material, { compile, cacheKey });
          material.onBeforeCompile = (shader, renderer) => {
            compile.call(material, shader, renderer);
            shader.uniforms.tourDragonRgbAreaCount = areaCount;
            if (dragon || led) {
              Object.assign(shader.uniforms, rgb);
              shader.vertexShader = "varying float vDragonWorldX;\n" + shader.vertexShader.replace(
                "#include <project_vertex>",
                "#include <project_vertex>\n vDragonWorldX = (modelMatrix * vec4(transformed, 1.0)).x;",
              );
              shader.fragmentShader = "varying float vDragonWorldX;\n" + DRAGON_RGB_GLSL + "\n" + shader.fragmentShader;
              if (led) shader.fragmentShader = shader.fragmentShader.replace(
                "#include <emissivemap_fragment>",
                "#include <emissivemap_fragment>\n totalEmissiveRadiance = dragonRgbAt(vDragonWorldX) * max(max(emissive.r, emissive.g), emissive.b);",
              );
            }
            shader.fragmentShader = "uniform float tourDragonRgbAreaCount;\n" + shader.fragmentShader
              .replace("#include <lights_fragment_begin>", dragon ? dragonFragment : streetFragment);
          };
          material.customProgramCacheKey = () => `${originalKey}:dragon-receivers-v3:${dragon ? "dragon" : led ? "led" : "street"}`;
          material.needsUpdate = true;
        }
      });
    },
    setRgbAreaCount(count: number) {
      areaCount.value = count;
    },
    dispose() {
      for (const [material, previous] of saved) {
        material.onBeforeCompile = previous.compile;
        material.customProgramCacheKey = previous.cacheKey;
        material.needsUpdate = true;
      }
      saved.clear();
    },
  };
}
