/** Every texture in the realistic view is drawn here, so nothing needs a licence. */
import * as THREE from 'three';

export function rng(seed: number) {
  let a = seed * 0x9e3779b1 | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable cloudy noise, 0..1 */
export function noise(size: number, cells: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(size * size);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves && cells <= size; o++, cells *= 2, amp *= 0.5) {
    const r = rng(seed + o), grid = Float32Array.from({ length: cells * cells }, r);
    const at = Array.from({ length: size }, (_, i) => {
      const f = (i / size) * cells, c = Math.floor(f), t = f - c;
      return [c, (c + 1) % cells, t * t * (3 - 2 * t)] as const;
    });
    for (let y = 0; y < size; y++) {
      const [y0, y1, ty] = at[y];
      for (let x = 0; x < size; x++) {
        const [x0, x1, tx] = at[x];
        const a = grid[y0 * cells + x0], b = grid[y0 * cells + x1], c = grid[y1 * cells + x0], d = grid[y1 * cells + x1];
        out[y * size + x] += amp * (a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty);
      }
    }
    total += amp;
  }
  return out.map((v) => v / total);
}

function finish(canvas: HTMLCanvasElement, srgb: boolean) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const canvasOf = (size: number) => Object.assign(document.createElement('canvas'), { width: size, height: size });

type Rgb = [number, number, number];
export function paint(size: number, pixel: (x: number, y: number, i: number) => Rgb, srgb = true) {
  const canvas = canvasOf(size), g = canvas.getContext('2d')!, img = g.createImageData(size, size);
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i += 4) {
    const [r, gr, b] = pixel(x, y, y * size + x);
    img.data[i] = r; img.data[i + 1] = gr; img.data[i + 2] = b; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return finish(canvas, srgb);
}

export function normalFrom(size: number, height: Float32Array, strength: number) {
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  return paint(size, (x, y) => {
    const dx = (at(x - 1, y) - at(x + 1, y)) * strength, dy = (at(x, y + 1) - at(x, y - 1)) * strength;
    const l = 127.5 / Math.hypot(dx, dy, 1);
    return [dx * l + 127.5, dy * l + 127.5, l + 127.5];
  }, false);
}

/** Terracotta tiles; the texture is `count` tiles across */
export function tiles(size: number, count: number) {
  const cell = size / count, r = rng(7);
  const tone = Array.from({ length: count * count }, () => [0.84 + r() * 0.26, r()]);
  const cloud = noise(size, 12, 6, 11), fine = noise(size, 256, 3, 12), stain = noise(size, 5, 5, 13);
  const height = new Float32Array(size * size), grout = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, wob = (fine[i] - 0.5) * 2;
    const e = Math.min(x % cell, cell - (x % cell), y % cell, cell - (y % cell)) + wob;
    grout[i] = THREE.MathUtils.smoothstep(e, 2.2, 4);
    height[i] = THREE.MathUtils.smoothstep(e, 1.5, 7) * 0.8 + fine[i] * 0.1 + cloud[i] * 0.35;
  }
  const map = paint(size, (x, y, i) => {
    const [bright, hue] = tone[Math.floor(y / cell) * count + Math.floor(x / cell)];
    const k = bright * (0.72 + cloud[i] * 0.42 + (fine[i] - 0.5) * 0.18) * (0.86 + 0.28 * THREE.MathUtils.smoothstep(stain[i], 0.3, 0.6));
    const g = grout[i], d = 0.75 + fine[i] * 0.4;
    return [
      k * (166 + hue * 14) * g + 134 * d * (1 - g),
      k * (96 + hue * 14) * g + 120 * d * (1 - g),
      k * (68 + hue * 10) * g + 104 * d * (1 - g),
    ];
  });
  const rough = paint(size, (x, y, i) => {
    const v = 255 * (grout[i] ? 0.36 + cloud[i] * 0.45 : 0.95);
    return [v, v, v];
  }, false);
  return { map, normalMap: normalFrom(size, height, 3), roughnessMap: rough };
}

export function plaster(size: number) {
  const lump = noise(size, 40, 5, 21), grain = noise(size, 256, 2, 22), dirt = noise(size, 3, 6, 23);
  const map = paint(size, (x, y, i) => {
    const k = 0.9 + dirt[i] * 0.14 + (grain[i] - 0.5) * 0.06;
    return [k * 233, k * 219, k * 196];
  });
  return { map, normalMap: normalFrom(size, lump.map((v, i) => v + grain[i] * 0.35), 5) };
}

/** Faint streaks, dust and scuffs on plastic; white means clean */
export function wear(size: number) {
  const cloud = noise(size, 6, 6, 31), fine = noise(size, 200, 2, 32), col = noise(size, 40, 4, 33);
  const map = paint(size, (x, y, i) => {
    const streak = THREE.MathUtils.smoothstep(col[(size >> 1) * size + x], 0.55, 0.8) * THREE.MathUtils.smoothstep(cloud[i], 0.35, 0.7);
    const k = 1 - streak * 0.07 - THREE.MathUtils.smoothstep(cloud[i], 0.5, 0.75) * 0.08 - (fine[i] - 0.5) * 0.05;
    return [255 * k, 254 * k, 249 * k - 6 * (1 - k) * 10];
  });
  const roughnessMap = paint(size, (x, y, i) => {
    const v = 255 * (0.55 + cloud[i] * 0.6 + (fine[i] - 0.5) * 0.15);
    return [v, v, v];
  }, false);
  return { map, roughnessMap, normalMap: normalFrom(size, cloud.map((v, i) => v * 0.6 + fine[i] * 0.12), 1.2) };
}

/** A leaf with a midrib and branching veins. u is across, v is base to tip. */
export interface LeafLook { dark: string; light: string; vein: string; veins: number; puff: number; spread: number; midrib: number; seed: number }
export function leaf(size: number, { dark, light, vein, veins, puff, spread, midrib, seed }: LeafLook) {
  const lines = canvasOf(size), g = lines.getContext('2d')!, r = rng(seed);
  g.fillStyle = '#000'; g.fillRect(0, 0, size, size);
  g.strokeStyle = '#fff'; g.lineCap = 'round';
  type Branch = [x: number, y: number, angle: number, length: number, width: number, depth: number];
  const branch = (...[x, y, angle, length, width, depth]: Branch): void => {
    let a = angle;
    g.lineWidth = Math.max(0.6, width);
    g.globalAlpha = Math.min(1, 0.3 + width / 5);
    g.beginPath(); g.moveTo(x, y);
    const steps = 9, kids: Branch[] = [];
    for (let i = 0; i < steps; i++) {
      a += (r() - 0.5) * 0.18 + (x < size / 2 ? 0.035 : -0.035);
      x += Math.cos(a) * length / steps; y += Math.sin(a) * length / steps;
      g.lineTo(x, y);
      if (depth && i > 0 && r() < 0.75) kids.push([x, y, a + (r() < 0.5 ? 1 : -1) * (0.6 + r() * 0.4), length * (0.22 + r() * 0.2), width * 0.45, depth - 1]);
    }
    g.stroke();
    kids.forEach((k) => branch(...k));
  };
  for (let i = 0; i < veins; i++) for (const s of [-1, 1]) {
    const v = 0.04 + (i + r() * 0.5) / veins * 0.86;
    branch(size / 2, size * (1 - v), -Math.PI / 2 + s * (spread + (1 - v) * 0.25), size * (0.62 - v * 0.25), 3.2 * (1 - v * 0.6) * size / 512, 2);
  }
  g.globalAlpha = 1;
  for (let i = 0; i < 60; i++) {
    const v = i / 60;
    g.lineWidth = size * midrib * (1 - v) ** 1.3 + 1.5;
    g.beginPath(); g.moveTo(size / 2, size * (1 - v)); g.lineTo(size / 2, size * (1 - v - 1 / 50)); g.stroke();
  }
  const raw = g.getImageData(0, 0, size, size).data;
  const blur = canvasOf(size), bg = blur.getContext('2d')!;
  bg.filter = `blur(${size / 90}px)`; bg.drawImage(lines, 0, 0);
  const soft = bg.getImageData(0, 0, size, size).data;
  const cloud = noise(size, 8, 5, seed + 50), fine = noise(size, 128, 2, seed + 60);
  const c = [dark, light, vein].map((h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; });
  const map = paint(size, (x, y, i) => {
    const ln = raw[i * 4] / 255, sf = Math.min(1, soft[i * 4] / 150), base = (y / size) ** 3;
    const t = Math.min(1, Math.max(0, (cloud[i] - 0.3) * 1.3 + sf * 0.3 + base * 0.6)), k = 0.9 + fine[i] * 0.2;
    return [0, 1, 2].map((j) => { const m = c[0][j] + (c[1][j] - c[0][j]) * t; return (m + (c[2][j] - m) * ln * 0.7) * k; }) as Rgb;
  });
  const height = new Float32Array(size * size);
  for (let i = 0; i < height.length; i++) height[i] = -soft[i * 4] / 255 * puff + fine[i] * 0.08 + cloud[i] * 0.4;
  return { map, normalMap: normalFrom(size, height, 6 * 512 / size) };
}
