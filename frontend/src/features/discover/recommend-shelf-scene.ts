import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createShelfStudio, prepareShelfModel, shelfFootprint, setPrintMap } from './shelf-studio';
import { assetUrl } from '../../rhine/asset-url';
import { disposeThreeTree } from '../../rhine/three-resources';
import { FALLBACK_COVER } from '../../shared/music';
import { shelfColor } from './shelf-color';

export type ShelfAlbum = {
  key: string;
  title: string;
  group: string;
  cover: string;
  count: number;
};

const FOV = 39;
const TRACKING = 0.18;
const ARCHIVE_COVER_SIDE = 2.65;
const MAX_TURN = THREE.MathUtils.degToRad(76);
const ARCHIVE_SHELF_SURFACES = new Set([
  'Frosted_Polymer',
  'Ivory_Edges',
  'Optical_Diffuser',
  'Index_Inlay',
  'Titanium_Fasteners',
]);

export function fitShelfProjection(
  y: number,
  z: number,
  turn: number,
  scale: number,
  cameraDistance: number,
  viewportHeight: number,
  size: { x: number; y: number; z: number },
  labelLimit = viewportHeight / 2,
) {
  const halfSide = (size.y * scale) / 2;
  const edgeDepth =
    (scale / 2) * (size.x * Math.abs(Math.sin(turn)) + size.z * Math.abs(Math.cos(turn)));
  const halfHeight = viewportHeight / 2 - Math.min(20, viewportHeight * 0.04);
  // 以最靠近相机的盒角计算可用高度，下方还要给接触影和标题留白。
  const bottom = THREE.MathUtils.clamp(labelLimit, 0, halfHeight);
  const minRatio = (2 * halfSide) / (halfHeight + bottom);
  const safeZ = Math.min(z, cameraDistance * (1 - minRatio) - edgeDepth);
  const ratio = 1 - (safeZ + edgeDepth) / cameraDistance;
  const minY = halfSide - bottom * ratio;
  const maxY = halfHeight * ratio - halfSide;
  return { y: THREE.MathUtils.clamp(y, minY, maxY), z: safeZ };
}

function labelTexture(title: string, color: string, anisotropy: number) {
  const canvas = document.createElement('canvas');
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(72 * ratio);
  canvas.height = Math.round(640 * ratio);
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const rgb = new THREE.Color(color);
    const brightness = 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
    ctx.scale(ratio, ratio);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 72, 640);
    ctx.translate(72, 0);
    ctx.rotate(Math.PI / 2);
    ctx.fillStyle = brightness > 0.37 ? '#211c18' : '#fff8ed';
    ctx.font = '600 43px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, 320, 36, 610);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

function fallbackArtwork(title: string, color: string) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const background = ctx.createLinearGradient(0, 0, 512, 512);
    background.addColorStop(0, color);
    background.addColorStop(1, '#282521');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = 'rgba(255, 248, 229, 0.33)';
    for (let radius = 54; radius < 194; radius += 9) {
      ctx.beginPath();
      ctx.arc(306, 217, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#f9efe0';
    ctx.font = '600 42px system-ui, sans-serif';
    ctx.fillText(title, 38, 454, 440);
  }
  return new THREE.CanvasTexture(canvas);
}

function imageColor(image: CanvasImageSource, key: string) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 24;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return shelfColor(key);
  try {
    ctx.drawImage(image, 0, 0, 24, 24);
    const pixels = ctx.getImageData(0, 0, 24, 24).data;
    const channels = [0, 0, 0];
    let total = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      const values = [pixels[index], pixels[index + 1], pixels[index + 2]];
      const saturation = Math.max(...values) - Math.min(...values);
      const lightness = (Math.max(...values) + Math.min(...values)) / 2;
      const weight = pixels[index + 3] * (0.1 + saturation / 240);
      if (lightness < 22 || lightness > 240) continue;
      values.forEach((value, channel) => (channels[channel] += value * weight));
      total += weight;
    }
    if (!total) return shelfColor(key);
    return (
      '#' +
      channels
        .map((value) =>
          Math.round(value / total)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
    );
  } catch {
    return shelfColor(key);
  }
}

export async function createShelfScene(canvas: HTMLCanvasElement, signal: AbortSignal) {
  const { scene: model } = await new GLTFLoader().loadAsync(
    assetUrl('assets/archive-cassette.glb'),
  );
  const scene = new THREE.Scene();
  const bounds = new THREE.Box3().setFromObject(model);
  const center = bounds.getCenter(new THREE.Vector3());
  const modelSize = bounds.getSize(new THREE.Vector3());
  const coverDepth = 0.34 - center.z;
  const size = { x: modelSize.x, y: modelSize.y, z: Math.max(modelSize.z, coverDepth * 2) };
  const renderer = (() => {
    try {
      signal.throwIfAborted();
      if (bounds.isEmpty()) throw new Error('音乐库专辑模型为空');
      return new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    } catch (error) {
      disposeThreeTree(model);
      throw error;
    }
  })();
  let studio: ReturnType<typeof createShelfStudio>;
  try {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.transmissionResolutionScale = 0.5;
    prepareShelfModel(model);
    studio = createShelfStudio(renderer, scene);
  } catch (error) {
    disposeThreeTree(model);
    disposeThreeTree(scene);
    renderer.dispose();
    throw error;
  }
  model.position.sub(center);
  const coverGeometry = new THREE.PlaneGeometry(ARCHIVE_COVER_SIDE, ARCHIVE_COVER_SIDE);
  const spineGeometry = new THREE.PlaneGeometry(modelSize.z * 0.38, modelSize.y * 0.76);
  const shadowGeometry = new THREE.PlaneGeometry();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 4000);
  const loader = new THREE.TextureLoader();
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const slots = new Map<string, ReturnType<typeof addSlot>>();
  let disposed = false;

  function addSlot(album: ShelfAlbum) {
    const color = shelfColor(album.key);
    const mesh = new THREE.Group();
    const body = model.clone(true);
    const details: THREE.Mesh[] = [];
    body.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || Array.isArray(node.material)) return;
      if (!ARCHIVE_SHELF_SURFACES.has(node.material.name.replace(/\.\d+$/, ''))) {
        node.visible = false;
        details.push(node);
      }
    });
    const shadow = shelfFootprint(shadowGeometry, modelSize);
    mesh.add(body, shadow);
    const face = new THREE.MeshLambertMaterial({ color, toneMapped: false });
    const cover = new THREE.Mesh(coverGeometry, face);
    // 单面印刷层从正面投影到磨砂盒体，避免同一张薄片自遮挡。
    face.shadowSide = THREE.FrontSide;
    cover.castShadow = true;
    // 和音乐库一致，封面独立贴在外壳正面。
    cover.position.set(-center.x, 1.85 - center.y, coverDepth);
    mesh.add(cover);

    const spine = [-1, 1].map((side) => {
      const material = new THREE.MeshLambertMaterial({ toneMapped: false });
      setPrintMap(material, labelTexture(album.title + ' · ' + album.group, color, anisotropy));
      const plate = new THREE.Mesh(spineGeometry, material);
      plate.receiveShadow = true;
      plate.position.x = side * (modelSize.x / 2 + 0.002);
      plate.rotation.y = (side * Math.PI) / 2;
      mesh.add(plate);
      return material;
    });
    mesh.userData.album = album.key;
    scene.add(mesh);
    return { mesh, spine, face, shadow, details, source: '', ready: false, opened: false };
  }

  function setAlbums(albums: readonly ShelfAlbum[], redraw: () => void) {
    const visible = new Set(albums.map(({ key }) => key));
    for (const [key, slot] of slots) slot.mesh.visible = visible.has(key);
    for (const album of albums) {
      const { key, cover, title } = album;
      const slot = slots.get(key) ?? addSlot(album);
      slots.set(key, slot);
      if (slot.source === cover) continue;
      slot.source = cover;
      const apply = (map: THREE.Texture, useImageColor: boolean) => {
        if (disposed || slot.source !== cover) {
          map.dispose();
          return;
        }
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = anisotropy;
        setPrintMap(slot.face, map);
        const color = useImageColor
          ? imageColor(map.image as CanvasImageSource, key)
          : shelfColor(key);
        slot.spine.forEach((material) => {
          setPrintMap(material, labelTexture(album.title + ' · ' + album.group, color, anisotropy));
        });
        redraw();
      };
      const useFallback = () => {
        if (!disposed && slot.source === cover)
          apply(fallbackArtwork(title, shelfColor(key)), false);
      };
      if (cover === FALLBACK_COVER) useFallback();
      else loader.load(cover, (texture) => apply(texture, true), undefined, useFallback);
    }
  }

  function resize(width: number, height: number) {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(width, height, false);
    studio.resize(width, height);
    camera.aspect = width / height;
    camera.position.z = height / 2 / Math.tan(THREE.MathUtils.degToRad(FOV * 0.5));
    camera.updateProjectionMatrix();
  }

  function draw(
    covers: readonly HTMLElement[],
    bounds: DOMRect,
    open: string | null,
    reduced: boolean,
  ) {
    if (!bounds.width || !bounds.height) return false;
    let moving = false;
    for (const element of covers) {
      const key = element.dataset.shelfCover;
      const slot = key && slots.get(key);
      if (!slot) continue;
      const rect = element.getBoundingClientRect();
      const offsetX = rect.left - bounds.left + rect.width / 2 - bounds.width / 2;
      const y = bounds.top + bounds.height / 2 - rect.top - rect.height / 2;
      // 原档案外壳比方形唱片宽，窄视口要同时容纳左右边缘。
      const height = Math.min(rect.height * 0.96, (bounds.width * 0.88 * size.y) / size.x);
      const opened = key === open;
      if (slot.opened !== opened) {
        slot.opened = opened;
        // 和音乐库档案墙一样，仅在抽出时绘制内部光学和细小文字。
        for (const detail of slot.details) detail.visible = opened;
      }
      const turn = opened ? 0 : -Math.tanh((offsetX / Math.max(rect.width, 1)) * 1.3) * MAX_TURN;
      // 限制转面和抽出后的透视放大，给大封套的上下边缘留出空间。
      const lift = THREE.MathUtils.clamp(
        1 - (Math.abs(y) + height / 2 + 8) / (bounds.height / 2),
        0,
        0.1,
      );
      const scale = height / size.y;
      const z =
        opened && !reduced
          ? camera.position.z * lift
          : -(size.x * scale * Math.abs(Math.sin(turn))) / 2 -
            Math.min(60, Math.abs(offsetX) * 0.07);
      const x = opened ? 0 : offsetX;
      const labelLimit = rect.bottom - bounds.top - bounds.height / 2 + 9;
      const target = fitShelfProjection(
        y,
        z,
        turn,
        scale,
        camera.position.z,
        bounds.height,
        size,
        labelLimit,
      );
      const mesh = slot.mesh;
      const distance = Math.max(
        Math.abs(mesh.position.x - x),
        Math.abs(mesh.position.z - target.z),
        Math.abs(mesh.scale.x - scale),
        Math.abs(mesh.rotation.y - turn) * 50,
      );
      const blend = reduced || !slot.ready || distance < 0.25 ? 1 : TRACKING;
      const nextScale = THREE.MathUtils.lerp(mesh.scale.x, scale, blend);
      const nextTurn = THREE.MathUtils.lerp(mesh.rotation.y, turn, blend);
      const next = fitShelfProjection(
        y,
        THREE.MathUtils.lerp(mesh.position.z, target.z, blend),
        nextTurn,
        nextScale,
        camera.position.z,
        bounds.height,
        size,
        labelLimit,
      );
      mesh.position.set(THREE.MathUtils.lerp(mesh.position.x, x, blend), next.y, next.z);
      mesh.scale.setScalar(nextScale);
      mesh.rotation.y = nextTurn;
      const shadow = slot.shadow.material.uniforms.lift;
      shadow.value = THREE.MathUtils.lerp(shadow.value, opened ? 1 : 0, blend);
      slot.ready = true;
      moving ||= blend !== 1;
    }
    renderer.render(scene, camera);
    return moving;
  }

  function pick(clientX: number, clientY: number) {
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return undefined;
    pointer.set(
      ((clientX - bounds.left) / bounds.width) * 2 - 1,
      1 - ((clientY - bounds.top) / bounds.height) * 2,
    );
    ray.setFromCamera(pointer, camera);
    const hits = ray.intersectObjects(
      [...slots.values()].filter(({ mesh }) => mesh.visible).map(({ mesh }) => mesh),
      true,
    );
    let object: THREE.Object3D | null | undefined = hits.find(
      ({ object }) => object.visible,
    )?.object;
    while (object && typeof object.userData.album !== 'string') object = object.parent;
    return object?.userData.album as string | undefined;
  }

  function dispose() {
    disposed = true;
    if (slots.size) model.clear();
    else {
      disposeThreeTree(model);
      coverGeometry.dispose();
      spineGeometry.dispose();
      shadowGeometry.dispose();
    }
    studio.dispose();
    disposeThreeTree(scene);
    renderer.dispose();
  }

  return { setAlbums, resize, draw, pick, dispose };
}

export type ShelfScene = Awaited<ReturnType<typeof createShelfScene>>;
