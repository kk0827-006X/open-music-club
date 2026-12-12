// 机身用色属于实物材质，不随页面主题反色。
const black = '#20211e';
const ivory = '#f4f0e3';
const orange = '#ff5a15';
const tau = Math.PI * 2;
type Brush = CanvasRenderingContext2D;

function print(width: number, height: number, paint: (g: Brush) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法绘制唱片纹理');
  paint(context);
  return canvas;
}
function circle(g: Brush, x: number, y: number, radius: number, fill: string | CanvasGradient) {
  g.fillStyle = fill;
  g.beginPath();
  g.arc(x, y, radius, 0, tau);
  g.fill();
}
function ring(g: Brush, radius: number, color: string, width: number) {
  g.beginPath();
  g.arc(0, 0, radius, 0, tau);
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
}
function stripe(g: Brush, x: number, y: number, w: number, h: number, color: string) {
  g.fillStyle = color;
  g.fillRect(x, y, w, h);
}

// 同一批编号封套使用不同的几何版画。抽取前不请求任何曲目资料。
export function jacket(index: number) {
  return print(512, 512, (g) => {
    const inks = [orange, '#436569', '#cf9b48', '#bd4e2f', '#424343', '#68765e'];
    const color = inks[index % inks.length];
    const ground = index % 3 === 1 ? color : ivory;
    const ink = ground === ivory ? black : ivory;
    const accent = ground === ivory ? color : ivory;
    stripe(g, 0, 0, 512, 512, ground);
    g.fillStyle = ink;
    g.font = 'bold 20px Arial';
    g.fillText('OMC   /   MYSTERY PRESS', 26, 39);
    g.font = 'bold 24px monospace';
    g.fillText(String(index + 1).padStart(2, '0'), 449, 40);
    stripe(g, 25, 56, 462, 2, ink);
    g.save();
    g.beginPath();
    g.rect(26, 74, 460, 367);
    g.clip();
    if (index % 3 === 0) {
      stripe(g, 26, 73, 461, 369, accent);
      g.translate(256, 257);
      for (let i = 0; i < 44; i++) {
        g.rotate(tau / 44);
        stripe(g, 92, -2, 209, 4, '#231f1c66');
      }
      circle(g, 0, 0, 148, black);
      for (let i = 95; i < 145; i += 5) ring(g, i, '#ffffff44', 1);
      circle(g, 0, 0, 93, ivory);
      g.fillStyle = black;
      g.font = '900 166px Arial';
      g.textAlign = 'center';
      g.fillText('?', 0, 60);
    } else if (index % 3 === 1) {
      for (let i = 0; i < 9; i++) {
        circle(g, 256, 95 + i * 45, 174, accent);
        circle(g, 256, 95 + i * 45, 155, ground);
      }
      circle(g, 256, 258, 72, orange);
    } else {
      stripe(g, 26, 73, 461, 369, accent);
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 3; j++) {
          const x = 26 + i * 115,
            y = 74 + j * 123;
          circle(g, x + 57, y + 61, 57, ink);
          circle(g, x + 37, y + 44, 34, accent);
        }
      }
    }
    g.restore();
    stripe(g, 25, 458, 462, 2, ink);
    g.fillStyle = ink;
    g.font = 'bold 17px monospace';
    g.fillText('OPEN MUSIC CLUB', 26, 491);
    for (let i = 0; i < 34; i++) stripe(g, 351 + i * 4, 473, i % 4 === 0 ? 3 : 1, 19, ink);
    const fold = g.createLinearGradient(0, 0, 512, 0);
    fold.addColorStop(0, '#15120e55');
    fold.addColorStop(0.02, '#ffffff44');
    fold.addColorStop(0.035, '#39322218');
    fold.addColorStop(0.07, '#ffffff00');
    fold.addColorStop(0.97, '#ffffff00');
    fold.addColorStop(1, '#382c1730');
    g.fillStyle = fold;
    g.fillRect(0, 0, 512, 512);
  });
}

export function vinyl() {
  return print(512, 512, (g) => {
    g.translate(256, 256);
    const reflection = g.createConicGradient(0.52, 0, 0);
    const tones = [
      '#10100f',
      '#282829',
      '#111112',
      '#454441',
      '#181819',
      '#111111',
      '#252626',
      '#555452',
      '#1f1f20',
      '#10100f',
    ];
    tones.forEach((t, i) => reflection.addColorStop(i / (tones.length - 1), t));
    circle(g, 0, 0, 255, reflection);
    for (let i = 82; i < 253; i += 3) ring(g, i, i % 5 ? '#ffffff35' : '#080807bb', 1);
    ring(g, 251, '#898980', 2);
    circle(g, 0, 0, 79, orange);
    circle(g, 0, 0, 10, black);
    g.font = '900 25px Arial';
    g.textAlign = 'center';
    g.fillStyle = black;
    g.fillText('OMC', 0, -28);
  });
}
export function platter() {
  return print(1024, 1024, (g) => {
    g.translate(512, 512);
    circle(g, 0, 0, 512, '#272725');
    for (let r = 70; r < 465; r += 5) ring(g, r, '#646561', 1);
    ring(g, 503, '#dbd9d0', 8);
    ring(g, 466, '#908f86', 2);
    for (let i = 0; i < 240; i++) {
      g.rotate(tau / 240);
      stripe(g, -2, 472, 4, i % 5 === 0 ? 24 : 12, i % 20 === 0 ? orange : ivory);
    }
  });
}
export function cabinet() {
  return print(3072, 96, (g) => {
    const metal = g.createLinearGradient(768, 0, 2304, 0);
    ['#464440', '#dad8ce', '#f9f8ef', '#cecac3', '#edebe3', '#99968d', '#393733'].forEach((c, i) =>
      metal.addColorStop(i / 6, c),
    );
    g.fillStyle = metal;
    g.fillRect(0, 0, 3072, 96);
    for (let i = 0; i < 96; i += 2) stripe(g, 0, i, 3072, 1, i % 6 ? '#00000010' : '#ffffff50');
    stripe(g, 0, 2, 3072, 3, '#ffffffbf');
    stripe(g, 0, 85, 3072, 11, '#393937');
    for (const x of [1130, 1762]) {
      for (let i = 0; i < 20; i++) stripe(g, x + i * 9, 22, 5, 41, black);
    }
    stripe(g, 1410, 14, 252, 57, black);
    g.font = 'bold 28px monospace';
    g.fillStyle = ivory;
    g.fillText('OMC – 02', 1475, 53);
    circle(g, 1444, 43, 10, orange);
  });
}
export function shadow() {
  return print(256, 256, (g) => {
    const fog = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    fog.addColorStop(0, '#20180f98');
    fog.addColorStop(0.68, '#20180f55');
    fog.addColorStop(1, '#20180f00');
    circle(g, 128, 128, 128, fog);
  });
}
