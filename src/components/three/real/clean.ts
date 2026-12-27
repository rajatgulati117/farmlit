/**
 * Removes grain from a light-traced picture. It divides out surface colour, then
 * blurs the light only across pixels that share a surface, and puts the colour back.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (uniforms: Record<string, unknown>, fragmentShader: string) => new FullScreenQuad(new THREE.ShaderMaterial({
  uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])),
  vertexShader: VERTEX, fragmentShader: `varying vec2 vUv; ${fragmentShader}`, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
}));

export function createCleaner(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
  const target = (samples = 0) => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const colour = target(4), shape = target(4);
  let a = target(), b = target();
  const shapeMaterial = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexShader: 'varying vec3 n; varying float d; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); n = normalMatrix * normal; d = -p.z; gl_Position = projectionMatrix * p; }',
    fragmentShader: 'varying vec3 n; varying float d; void main() { vec3 m = normalize(n); gl_FragColor = vec4(gl_FrontFacing ? m : -m, d); }',
  });
  const flat = new Map<THREE.Material, THREE.MeshBasicMaterial>();
  const flatOf = (m: THREE.MeshPhysicalMaterial) => {
    let found = flat.get(m);
    if (!found) flat.set(m, (found = new THREE.MeshBasicMaterial({ map: m.map, color: m.color, vertexColors: m.vertexColors, side: m.side, toneMapped: false })));
    return found;
  };

  const divide = pass({ light: null, colour: null }, `uniform sampler2D light, colour;
    void main() { gl_FragColor = vec4(min(texture2D(light, vUv).rgb, 40.0) / (texture2D(colour, vUv).rgb + 0.04), 1.0); }`);
  const blur = pass({ map: null, shape: null, step: 1, looseness: 1, size: new THREE.Vector2() }, `uniform sampler2D map, shape; uniform float step, looseness; uniform vec2 size;
    float lum(vec3 c) { return log2(dot(c, vec3(0.25, 0.6, 0.15)) + 0.04); }
    void main() {
      vec4 s = texture2D(shape, vUv);
      vec3 here = texture2D(map, vUv).rgb;
      if (s.w < 0.01) {
        // The view outside is out of focus anyway
        vec3 sky = vec3(0.0); float n = 0.0;
        for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
          vec2 q = vUv + vec2(x, y) * step / size;
          if (texture2D(shape, q).w < 0.01) { sky += texture2D(map, q).rgb; n += 1.0; }
        }
        gl_FragColor = vec4(sky / max(n, 1.0), 1.0); return;
      }
      // Compare against a small average, since a single pixel is too grainy to trust
      vec3 near = vec3(0.0); float nw = 0.0;
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 q = vUv + vec2(x, y) / size; vec4 t = texture2D(shape, q);
        float w = exp(-abs(t.w - s.w) * 12.0) * pow(max(dot(normalize(t.xyz), normalize(s.xyz)), 0.0), 8.0) + 1e-4;
        near += texture2D(map, q).rgb * w; nw += w;
      }
      float l = lum(near / nw);
      vec3 sum = vec3(0.0); float total = 0.0;
      for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
        vec2 o = vec2(x, y) * step, q = vUv + o / size;
        vec4 t = texture2D(shape, q); vec3 c = texture2D(map, q).rgb;
        float w = exp(-dot(vec2(x, y), vec2(x, y)) * 0.35);
        w *= exp(-abs(t.w - s.w) * 9.0 / (1.0 + length(o) * 0.12));
        w *= pow(max(dot(normalize(t.xyz + 1e-5), normalize(s.xyz + 1e-5)), 0.0), 24.0);
        w *= exp(-abs(lum(c) - l) / looseness);
        sum += c * w; total += w;
      }
      gl_FragColor = vec4(total > 1e-4 ? sum / total : here, 1.0);
    }`);
  const finish = pass({ map: null, colour: null }, `uniform sampler2D map, colour;
    void main() {
      gl_FragColor = vec4(texture2D(map, vUv).rgb * (texture2D(colour, vUv).rgb + 0.04), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`);

  return (light: THREE.Texture, width: number, height: number, samples: number) => {
    for (const t of [colour, shape, a, b]) t.setSize(width, height);
    const materials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>(), background = scene.background, shadows = renderer.shadowMap.enabled;
    scene.traverse((o) => { if (o instanceof THREE.Mesh) { materials.set(o, o.material); o.material = flatOf(o.material); } });
    scene.background = null;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(colour); renderer.clear(); renderer.render(scene, camera);
    scene.overrideMaterial = shapeMaterial;
    renderer.setRenderTarget(shape); renderer.clear(); renderer.render(scene, camera);
    scene.overrideMaterial = null; scene.background = background; renderer.shadowMap.enabled = shadows;
    materials.forEach((m, o) => { o.material = m; });

    const draw = (quad: ReturnType<typeof pass>, to: THREE.WebGLRenderTarget | null, uniforms: Record<string, unknown>) => {
      for (const k in uniforms) (quad.material as THREE.ShaderMaterial).uniforms[k].value = uniforms[k];
      renderer.setRenderTarget(to); quad.render(renderer);
    };
    draw(divide, a, { light, colour: colour.texture });
    const loose = Math.min(2.2, 5 / Math.sqrt(Math.max(1, samples)));
    [1, 2, 4, 8].forEach((step, i) => {
      draw(blur, b, { map: a.texture, shape: shape.texture, step, looseness: Math.max(0.1, loose / (1 + i * 0.8)), size: new THREE.Vector2(width, height) });
      [a, b] = [b, a];
    });
    draw(finish, null, { map: a.texture, colour: colour.texture });
  };
}
