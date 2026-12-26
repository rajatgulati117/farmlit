'use client';

import * as THREE from 'three';

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

let cachedTerracotta: PbrTextureSet | null = null;
let cachedPlaster: PbrTextureSet | null = null;

function seededRand(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Generates crisp 512x512 procedural PBR maps for warm Indian terracotta 1ft x 1ft tiles
 * (albedo with subtle ceramic speckle & grout, recessed grout bump map, and ceramic roughness map).
 */
export function getTerracottaTileTextures(
  repeatX = 8,
  repeatZ = 4
): PbrTextureSet {
  if (!cachedTerracotta) {
    const size = 512;
    const rand = seededRand(4207);

    // 1. Albedo Map (2x2 tiles per texture tile so variation feels organic)
    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = size;
    colorCanvas.height = size;
    const cCtx = colorCanvas.getContext('2d')!;

    // Warm sandy grout base
    cCtx.fillStyle = '#a67b63';
    cCtx.fillRect(0, 0, size, size);

    const tileShades = ['#cc7a59', '#c47151', '#d18262', '#bf6c4c'];
    const half = size / 2;
    const grout = 8;

    for (let tx = 0; tx < 2; tx++) {
      for (let ty = 0; ty < 2; ty++) {
        const x0 = tx * half + grout / 2;
        const y0 = ty * half + grout / 2;
        const w = half - grout;
        const h = half - grout;

        // Base terracotta glaze
        cCtx.fillStyle = tileShades[(tx * 2 + ty) % tileShades.length];
        cCtx.fillRect(x0, y0, w, h);

        // Subtle warm gradient across each tile
        const grad = cCtx.createLinearGradient(x0, y0, x0 + w, y0 + h);
        grad.addColorStop(0, 'rgba(255,235,215,0.09)');
        grad.addColorStop(1, 'rgba(90,35,15,0.09)');
        cCtx.fillStyle = grad;
        cCtx.fillRect(x0, y0, w, h);

        // Ceramic mineral speckles
        for (let i = 0; i < 450; i++) {
          const sx = x0 + rand() * w;
          const sy = y0 + rand() * h;
          const r = 0.6 + rand() * 1.6;
          cCtx.fillStyle =
            rand() > 0.5
              ? 'rgba(255,220,195,0.08)'
              : 'rgba(85,40,22,0.08)';
          cCtx.beginPath();
          cCtx.arc(sx, sy, r, 0, Math.PI * 2);
          cCtx.fill();
        }
      }
    }

    // 2. Bump Map (recessed dark grout, raised textured tiles)
    const bumpCanvas = document.createElement('canvas');
    bumpCanvas.width = size;
    bumpCanvas.height = size;
    const bCtx = bumpCanvas.getContext('2d')!;
    bCtx.fillStyle = '#383838';
    bCtx.fillRect(0, 0, size, size);
    for (let tx = 0; tx < 2; tx++) {
      for (let ty = 0; ty < 2; ty++) {
        bCtx.fillStyle = '#dcdcdc';
        bCtx.fillRect(
          tx * half + grout / 2,
          ty * half + grout / 2,
          half - grout,
          half - grout
        );
      }
    }
    for (let i = 0; i < 1800; i++) {
      const v = 185 + Math.floor(rand() * 45);
      bCtx.fillStyle = `rgb(${v},${v},${v})`;
      bCtx.fillRect(rand() * size, rand() * size, 2, 2);
    }

    // 3. Roughness Map (matte grout = bright, satin terracotta = mid-grey)
    const roughCanvas = document.createElement('canvas');
    roughCanvas.width = size;
    roughCanvas.height = size;
    const rCtx = roughCanvas.getContext('2d')!;
    rCtx.fillStyle = '#f0f0f0';
    rCtx.fillRect(0, 0, size, size);
    for (let tx = 0; tx < 2; tx++) {
      for (let ty = 0; ty < 2; ty++) {
        rCtx.fillStyle = '#9a9a9a';
        rCtx.fillRect(
          tx * half + grout / 2,
          ty * half + grout / 2,
          half - grout,
          half - grout
        );
      }
    }

    const map = new THREE.CanvasTexture(colorCanvas);
    map.colorSpace = THREE.SRGBColorSpace;
    const bumpMap = new THREE.CanvasTexture(bumpCanvas);
    const roughnessMap = new THREE.CanvasTexture(roughCanvas);

    for (const tex of [map, bumpMap, roughnessMap]) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 8;
    }

    cachedTerracotta = { map, bumpMap, roughnessMap };
  }

  for (const tex of [
    cachedTerracotta.map,
    cachedTerracotta.bumpMap,
    cachedTerracotta.roughnessMap,
  ]) {
    tex.repeat.set(repeatX / 2, repeatZ / 2);
  }

  return cachedTerracotta;
}

/**
 * Generates subtle warm Indian lime-plaster micro-grain PBR maps for apartment walls.
 */
export function getPlasterWallTextures(): PbrTextureSet {
  if (!cachedPlaster) {
    const size = 512;
    const rand = seededRand(9131);

    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = size;
    colorCanvas.height = size;
    const cCtx = colorCanvas.getContext('2d')!;
    cCtx.fillStyle = '#f5efe3';
    cCtx.fillRect(0, 0, size, size);

    const bumpCanvas = document.createElement('canvas');
    bumpCanvas.width = size;
    bumpCanvas.height = size;
    const bCtx = bumpCanvas.getContext('2d')!;
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);

    for (let i = 0; i < 4000; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 1 + rand() * 3.5;
      cCtx.fillStyle =
        rand() > 0.5 ? 'rgba(255,252,245,0.14)' : 'rgba(195,180,158,0.09)';
      cCtx.beginPath();
      cCtx.arc(x, y, r, 0, Math.PI * 2);
      cCtx.fill();

      const v = 115 + Math.floor(rand() * 26);
      bCtx.fillStyle = `rgb(${v},${v},${v})`;
      bCtx.fillRect(x, y, 2, 2);
    }

    const roughCanvas = document.createElement('canvas');
    roughCanvas.width = size;
    roughCanvas.height = size;
    const rCtx = roughCanvas.getContext('2d')!;
    rCtx.fillStyle = '#d4d4d4';
    rCtx.fillRect(0, 0, size, size);

    const map = new THREE.CanvasTexture(colorCanvas);
    map.colorSpace = THREE.SRGBColorSpace;
    const bumpMap = new THREE.CanvasTexture(bumpCanvas);
    const roughnessMap = new THREE.CanvasTexture(roughCanvas);

    for (const tex of [map, bumpMap, roughnessMap]) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(3, 2);
    }

    cachedPlaster = { map, bumpMap, roughnessMap };
  }

  return cachedPlaster;
}
