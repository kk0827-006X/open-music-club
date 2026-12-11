import * as THREE from 'three';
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
const COVER_SIDE = 2.2;
const COVER_THICKNESS = 0.15;
const MAX_TURN = THREE.MathUtils.degToRad(76);

export function fitShelfProjection(
  y: number,
  z: number,
  turn: number,
  scale: number,
  cameraDistance: number,
  viewportHeight: number,
) {
  const halfSide = (COVER_SIDE * scale) / 2;
  const edgeDepth =
    halfSide * Math.abs(Math.sin(turn)) + (COVER_THICKNESS * scale * Math.abs(Math.cos(turn))) / 2;
  const halfHeight = viewportHeight / 2 - Math.min(20, viewportHeight * 0.04);
  // 以最靠近相机的盒角计算上下留白，包括转面中的中间帧。
  const safeZ = Math.min(z, cameraDistance * (1 - halfSide / halfHeight) - edgeDepth);
  const yLimit = Math.max(0, halfHeight * (1 - (safeZ + edgeDepth) / cameraDistance) - halfSide);
  return { y: THREE.MathUtils.clamp(y, -yLimit, yLimit), z: safeZ };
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

export function createShelfScene(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 4000);
  const loader = new THREE.TextureLoader();
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const slots = new Map<string, ReturnType<typeof addSlot>>();
  let disposed = false;

  function addSlot(album: ShelfAlbum) {
    const color = shelfColor(album.key);
    const spine = [0, 1].map(
      () =>
        new THREE.MeshBasicMaterial({
          map: labelTexture(album.title + ' · ' + album.group, color, anisotropy),
        }),
    );
    const cap = [0, 1].map(() => new THREE.MeshBasicMaterial({ color }));
    const face = new THREE.MeshBasicMaterial({ color });
    const back = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(0.78),
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(COVER_SIDE, COVER_SIDE, COVER_THICKNESS), [
      ...spine,
      ...cap,
      face,
      back,
    ]);
    mesh.userData.album = album.key;
    scene.add(mesh);
    return { mesh, spine, cap, face, back, source: '', ready: false };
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
        slot.face.map?.dispose();
        slot.face.map = map;
        slot.face.color.set('#ffffff');
        slot.face.needsUpdate = true;
        const color = useImageColor
          ? imageColor(map.image as CanvasImageSource, key)
          : shelfColor(key);
        slot.spine.forEach((material) => {
          material.map?.dispose();
          material.map = labelTexture(album.title + ' · ' + album.group, color, anisotropy);
          material.needsUpdate = true;
        });
        slot.cap.forEach((material) => material.color.set(color));
        slot.back.color.set(color).multiplyScalar(0.78);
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
      const size = rect.height * 0.96;
      const opened = key === open;
      const turn = opened ? 0 : -Math.tanh((offsetX / Math.max(rect.width, 1)) * 1.3) * MAX_TURN;
      // 限制转面和抽出后的透视放大，给大封套的上下边缘留出空间。
      const lift = THREE.MathUtils.clamp(
        1 - (Math.abs(y) + size / 2 + 8) / (bounds.height / 2),
        0,
        0.1,
      );
      const z =
        opened && !reduced
          ? camera.position.z * lift
          : -(size / 2) * Math.abs(Math.sin(turn)) - Math.min(60, Math.abs(offsetX) * 0.07);
      const x = opened ? 0 : offsetX;
      const scale = size / COVER_SIDE;
      const target = fitShelfProjection(y, z, turn, scale, camera.position.z, bounds.height);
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
      );
      mesh.position.set(THREE.MathUtils.lerp(mesh.position.x, x, blend), next.y, next.z);
      mesh.scale.setScalar(nextScale);
      mesh.rotation.y = nextTurn;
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
    return ray
      .intersectObjects(
        [...slots.values()].filter(({ mesh }) => mesh.visible).map(({ mesh }) => mesh),
      )
      .at(0)?.object.userData.album as string | undefined;
  }

  function dispose() {
    disposed = true;
    disposeThreeTree(scene);
    renderer.dispose();
  }

  return { setAlbums, resize, draw, pick, dispose };
}

export type ShelfScene = ReturnType<typeof createShelfScene>;
