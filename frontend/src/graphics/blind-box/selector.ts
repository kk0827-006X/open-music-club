import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { cabinet, jacket, platter, shadow, vinyl } from './artwork.ts';

const slots = 12;
const tau = 2 * Math.PI;
const pitch = 0.2;
const clamp = (v: number) => Math.min(1, Math.max(0, v));

// 以槽位为单位计算沿弧形导轨的位姿。背面的封套沉入机身，正面的抬升。
export function sleevePose(index: number, position: number, time: number, turning: number) {
  const offset = ((((index - position) % slots) + slots * 1.5) % slots) - slots / 2;
  const d = Math.abs(offset);
  const front = Math.exp(-d * d * 3.8);
  const size = clamp((5 - d) * 1.5) * (0.78 + 0.22 * front);
  const lift = front * (1 - turning);
  return {
    size,
    x: Math.sign(offset) * (134 * Math.tanh(d * 2.3) + d * 39),
    y: -106 + size * 120 + lift * 16,
    z: 226 - 96 * d,
    yaw: Math.tanh(offset) * 0.9,
    roll: -offset * 0.036,
    disc: 16 + lift * (102 + 5 * Math.sin(time * 1.55)),
  };
}
type Pose = ReturnType<typeof sleevePose>;
interface Frame {
  poses: Pose[];
  phase: number;
  pointer: number;
  angle: number;
  width: number;
  height: number;
}
function graphics() {
  return {
    jackets: Array.from({ length: slots }, (_, i) => jacket(i)),
    disc: vinyl(),
    base: platter(),
    edge: cabinet(),
    blur: shadow(),
  };
}
type Art = ReturnType<typeof graphics>;

function webgl(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, art: Art) {
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-480, 480, 250, -250, 1, 3000);
  camera.position.set(0, 1400 * Math.sin(pitch), 1400 * Math.cos(pitch));
  camera.lookAt(0, 0, 0);
  const group = new THREE.Group();
  scene.add(group, new THREE.AmbientLight(0xfffcf4, 1.72));
  const light = new THREE.DirectionalLight(0xfff9ea, 2.15);
  light.position.set(-4, 7, 5);
  scene.add(light);
  const maps = new Map<HTMLCanvasElement, THREE.CanvasTexture>();
  function print(c: HTMLCanvasElement) {
    let map = maps.get(c);
    if (!map) {
      map = new THREE.CanvasTexture(c);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
      maps.set(c, map);
    }
    return new THREE.MeshBasicMaterial({ map });
  }
  const metal = new THREE.MeshPhongMaterial({ color: 0xcac8bf, shininess: 45 });
  const dark = new THREE.MeshPhongMaterial({ color: 0x252422 });
  const shelf = new THREE.Mesh(new THREE.CylinderGeometry(405, 405, 44, 128), [
    print(art.edge),
    metal,
    dark,
  ]);
  shelf.position.y = -138;
  shelf.rotation.y = Math.PI;
  group.add(shelf);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(392, 392, 13, 128), dark);
  rim.position.y = -110;
  group.add(rim);
  const deck = new THREE.Mesh(new THREE.CircleGeometry(390, 128), print(art.base));
  deck.rotation.x = -Math.PI / 2;
  deck.position.y = -103;
  group.add(deck);
  const shade = print(art.blur);
  shade.transparent = true;
  shade.depthWrite = false;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(940, 920), shade);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(6, -166, 6);
  group.add(floor);
  const edges = new RoundedBoxGeometry(242, 242, 9, 2, 3);
  const paper = new THREE.PlaneGeometry(240, 240);
  const groove = new THREE.CircleGeometry(116, 96);
  const vinylPrint = print(art.disc);
  const contact = new THREE.PlaneGeometry(300, 145);
  const records = art.jackets.map((c) => {
    const frame = new THREE.Group();
    const sleeve = new THREE.Mesh(edges, metal);
    const front = new THREE.Mesh(paper, print(c));
    front.position.z = 4.6;
    const lp = new THREE.Mesh(groove, vinylPrint);
    lp.position.z = -6;
    const ao = new THREE.Mesh(contact, shade);
    ao.rotation.x = -Math.PI / 2;
    frame.add(sleeve, front, lp);
    group.add(frame, ao);
    return { frame, lp, ao };
  });
  let w = 0,
    h = 0;
  return {
    paint({ poses, phase, pointer, angle, width, height }: Frame) {
      if (w !== width || h !== height) {
        w = width;
        h = height;
        const scale = Math.max(916 / w, 530 / h);
        camera.left = (-w * scale) / 2;
        camera.right = -camera.left;
        camera.top = (h * scale) / 2;
        camera.bottom = -camera.top;
        camera.updateProjectionMatrix();
        renderer.setPixelRatio(Math.min(2, window.devicePixelRatio, 1750 / w));
        renderer.setSize(w, h, false);
      }
      group.rotation.y = pointer * 0.092;
      deck.rotation.z = phase;
      records.forEach(({ frame, lp, ao }, i) => {
        const p = poses[i];
        frame.visible = ao.visible = p.size > 0.01;
        frame.position.set(p.x, p.y, p.z);
        frame.rotation.set(-0.045, p.yaw, p.roll, 'YXZ');
        frame.scale.setScalar(p.size);
        ao.position.set(p.x, -102, p.z);
        ao.rotation.z = p.yaw;
        ao.scale.setScalar(p.size);
        lp.position.y = p.disc;
        lp.rotation.z = angle;
      });
      renderer.render(scene, camera);
    },
    dispose() {
      const materials = new Set<THREE.Material>(),
        geometries = new Set<THREE.BufferGeometry>();
      scene.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        geometries.add(node.geometry);
        for (const m of [node.material].flat()) materials.add(m);
      });
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      maps.forEach((map) => map.dispose());
      renderer.dispose();
    },
  };
}

// 无 WebGL 时仍使用同一套印刷图案与轨迹。
function projection(canvas: HTMLCanvasElement, art: Art) {
  const g = canvas.getContext('2d');
  if (!g) return null;
  // 预先投影圆柱侧壁，逐帧只需合成一次。
  const side = document.createElement('canvas');
  side.width = 810;
  side.height = 132;
  const edge = side.getContext('2d');
  if (!edge) return null;
  for (let i = 0; i < 810; i++) {
    const angle = Math.asin((i - 405) / 405);
    const source = art.edge.width * (0.5 + angle / tau);
    edge.drawImage(art.edge, source, 0, 2, 96, i, Math.round(83 * Math.cos(angle)), 1, 47);
  }
  return {
    paint({ poses, angle, phase, width, height }: Frame) {
      const dpr = Math.min(2, window.devicePixelRatio);
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      const unit = Math.min(canvas.width / 916, canvas.height / 530);
      g.resetTransform();
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.setTransform(unit, 0, 0, unit, canvas.width / 2, canvas.height / 2);
      g.drawImage(art.blur, -460, 70, 920, 195);
      g.imageSmoothingQuality = 'high';
      g.drawImage(side, -405, 109);
      g.save();
      g.translate(0, 110);
      g.scale(1, 0.206);
      g.rotate(-phase);
      g.drawImage(art.base, -405, -405, 810, 810);
      g.restore();
      const order = poses.map((p, i) => ({ p, i })).sort((a, b) => a.p.z - b.p.z);
      for (const { p, i } of order) {
        if (p.size < 0.01) continue;
        g.save();
        g.translate(p.x, p.z * 0.2 - p.y);
        g.scale(p.size * Math.cos(p.yaw), p.size);
        g.rotate(-p.roll);
        g.save();
        g.translate(0, -p.disc);
        g.rotate(-angle);
        g.drawImage(art.disc, -116, -116, 232, 232);
        g.restore();
        g.shadowBlur = 12;
        g.shadowColor = '#16130e66';
        g.drawImage(art.jackets[i], -120, -120, 240, 240);
        g.restore();
      }
    },
    dispose() {
      g.resetTransform();
      g.clearRect(0, 0, canvas.width, canvas.height);
    },
  };
}

export function mountSelector(host: HTMLElement, canvas: HTMLCanvasElement, reduced: boolean) {
  if (!window.CanvasRenderingContext2D || !window.ResizeObserver || !window.IntersectionObserver)
    return;
  const art = graphics();
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    powerPreference: 'low-power',
  });
  const surface = gl ? webgl(canvas, gl, art) : projection(canvas, art);
  if (!surface) return;
  canvas.dataset.renderer = gl ? 'webgl' : 'canvas';
  let spinning = false,
    position = 0,
    stop = 0,
    turning = 0,
    time = 0,
    pointer = 0,
    target = 0;
  let disposed = false;
  let frame = 0,
    last = 0,
    width = 0,
    height = 0,
    inView = true;
  function paint(now: number) {
    frame = 0;
    if (disposed || !inView || document.hidden || width < 1 || height < 1) return;
    const dt = last ? Math.min((now - last) / 1000, 0.08) : 0;
    last = now;
    time += dt;
    pointer += (target - pointer) * (1 - Math.exp(-6 * dt));
    turning += ((spinning ? 1 : 0) - turning) * (1 - Math.exp(-10 * dt));
    if (spinning) position += dt * turning * 10;
    else position += (stop - position) * (1 - Math.exp(-13 * dt));
    surface!.paint({
      poses: art.jackets.map((_, i) => sleevePose(i, position, time, turning)),
      angle: -time * 0.48,
      phase: (position * tau) / slots,
      pointer,
      width,
      height,
    });
    if (!reduced) frame = requestAnimationFrame(paint);
  }
  function schedule() {
    if (!disposed && !frame && inView && !document.hidden) frame = requestAnimationFrame(paint);
  }
  function visibility() {
    last = 0;
    if (!inView || document.hidden) {
      cancelAnimationFrame(frame);
      frame = 0;
    } else schedule();
  }
  const resize = new ResizeObserver(([entry]) => {
    width = entry.contentRect.width;
    height = entry.contentRect.height;
    schedule();
  });
  resize.observe(host);
  const observer = new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    visibility();
  });
  observer.observe(host);
  const point = (e: PointerEvent) => {
    if (!reduced && width > 0 && e.pointerType === 'mouse')
      target = ((e.clientX - host.getBoundingClientRect().left) / width) * 2 - 1;
  };
  const center = () => {
    target = 0;
  };
  host.addEventListener('pointermove', point);
  host.addEventListener('pointerleave', center);
  document.addEventListener('visibilitychange', visibility);
  canvas.addEventListener('webglcontextrestored', schedule);
  return {
    spin(value: boolean) {
      if (reduced || value === spinning) return;
      spinning = value;
      if (!value) stop = Math.ceil(position + 0.28);
      schedule();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      observer.disconnect();
      host.removeEventListener('pointermove', point);
      host.removeEventListener('pointerleave', center);
      document.removeEventListener('visibilitychange', visibility);
      canvas.removeEventListener('webglcontextrestored', schedule);
      surface?.dispose();
    },
  };
}
