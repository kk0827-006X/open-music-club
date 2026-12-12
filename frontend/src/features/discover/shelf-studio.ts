import * as THREE from 'three';
import { createArchiveLighting } from '../../rhine/archive-lighting';

// 推荐架按视口像素布置。灯和阴影相机随视口缩放，光线方向始终保持不变。
export function createShelfStudio(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
  const key = createArchiveLighting(renderer, scene, 'refined');
  renderer.toneMappingExposure = 0.91;
  scene.environmentIntensity = 0.46;
  key.color.set('#fff9f2');
  key.intensity = 1.85;
  key.castShadow = true;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const shadow = key.shadow;
  shadow.mapSize.set(1024, 1024);
  shadow.radius = 3.5;
  shadow.intensity = 0.54;
  shadow.bias = -0.00035;
  return {
    resize(width: number, height: number) {
      const span = Math.max(width * 0.78, height * 1.22);
      key.position.set(-1.05, 1.5, 1.8).multiplyScalar(span);
      shadow.normalBias = span * 0.0015;
      Object.assign(shadow.camera, {
        left: -span,
        right: span,
        top: span,
        bottom: -span,
        near: 1,
        far: span * 5,
      });
      shadow.camera.updateProjectionMatrix();
    },
    dispose: () => shadow.dispose(),
  };
}

// GLB 由推荐页单独加载。只修改模板一次，所有槽位共享几何与材质。
export function prepareShelfModel(model: THREE.Object3D) {
  model.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || !(node.material instanceof THREE.MeshStandardMaterial))
      return;
    const material = node.material;
    const surface = material.name.replace(/\.\d+$/, '');
    // 用盒内的薄板代表整个外壳投影，避免半透明的内外壳重复投影。
    node.castShadow = surface === 'Optical_Diffuser';
    node.receiveShadow = !node.castShadow;
    if (surface === 'Optical_Diffuser') {
      material.color.set('#d8ccba');
      material.roughness = 0.8;
    }
    if (!(material instanceof THREE.MeshPhysicalMaterial)) return;
    if (surface === 'Ivory_Edges') {
      material.transmission = 0;
      material.roughness = 0.46;
      material.color.set('#e2d5c2');
    }
    if (surface !== 'Frosted_Polymer') return;
    material.transmission = 0.32;
    material.roughness = 0.42;
    material.color.set('#fffaf1');
    material.clearcoat = 0.12;
    material.clearcoatRoughness = 0.42;
    // 在模型局部坐标下模拟下方较弱的棚内反光，转动时明暗随外壳移动。
    const geometry = node.geometry;
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox!;
    const vertices = geometry.getAttribute('position');
    const tint = new THREE.BufferAttribute(new Float32Array(vertices.count * 3), 3);
    for (let i = 0; i < vertices.count; i++) {
      const y = THREE.MathUtils.inverseLerp(bounds.min.y, bounds.max.y, vertices.getY(i));
      const value = 0.65 + 0.35 * y;
      tint.setXYZ(i, value, value, value);
    }
    geometry.setAttribute('color', tint);
    material.vertexColors = true;
  });
}

// 封面保留原图的基础色，再叠加随方向和遮挡变化的漫反射。
export function setPrintMap(material: THREE.MeshLambertMaterial, map: THREE.Texture) {
  material.map?.dispose();
  material.map = material.emissiveMap = map;
  // 为环境光、主灯留出漫反射余量，浅色印刷品不能被照成纯白。
  material.color.setScalar(0.3);
  material.emissive.setScalar(0.61);
  material.needsUpdate = true;
}

// 阴影位于盒底的水平面上，内层贴合盒底，外层向主光的反方向散开。
export function shelfFootprint(geometry: THREE.PlaneGeometry, size: THREE.Vector3) {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    uniforms: { lift: { value: 0 } },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform float lift;
      void main() {
        vec2 p = (vUv - 0.5) * vec2(1.42, 0.66);
        vec2 edge = max(abs(p) - vec2(0.475, 0.023), 0.0);
        float core = exp(-dot(edge, edge) / 0.00062);
        vec2 offset = max(abs(p - vec2(0.015, 0.03)) - vec2(0.415, 0.0), 0.0);
        float spread = exp(-dot(offset, offset) / mix(0.010, 0.018, lift));
        float alpha = 0.27 * core * (1.0 - lift) + 0.21 * spread * (1.0 - 0.42 * lift);
        gl_FragColor = vec4(0.13, 0.10, 0.07, alpha);
      }
    `,
  });
  const shadow = new THREE.Mesh(geometry, material);
  shadow.scale.set(size.x * 1.42, size.x * 0.66, 1);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -size.y / 2;
  // 软影不能扩大合辑点击区域。
  shadow.raycast = () => {};
  return shadow;
}
