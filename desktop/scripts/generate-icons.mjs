#!/usr/bin/env node
/**
 * 1:1 高清还原 Open Music Club 黑胶「∞ (+/-)」标志：
 * 采用双连续平滑路径（Branch A 底层路径 + Branch B 顶层路径）与统一连续沟槽坐标系，
 * 彻底消除圆弧与斜带切点接缝，实现连续同心黑胶密纹 + 各向异性唱片反光 + 立体交叉叠压投影。
 *
 * 输出资源（desktop/assets/）：
 * - icon-source.png       1024x1024 满幅暖米白底 1:1 还原图
 * - icon.png              1024x1024 圆角桌面主图标（Windows / Linux / 通用）
 * - icon-mac.png          1024x1024 macOS HIG 圆角卡片 + 柔和阴影
 * - icon.icns             macOS 多分辨率图标集（在 macOS 上经 iconutil 生成）
 * - icon.ico              Windows 多分辨率 ICO（16~256px）
 * - trayTemplate.png      18x18 macOS 菜单栏单色模板图标
 * - trayTemplate@2x.png   36x36 macOS 菜单栏 Retina 单色模板图标
 * - tray.png / tray@2x.png Windows 系统托盘彩色图标（32px / 64px）
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopRoot, '..');
const assetsDir = path.join(desktopRoot, 'assets');
const require = createRequire(path.join(repoRoot, 'package.json'));
const sharp = require('sharp');

fs.mkdirSync(assetsDir, { recursive: true });

// 原图采样色值（frontend/public/images/omc-vinyl.png）
const BG_RGB = [0xec, 0xea, 0xe3]; // #eceae3 暖米白底
const PLUS_RGB = [0xfe, 0x62, 0x15]; // #fe6215 亮橙色 +
const MINUS_RGB = [0x19, 0x1a, 0x17]; // #191a17 深炭黑 -

// 归一化几何参数（1024x1024 基准）
const SIZE = 1024;
const CX = 512;
const CY = 512;
const H = 228; // 左右圆心到整体中心的半距
const C1X = CX - H; // 284
const C2X = CX + H; // 740
const R = H * Math.SQRT1_2; // 161.2203，确保 ±45° 切线与左右圆精确 C1 平滑相切
const HW = 45.5; // 丝带半宽
const SQRT1_2 = Math.SQRT1_2;

// 四个精确切点
const L_TOP = [C1X + R * SQRT1_2, CY - R * SQRT1_2];
const L_BOT = [C1X + R * SQRT1_2, CY + R * SQRT1_2];
const R_TOP = [C2X - R * SQRT1_2, CY - R * SQRT1_2];
const R_BOT = [C2X - R * SQRT1_2, CY + R * SQRT1_2];

// 右上斜切缺口（位于右圆 -118.5° 径向方向，干脆利落切开右圆上臂）
const GAP_ANGLE = (-118.5 * Math.PI) / 180;
const GAP_DIR_X = Math.cos(GAP_ANGLE);
const GAP_DIR_Y = Math.sin(GAP_ANGLE);
const GAP_NORM_X = -GAP_DIR_Y;
const GAP_NORM_Y = GAP_DIR_X;
const GAP_HALF_WIDTH = 10.5;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// 统一查询一段圆弧的最近距离、连续横向坐标 vAcross（沿前进方向左侧为正）与单位切线 (tx, ty)
// dir = +1 表示顺时针（屏幕坐标系 Y 向下，角度递增为顺时针），dir = -1 表示逆时针
// flatEnd: 'start' | 'end' | null，在指定端点使用垂直于弧线的平口裁切（不延伸半圆端帽），用于 9 点/3 点无缝对接
function evalArcSegment(px, py, cx, cy, thetaStart, thetaEnd, dir, flatEnd = null) {
  const dx = px - cx;
  const dy = py - cy;
  const rad = Math.hypot(dx, dy);
  const theta = Math.atan2(dy, dx);

  // 将弧角规范化为沿 dir 方向从 thetaStart 到 thetaEnd 的参数 delta ∈ [0, 2π)
  const span = dir > 0 ? thetaEnd - thetaStart : thetaStart - thetaEnd;
  let delta = dir > 0 ? theta - thetaStart : thetaStart - theta;
  while (delta < 0) delta += Math.PI * 2;
  while (delta >= Math.PI * 2) delta -= Math.PI * 2;

  let clampedTheta;
  let dist;
  if (delta <= span) {
    clampedTheta = theta;
    dist = Math.abs(rad - R);
  } else {
    const pastEnd = delta - span;
    const beforeStart = Math.PI * 2 - delta;
    const closerIsEnd = pastEnd < beforeStart;
    if ((closerIsEnd && flatEnd === 'end') || (!closerIsEnd && flatEnd === 'start')) {
      return { dist: 1e9, across: 0, tx: 1, ty: 0 };
    }
    const closerEnd = closerIsEnd ? thetaEnd : thetaStart;
    clampedTheta = closerEnd;
    const ex = cx + R * Math.cos(closerEnd);
    const ey = cy + R * Math.sin(closerEnd);
    dist = Math.hypot(px - ex, py - ey);
  }

  // 屏幕坐标系 Y 向下：
  // 顺时针(dir=+1)切线 = (-sinθ, cosθ)，左侧法向 = (+cosθ, +sinθ)（指向圆外）
  // 逆时针(dir=-1)切线 = (+sinθ, -cosθ)，左侧法向 = (-cosθ, -sinθ)（指向圆内）
  const tx = dir > 0 ? -Math.sin(clampedTheta) : Math.sin(clampedTheta);
  const ty = dir > 0 ? Math.cos(clampedTheta) : -Math.cos(clampedTheta);
  const lx = dir > 0 ? Math.cos(clampedTheta) : -Math.cos(clampedTheta);
  const ly = dir > 0 ? Math.sin(clampedTheta) : -Math.sin(clampedTheta);

  // 横向带符号偏移（沿左侧法向为正；在圆上正好是 dir * (rad - R)）
  const pxOnArc = cx + R * Math.cos(clampedTheta);
  const pyOnArc = cy + R * Math.sin(clampedTheta);
  const across = (px - pxOnArc) * lx + (py - pyOnArc) * ly;

  return { dist, across, tx, ty };
}

// 统一查询一条直线段 A -> B 的最近距离、沿前进方向左侧为正的横向偏移 across 与单位切线 (tx, ty)
function evalLineSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const len = Math.hypot(vx, vy);
  const tx = vx / len;
  const ty = vy / len;
  // 屏幕坐标系 Y 向下时，方向 (tx, ty) 的左侧法向为 (ty, -tx)
  const lx = ty;
  const ly = -tx;

  const wx = px - ax;
  const wy = py - ay;
  const proj = clamp(wx * tx + wy * ty, 0, len);
  const qx = ax + proj * tx;
  const qy = ay + proj * ty;
  const dist = Math.hypot(px - qx, py - qy);
  const across = (px - qx) * lx + (py - qy) * ly;

  return { dist, across, tx, ty };
}

// 取一组 C1 连续分段中的最近点结果
function minSegment(a, b, c) {
  let best = a;
  if (b.dist < best.dist) best = b;
  if (c.dist < best.dist) best = c;
  return best;
}

/**
 * 底层连续分支 Branch A（从左圆 9 点钟经上方 → 底层斜带 → 右圆下方到 3 点钟）：
 * 1) 左圆上半弧：θ = -π (9点) 顺时针 → -π/4 (L_TOP)
 * 2) 底层斜带：L_TOP → R_BOT（左上到右下）
 * 3) 右圆下半弧：θ = +3π/4 (R_BOT) 逆时针 → 0 (3点)
 */
function evalBranchA(px, py) {
  const leftUpper = evalArcSegment(px, py, C1X, CY, -Math.PI, -Math.PI / 4, +1, 'start');
  const underBridge = evalLineSegment(px, py, L_TOP[0], L_TOP[1], R_BOT[0], R_BOT[1]);
  const rightLower = evalArcSegment(px, py, C2X, CY, (3 * Math.PI) / 4, 0, -1, 'end');
  return minSegment(leftUpper, underBridge, rightLower);
}

/**
 * 顶层连续分支 Branch B（从右圆 3 点钟经上方 → 顶层斜带 → 左圆下方到 9 点钟）：
 * 1) 右圆上半弧：θ = 0 (3点) 逆时针 → -3π/4 (R_TOP)
 * 2) 顶层斜带：R_TOP → L_BOT（右上到左下，在中心压在 Branch A 上方）
 * 3) 左圆下半弧：θ = +π/4 (L_BOT) 顺时针 → +π (9点)
 */
function evalBranchB(px, py) {
  const rightUpper = evalArcSegment(px, py, C2X, CY, 0, (-3 * Math.PI) / 4, -1, 'start');
  const overBridge = evalLineSegment(px, py, R_TOP[0], R_TOP[1], L_BOT[0], L_BOT[1]);
  const leftLower = evalArcSegment(px, py, C1X, CY, Math.PI / 4, Math.PI, +1, 'end');
  return minSegment(rightUpper, overBridge, leftLower);
}

// 右上斜切缺口遮罩（只作用于右圆上半弧区域，干脆切穿）
function rightGapMask(px, py, halfWidth = GAP_HALF_WIDTH) {
  const dx = px - C2X;
  const dy = py - CY;
  const along = dx * GAP_DIR_X + dy * GAP_DIR_Y;
  if (along <= 50) return 1;
  const perp = Math.abs(dx * GAP_NORM_X + dy * GAP_NORM_Y);
  return smoothstep(halfWidth - 1.1, halfWidth + 1.1, perp);
}

/**
 * 物理黑胶唱片各向异性着色器（仅依赖连续量 across 与连续切线 (tx, ty)）：
 * 因为所有切点处 across 与 (tx, ty) 100% 连续，整个 ∞ 表面绝对零接缝！
 */
function shadeVinyl(px, py, across, tx, ty, shadowFactor) {
  const v = clamp(across / HW, -1, 1);

  // 1) 同心/平行细密黑胶沟槽（沿整条 ∞ 丝带连续不间断）
  const g1 = Math.sin(across * 1.55); // 主密纹（约 22 条清晰细密沟槽）
  const g2 = Math.sin(across * 3.1 + 0.9); // 二次谐波锐化沟槽脊线
  const g3 = Math.cos(across * 0.55 - 0.4); // 唱片音轨间明暗缓变
  const fineGroove = 0.56 * g1 + 0.28 * g2 + 0.16 * g3;
  // 真实黑胶唱片常见 2~3 条微弱的“曲目间隔静音带”微质感
  const trackBand = 0.5 + 0.5 * Math.sin(v * 9.5 + 0.3) * Math.cos(v * 3.6);

  // 2) 各向异性黑胶扇形高光（Kajiya-Kay 沟槽反射模型）：
  // 当局部切线 (tx, ty) 与虚拟灯光方向垂直时产生标志性双对称黑胶扇形反光！
  // 选用两个接近水平偏斜 28° 的柔光灯，自动在左圆 10:30/7:30、右圆 1:30/4:30 以及中心 45° 斜带产生
  // 与原图 64x64 亮度图谱完全一致的对称高光带，且在四个切点处 100% 平滑过渡！
  const light1X = Math.cos((-42 * Math.PI) / 180);
  const light1Y = Math.sin((-42 * Math.PI) / 180);
  const light2X = Math.cos((42 * Math.PI) / 180);
  const light2Y = Math.sin((42 * Math.PI) / 180);

  // 切线垂直于光照方向时 sin(angle) = sqrt(1 - (T·L)^2) 达到峰值
  // 较高幂次（5.0）聚拢扇形黑胶高光带，同时保留深邃浓郁的漆黑暗部
  const dot1 = tx * light1X + ty * light1Y;
  const dot2 = tx * light2X + ty * light2Y;
  const aniso1 = Math.pow(Math.max(0, 1 - dot1 * dot1), 5.0);
  const aniso2 = Math.pow(Math.max(0, 1 - dot2 * dot2), 5.0);

  // 加上一点点空间柔光渐变（左上主光源略强于右下），还原原图立体光影
  const nx = (px - CX) / 420;
  const ny = (py - CY) / 240;
  const keyBias = clamp(1.04 - 0.1 * ny - 0.04 * nx, 0.88, 1.15);
  // 中心斜带（顶层与底层交汇区）微提一点黑胶丝绸高光，贴合原图交叉处亮泽感
  const centerBoost = 1 + 0.18 * Math.exp(-(nx * nx * 3.5 + ny * ny * 3.5));

  const specular = clamp((aniso1 * 0.94 + aniso2 * 0.88) * keyBias * centerBoost, 0, 1.25);

  // 3) 丝带横截面立体弧度（中心圆润微凸，两侧自然收暗）
  const bevel = Math.sqrt(Math.max(0.08, 1 - 0.72 * v * v));
  const innerRim = smoothstep(1.0, 0.78, Math.abs(v));

  // 4) 合成深邃润泽的真实黑胶色调（贴合原图漆黑底色 + 聚拢银灰高光 + 清晰微沟槽）
  const baseDark = 9 + 8.5 * bevel + 2.8 * trackBand;
  const sheen = specular * (52 + 24 * bevel + 10 * trackBand);
  // 高光区内沟槽明暗反差放大，暗区内细腻含蓄
  const grooveLight = fineGroove * (3.2 + 12.0 * specular) * innerRim;
  // 边缘极细一道柔和切边光泽，提升黑胶切片立体感
  const edgeSheen =
    smoothstep(0.84, 0.92, Math.abs(v)) * smoothstep(1.0, 0.94, Math.abs(v)) * (4 + 13 * specular);

  let lum = (baseDark + sheen + grooveLight + edgeSheen) * shadowFactor;
  lum = clamp(lum, 6, 138);

  // 贴合原图微暖黑胶炭黑色偏 (#1b1c18)
  return [clamp(lum * 1.01, 0, 255), clamp(lum * 1.0, 0, 255), clamp(lum * 0.96, 0, 255)];
}

// 评估橙色「+」和黑色「-」的精确覆盖
function evalSymbols(px, py) {
  const halfLen = 77;
  const halfThick = 24.5;
  const cornerR = 3.5;

  function sdRoundedBox(x, y, bx, by, r) {
    const qx = Math.abs(x) - bx + r;
    const qy = Math.abs(y) - by + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  }

  const dPlus = Math.min(
    sdRoundedBox(px - C1X, py - CY, halfLen, halfThick, cornerR),
    sdRoundedBox(px - C1X, py - CY, halfThick, halfLen, cornerR),
  );
  const plusAlpha = 1 - smoothstep(-0.9, 0.9, dPlus);

  const dMinus = sdRoundedBox(px - C2X, py - CY, halfLen, halfThick, cornerR);
  const minusAlpha = 1 - smoothstep(-0.9, 0.9, dMinus);

  return { plusAlpha, minusAlpha };
}

// 评估单点 RGB（1024x1024 满幅暖米白底图）
function samplePixel(px, py) {
  let r = BG_RGB[0];
  let g = BG_RGB[1];
  let b = BG_RGB[2];

  const branchA = evalBranchA(px, py);
  const branchB = evalBranchB(px, py);
  const gapB = rightGapMask(px, py);

  // 1) 柔和纸面投影（严格避开被切掉的缺口区域）
  const sy = py - 6.0;
  const sA = evalBranchA(px, sy).dist;
  const sB = evalBranchB(px, sy).dist;
  const sGapB = rightGapMask(px, sy);
  const covSA = 1 - smoothstep(HW - 4, HW + 22, sA);
  const covSB = (1 - smoothstep(HW - 4, HW + 22, sB)) * sGapB;
  const shadowMask = Math.max(covSA, covSB) * 0.14;
  r *= 1 - shadowMask;
  g *= 1 - shadowMask;
  b *= 1 - shadowMask;

  // 2) 绘制底层 Branch A（并在接近顶层交叉区时承接立体叠压阴影）
  const alphaA = 1 - smoothstep(HW - 1.0, HW + 1.0, branchA.dist);
  if (alphaA > 0.001) {
    // 仅在中心交叉区域附近对 Branch A 施加顶层 Branch B 投下的压暗阴影，
    // 避开 9 点/3 点平滑衔接处（|px - CX| < 180 保证只影响交叉带）
    const inCrossingZone = 1 - smoothstep(110, 210, Math.hypot(px - CX, py - CY));
    const castShadow =
      1 - 0.68 * inCrossingZone * (1 - smoothstep(HW - 2, HW + 40, branchB.dist)) * gapB;
    const [vr, vg, vb] = shadeVinyl(px, py, branchA.across, branchA.tx, branchA.ty, castShadow);
    r = r * (1 - alphaA) + vr * alphaA;
    g = g * (1 - alphaA) + vg * alphaA;
    b = b * (1 - alphaA) + vb * alphaA;
  }

  // 3) 绘制顶层 Branch B（含右上干脆的斜切缺口，在交叉中心自然盖住 Branch A）
  const alphaB = (1 - smoothstep(HW - 1.0, HW + 1.0, branchB.dist)) * gapB;
  if (alphaB > 0.001) {
    const [vr, vg, vb] = shadeVinyl(px, py, branchB.across, branchB.tx, branchB.ty, 1.0);
    r = r * (1 - alphaB) + vr * alphaB;
    g = g * (1 - alphaB) + vg * alphaB;
    b = b * (1 - alphaB) + vb * alphaB;
  }

  // 4) 左侧橙色「+」与右侧黑色「-」
  const { plusAlpha, minusAlpha } = evalSymbols(px, py);
  if (plusAlpha > 0.001) {
    const grad = 1 + 0.035 * ((CY - py) / 80);
    r = r * (1 - plusAlpha) + clamp(PLUS_RGB[0] * grad, 0, 255) * plusAlpha;
    g = g * (1 - plusAlpha) + clamp(PLUS_RGB[1] * grad, 0, 255) * plusAlpha;
    b = b * (1 - plusAlpha) + clamp(PLUS_RGB[2] * grad, 0, 255) * plusAlpha;
  }
  if (minusAlpha > 0.001) {
    r = r * (1 - minusAlpha) + MINUS_RGB[0] * minusAlpha;
    g = g * (1 - minusAlpha) + MINUS_RGB[1] * minusAlpha;
    b = b * (1 - minusAlpha) + MINUS_RGB[2] * minusAlpha;
  }

  return [r, g, b];
}

// 渲染 macOS 菜单栏单色模板图标（透明底纯黑，适当留白不裁边，缺口完整切穿）
function renderTrayTemplate(size) {
  const buf = Buffer.alloc(size * size * 4);
  const scale = SIZE / size;
  const zoom = 0.96; // 左右留出舒适呼吸边距，绝不裁切
  const hwTray = 52;
  const gapHalfTray = 22; // 小尺寸适当加宽缺口，18px 下仍一眼看清斜切口

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let alphaSum = 0;
      for (let sy = 0; sy < 3; sy++) {
        for (let sx = 0; sx < 3; sx++) {
          const px = CX + ((x + (sx + 0.5) / 3) * scale - CX) / zoom;
          const py = CY + ((y + (sy + 0.5) / 3) * scale - CY) / zoom;

          const dA = evalBranchA(px, py).dist;
          const dB = evalBranchB(px, py).dist;
          const dx = px - C2X;
          const dy = py - CY;
          const along = dx * GAP_DIR_X + dy * GAP_DIR_Y;
          const perp = Math.abs(dx * GAP_NORM_X + dy * GAP_NORM_Y);
          const inGap = along > 50 && perp < gapHalfTray;

          const onLoop = dA <= hwTray || (dB <= hwTray && !inGap);
          const lx = Math.abs(px - C1X);
          const ly = Math.abs(py - CY);
          const onPlus = (lx <= 72 && ly <= 28) || (lx <= 28 && ly <= 72);
          const rx = Math.abs(px - C2X);
          const ry = Math.abs(py - CY);
          const onMinus = rx <= 72 && ry <= 28;

          if (onLoop || onPlus || onMinus) alphaSum += 1;
        }
      }
      const idx = (y * size + x) * 4;
      buf[idx] = 0;
      buf[idx + 1] = 0;
      buf[idx + 2] = 0;
      buf[idx + 3] = Math.round((alphaSum / 9) * 255);
    }
  }
  return buf;
}

// 将多尺寸 PNG 封装为标准 Windows .ico 文件
function buildIco(pngBuffers) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;

  for (const { size, data } of pngBuffers) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += data.length;
  }

  return Buffer.concat([header, ...dirEntries, ...pngBuffers.map((p) => p.data)]);
}

async function main() {
  console.log('正在渲染无缝 1024x1024 1:1 黑胶质感主图...');
  const raw = Buffer.alloc(SIZE * SIZE * 4);
  const offsets = [0.25, 0.75];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (const oy of offsets) {
        for (const ox of offsets) {
          const [r, g, b] = samplePixel(x + ox, y + oy);
          sr += r;
          sg += g;
          sb += b;
        }
      }
      const idx = (y * SIZE + x) * 4;
      raw[idx] = Math.round(sr / 4);
      raw[idx + 1] = Math.round(sg / 4);
      raw[idx + 2] = Math.round(sb / 4);
      raw[idx + 3] = 255;
    }
  }

  // 1. 满幅 1:1 源图
  const sourcePng = await sharp(raw, { raw: { width: SIZE, height: SIZE, channels: 4 } })
    .png()
    .toBuffer();
  fs.writeFileSync(path.join(assetsDir, 'icon-source.png'), sourcePng);

  // 2. 通用圆角主图标 icon.png（适配 Windows / Linux）
  const winRadius = 180;
  const winMaskSvg = Buffer.from(
    `<svg width="${SIZE}" height="${SIZE}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${SIZE}" height="${SIZE}" rx="${winRadius}" ry="${winRadius}" fill="#fff"/>
    </svg>`,
  );
  const winIconPng = await sharp(sourcePng)
    .composite([{ input: winMaskSvg, blend: 'dest-in' }])
    .png()
    .toBuffer();
  fs.writeFileSync(path.join(assetsDir, 'icon.png'), winIconPng);

  // 3. macOS HIG 规范圆角卡片图标（824x824 居中于 1024x1024 透明画布 + 柔和阴影）
  const macInner = 824;
  const macPad = (SIZE - macInner) / 2;
  const macRadius = 185;
  const macMaskSvg = Buffer.from(
    `<svg width="${macInner}" height="${macInner}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${macInner}" height="${macInner}" rx="${macRadius}" ry="${macRadius}" fill="#fff"/>
    </svg>`,
  );
  const macInnerPng = await sharp(sourcePng)
    .resize(macInner, macInner)
    .composite([{ input: macMaskSvg, blend: 'dest-in' }])
    .png()
    .toBuffer();
  const macShadowSvg = Buffer.from(
    `<svg width="${SIZE}" height="${SIZE}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <filter id="s" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="18" stdDeviation="20" flood-color="#000000" flood-opacity="0.24"/>
        </filter>
      </defs>
      <rect x="${macPad}" y="${macPad}" width="${macInner}" height="${macInner}" rx="${macRadius}" ry="${macRadius}" fill="#eceae3" filter="url(#s)"/>
    </svg>`,
  );
  const macIconPng = await sharp(macShadowSvg)
    .composite([{ input: macInnerPng, left: macPad, top: macPad }])
    .png()
    .toBuffer();
  fs.writeFileSync(path.join(assetsDir, 'icon-mac.png'), macIconPng);

  // 4. Windows 多分辨率 .ico
  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const icoPngs = await Promise.all(
    icoSizes.map(async (size) => ({
      size,
      data: await sharp(winIconPng).resize(size, size).png().toBuffer(),
    })),
  );
  fs.writeFileSync(path.join(assetsDir, 'icon.ico'), buildIco(icoPngs));

  // 5. macOS 多分辨率 .icns
  if (process.platform === 'darwin') {
    const iconsetDir = path.join(assetsDir, 'icon.iconset');
    fs.rmSync(iconsetDir, { recursive: true, force: true });
    fs.mkdirSync(iconsetDir, { recursive: true });
    const macEntries = [
      ['icon_16x16.png', 16],
      ['icon_16x16@2x.png', 32],
      ['icon_32x32.png', 32],
      ['icon_32x32@2x.png', 64],
      ['icon_128x128.png', 128],
      ['icon_128x128@2x.png', 256],
      ['icon_256x256.png', 256],
      ['icon_256x256@2x.png', 512],
      ['icon_512x512.png', 512],
      ['icon_512x512@2x.png', 1024],
    ];
    for (const [name, size] of macEntries) {
      await sharp(macIconPng).resize(size, size).png().toFile(path.join(iconsetDir, name));
    }
    execFileSync('iconutil', ['-c', 'icns', iconsetDir, '-o', path.join(assetsDir, 'icon.icns')]);
    fs.rmSync(iconsetDir, { recursive: true, force: true });
  }

  // 6. 系统托盘图标（macOS Template 单色 + Windows 彩色高清）
  for (const [filename, size] of [
    ['trayTemplate.png', 18],
    ['trayTemplate@2x.png', 36],
  ]) {
    const buf = renderTrayTemplate(size);
    await sharp(buf, { raw: { width: size, height: size, channels: 4 } })
      .png()
      .toFile(path.join(assetsDir, filename));
  }
  await sharp(winIconPng).resize(32, 32).png().toFile(path.join(assetsDir, 'tray.png'));
  await sharp(winIconPng).resize(64, 64).png().toFile(path.join(assetsDir, 'tray@2x.png'));

  console.log('图标资源生成完成：', fs.readdirSync(assetsDir).sort().join(', '));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
