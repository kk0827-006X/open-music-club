import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { PostCity } from '../../services/post-office.ts';
import { getThemeState, subscribeTheme, themeColor } from '../../shared/theme.ts';
import { WORLD_LAND_PATHS, WORLD_MAP_SIZE } from './world-path-data.ts';

function unitVector(lat: number, lon: number) {
  const latitude = THREE.MathUtils.degToRad(lat);
  const longitude = THREE.MathUtils.degToRad(lon);
  return new THREE.Vector3(
    Math.cos(latitude) * Math.cos(longitude),
    Math.sin(latitude),
    -Math.cos(latitude) * Math.sin(longitude),
  );
}

function landDots() {
  const { width, height, latTop, latBottom } = WORLD_MAP_SIZE;
  const mask = document.createElement('canvas');
  mask.width = width;
  mask.height = height;
  const context = mask.getContext('2d');
  if (!context) return [];
  for (const path of WORLD_LAND_PATHS) context.fill(new Path2D(path), 'evenodd');
  const { data } = context.getImageData(0, 0, width, height);

  // 在球面均匀地取样，使用站内轮廓数据判断点是否位于陆地。
  const dots = [];
  const samples = 18000;
  const goldenAngle = 180 * (3 - Math.sqrt(5));
  for (let index = 0; index < samples; index += 1) {
    const lat = THREE.MathUtils.radToDeg(Math.asin(1 - (2 * (index + 0.5)) / samples));
    if (lat > latTop || lat < latBottom) continue;
    const lon = ((index * goldenAngle) % 360) - 180;
    const x = Math.floor(((lon + 180) / 360) * width);
    const y = Math.min(height - 1, Math.floor(((latTop - lat) / (latTop - latBottom)) * height));
    if (data[(y * width + x) * 4 + 3] > 127) dots.push(unitVector(lat, lon).multiplyScalar(1.004));
  }
  return dots;
}

function routePoints(from: PostCity, to: PostCity) {
  const start = unitVector(from.lat, from.lon);
  const end = unitVector(to.lat, to.lon);
  const angle = start.angleTo(end);
  const axis = new THREE.Vector3().crossVectors(start, end);
  if (axis.lengthSq() < 1e-12) {
    // 同城和对跖点都没有唯一的大圆方向，选择一条与起点垂直的轴。
    const reference =
      Math.abs(start.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    axis.crossVectors(start, reference);
  }
  axis.normalize();
  const local = angle < 1e-5;
  const tangent = new THREE.Vector3().crossVectors(axis, start);
  const altitude = THREE.MathUtils.clamp(angle * 0.23, 0.055, 0.43);

  return Array.from({ length: 65 }, (_, index) => {
    const position = index / 64;
    const lift = Math.sin(Math.PI * position);
    const point = start.clone();
    if (local) {
      point.addScaledVector(tangent, Math.sin(Math.PI * 2 * position) * 0.03);
      point.addScaledVector(axis, lift * lift * 0.035).normalize();
    } else {
      point.applyAxisAngle(axis, angle * position);
    }
    return point.multiplyScalar(1.02 + lift * altitude);
  });
}

const cycleDuration = 2700;
const flightDuration = 1550;
const rippleDuration = 920;

function readGlobeColors() {
  const colors = {
    ocean: new THREE.Color(themeColor('--post-globe-ocean')),
    land: new THREE.Color(themeColor('--post-globe-land')),
    accent: new THREE.Color(themeColor('--post-globe-accent')),
    highlight: new THREE.Color(themeColor('--post-globe-highlight')),
  };
  if (getThemeState().resolved === 'dark') {
    colors.ocean.lerp(colors.highlight, 0.025);
    colors.highlight.lerp(colors.accent, 0.76);
  }
  return colors;
}

function makeRouteEffects(scene: THREE.Scene, origin: PostCity, destinations: PostCity[]) {
  const guide = new THREE.LineBasicMaterial({
    transparent: true,
    opacity: 0.62,
  });
  const trailMaterial = new THREE.LineBasicMaterial();
  const signalGeometry = new THREE.SphereGeometry(0.012, 12, 8);
  const signalMaterial = new THREE.MeshBasicMaterial();
  const trails = destinations.map((city, index) => {
    const points = routePoints(origin, city);
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), guide));
    const trail = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), trailMaterial);
    const signal = new THREE.Mesh(signalGeometry, signalMaterial);
    trail.visible = signal.visible = false;
    scene.add(trail, signal);
    return { points, trail, signal, offset: (cycleDuration * index) / destinations.length };
  });

  const marker = new THREE.SphereGeometry(0.021, 12, 8);
  const markerMaterial = new THREE.MeshBasicMaterial();
  const ring = new THREE.RingGeometry(0.86, 1, 40);
  const front = new THREE.Vector3(0, 0, 1);
  const ripples = [origin, ...destinations.filter((city) => city.id !== origin.id)].flatMap(
    (city) => {
      const isOrigin = city.id === origin.id;
      const direction = unitVector(city.lat, city.lon);
      const node = new THREE.Mesh(marker, markerMaterial);
      node.position.copy(direction).multiplyScalar(1.013);
      if (isOrigin) node.scale.setScalar(1.55);
      scene.add(node);
      const routeIndex = destinations.findIndex((destination) => destination.id === city.id);
      const arrival = isOrigin ? 0 : trails[routeIndex].offset + flightDuration;
      return [0, 230].map((delay) => {
        const wave = new THREE.Mesh(
          ring,
          new THREE.MeshBasicMaterial({
            transparent: true,
            depthWrite: false,
          }),
        );
        wave.position.copy(direction).multiplyScalar(1.02);
        wave.quaternion.setFromUnitVectors(front, direction);
        wave.visible = false;
        scene.add(wave);
        return { wave, offset: arrival + delay };
      });
    },
  );

  const update = (time: number, enabled: boolean) => {
    for (const { points, trail, signal, offset } of trails) {
      const progress =
        THREE.MathUtils.euclideanModulo(time - offset, cycleDuration) / flightDuration;
      trail.visible = signal.visible = enabled && progress < 1;
      if (!trail.visible) continue;
      const end = progress * (points.length - 1);
      const head = Math.min(points.length - 2, Math.floor(end));
      const tail = Math.max(0, head - 9);
      trail.geometry.setDrawRange(tail, head - tail + 1);
      signal.position.copy(points[head]).lerp(points[head + 1], end - head);
    }
    for (const { wave, offset } of ripples) {
      const progress =
        THREE.MathUtils.euclideanModulo(time - offset, cycleDuration) / rippleDuration;
      wave.visible = enabled && progress < 1;
      if (!wave.visible) continue;
      wave.scale.setScalar(THREE.MathUtils.lerp(0.027, 0.16, progress));
      wave.material.opacity = 0.86 * (1 - progress) ** 1.5;
    }
  };

  return {
    update,
    setColors({ accent, highlight }: ReturnType<typeof readGlobeColors>) {
      guide.color.copy(accent);
      markerMaterial.color.copy(accent);
      trailMaterial.color.copy(highlight);
      signalMaterial.color.copy(highlight);
      for (const { wave } of ripples) wave.material.color.copy(accent);
    },
  };
}

export function mountRouteGlobe(
  host: HTMLDivElement,
  origin: PostCity,
  destinations: PostCity[],
  onContextLost: () => void,
) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 15);
  camera.position.copy(unitVector(origin.lat * 0.8, origin.lon + 18)).multiplyScalar(3.75);
  const surface = new THREE.SphereGeometry(1, 64, 48);
  const ocean = new THREE.Mesh(surface, new THREE.MeshPhongMaterial({ shininess: 12 }));
  scene.add(ocean, new THREE.HemisphereLight(0xffffff, 0x999999, 1.7));
  const light = new THREE.DirectionalLight(0xffffff, 1.25);
  light.position.set(2, 4, 3);
  scene.add(light);

  const dots = new THREE.Points(
    new THREE.BufferGeometry().setFromPoints(landDots()),
    new THREE.PointsMaterial({ size: 0.015, opacity: 0.88, transparent: true }),
  );
  scene.add(dots);

  const effects = makeRouteEffects(scene, origin, destinations);

  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  host.append(canvas);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = 2.8;
  controls.maxDistance = 6;
  controls.enableDamping = false;
  controls.update();

  const wheelRay = new THREE.Raycaster();
  const wheelPointer = new THREE.Vector2();
  const globeSurface = new THREE.Sphere(new THREE.Vector3(), 1);
  const limitWheelZoom = (event: WheelEvent) => {
    const { left, top, width, height } = canvas.getBoundingClientRect();
    const distance = controls.getDistance();
    const atLimit =
      event.deltaY < 0
        ? distance <= controls.minDistance + 0.001
        : distance >= controls.maxDistance - 0.001;
    wheelPointer.set(
      ((event.clientX - left) * 2) / width - 1,
      1 - ((event.clientY - top) * 2) / height,
    );
    wheelRay.setFromCamera(wheelPointer, camera);
    // 画布留白和缩放端点交还给页面滚动。
    if (!event.deltaY || atLimit || !wheelRay.ray.intersectsSphere(globeSurface)) {
      event.stopImmediatePropagation();
    }
  };
  canvas.addEventListener('wheel', limitWheelZoom, true);

  const draw = () => renderer.render(scene, camera);
  const applyTheme = () => {
    const colors = readGlobeColors();
    ocean.material.color.copy(colors.ocean);
    dots.material.color.copy(colors.land);
    effects.setColors(colors);
  };
  applyTheme();
  const unsubscribeTheme = subscribeTheme(() => {
    applyTheme();
    draw();
  });
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let onScreen = typeof IntersectionObserver !== 'function';
  let frame = 0;
  const animate = (time: number) => {
    effects.update(time, true);
    draw();
    frame = requestAnimationFrame(animate);
  };
  const syncMotion = () => {
    if (onScreen && !document.hidden && !reducedMotion.matches) {
      if (!frame) frame = requestAnimationFrame(animate);
    } else {
      cancelAnimationFrame(frame);
      frame = 0;
      effects.update(0, false);
      if (onScreen && !document.hidden) draw();
    }
  };
  const visibilityObserver = onScreen
    ? null
    : new IntersectionObserver(([entry]) => {
        onScreen = entry.isIntersecting;
        syncMotion();
      });
  const resize = () => {
    const { clientWidth: width, clientHeight: height } = host;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height, false);
    draw();
  };
  const turnWithKeyboard = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const step = Math.PI / 18;
    switch (event.key) {
      case 'ArrowLeft':
        controls.rotateLeft(step);
        break;
      case 'ArrowRight':
        controls.rotateLeft(-step);
        break;
      case 'ArrowUp':
        controls.rotateUp(step);
        break;
      case 'ArrowDown':
        controls.rotateUp(-step);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  const loseContext = () => {
    controls.enabled = false;
    onContextLost();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  visibilityObserver?.observe(host);
  document.addEventListener('visibilitychange', syncMotion);
  reducedMotion.addEventListener('change', syncMotion);
  syncMotion();
  controls.addEventListener('change', draw);
  host.addEventListener('keydown', turnWithKeyboard);
  canvas.addEventListener('webglcontextlost', loseContext);
  resize();

  return () => {
    unsubscribeTheme();
    observer.disconnect();
    visibilityObserver?.disconnect();
    document.removeEventListener('visibilitychange', syncMotion);
    reducedMotion.removeEventListener('change', syncMotion);
    cancelAnimationFrame(frame);
    controls.dispose();
    canvas.removeEventListener('wheel', limitWheelZoom, true);
    host.removeEventListener('keydown', turnWithKeyboard);
    canvas.removeEventListener('webglcontextlost', loseContext);
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    scene.traverse((object) => {
      if (
        object instanceof THREE.Mesh ||
        object instanceof THREE.Line ||
        object instanceof THREE.Points
      ) {
        geometries.add(object.geometry);
        for (const material of [object.material].flat()) materials.add(material);
      }
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  };
}
