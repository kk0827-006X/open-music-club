// 取自 React Bits Reflective Card 的柔光与高光计算，许可证见同目录 LICENSE.md。
const vertex = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

const fragment = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform vec2 uSize;
uniform vec2 uPointer;

float erf(float x) {
  float x2 = x * x;
  return sign(x) * sqrt(1.0 - exp(-x2 * (1.2732395 + 0.147 * x2) / (1.0 + 0.147 * x2)));
}

float band(float x, float halfWidth, float sigma) {
  float s = 1.4142136 * max(sigma, 0.0001);
  return 0.5 * (erf((x + halfWidth) / s) - erf((x - halfWidth) / s));
}

float strip(vec2 q, vec2 center, vec2 dir, float halfWidth, vec2 sigma) {
  vec2 normal = vec2(-dir.y, dir.x);
  return band(dot(q - center, normal), halfWidth, length(sigma * normal));
}

const vec2 SWEEP = vec2(0.5, 0.86);

float softbox(vec2 q, vec2 sigma) {
  float key = strip(q, vec2(-0.1, -0.16), normalize(SWEEP), 0.022, sigma + 0.018);
  float top = band(q.y + 0.6, 0.12, sigma.y + 0.05);
  float side = band(q.x - 0.46, 0.05, sigma.x + 0.05);
  return key + top * 0.8 + side * 0.35;
}

void main() {
  vec2 p = vec2(vUv.x - 0.5, 0.5 - vUv.y) * uSize;
  vec2 q = p / 900.0 + uPointer * 0.19;
  vec2 sigma = vec2(0.025, 0.045);
  vec2 toPointer = (uPointer * uSize * 0.5 - p) / 144.0;
  vec2 spread = toPointer * vec2(1.0, 1.0 / 1.75);
  float reach = dot(spread, spread);
  float glare = exp(-reach * 1.6) + exp(-reach * 0.35) * 0.15;
  float highlight = softbox(q, sigma) * 0.19 + glare * 0.14;
  fragColor = vec4(1.0, 1.0, 1.0, clamp(highlight, 0.0, 0.33));
}
`;

function compile(gl: WebGL2RenderingContext, kind: number, source: string) {
  const shader = gl.createShader(kind);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
}

function createReflection() {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    depth: false,
    premultipliedAlpha: false,
  });
  if (!gl) return null;
  const vert = compile(gl, gl.VERTEX_SHADER, vertex);
  const frag = compile(gl, gl.FRAGMENT_SHADER, fragment);
  const program = gl.createProgram();
  if (program && vert && frag) {
    gl.attachShader(program, vert);
    gl.attachShader(program, frag);
    gl.linkProgram(program);
  }
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!program || !gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  const size = gl.getUniformLocation(program, 'uSize');
  const pointer = gl.getUniformLocation(program, 'uPointer');
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    canvas.remove();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    reflection = undefined;
  });
  return { canvas, gl, program, size, pointer };
}

// 全部卡片共用一个画布；仅在指针移动时将它挂到当前卡面并重绘。
let reflection: ReturnType<typeof createReflection> | undefined;

export function drawReflection(
  host: HTMLElement,
  width: number,
  height: number,
  x: number,
  y: number,
) {
  if (reflection === undefined) reflection = createReflection();
  if (!reflection || reflection.gl.isContextLost()) return;
  const { canvas, gl, program, size, pointer } = reflection;
  const scale = Math.min(1, 400 / Math.max(width, height));
  const pixelsWide = Math.max(1, Math.round(width * scale));
  const pixelsHigh = Math.max(1, Math.round(height * scale));
  if (canvas.width !== pixelsWide) canvas.width = pixelsWide;
  if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
  if (canvas.parentElement !== host) host.append(canvas);
  gl.viewport(0, 0, pixelsWide, pixelsHigh);
  gl.useProgram(program);
  gl.uniform2f(size, width, height);
  gl.uniform2f(pointer, x, y);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
