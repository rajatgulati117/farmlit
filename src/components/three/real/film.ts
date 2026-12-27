/**
 * How light turns into screen colour, shared by the live view and the photo:
 * the soft highlights of AgX with the contrast and colour of a print.
 */
import * as THREE from 'three';
import { Effect } from 'postprocessing';

const FILM = `vec3 CustomToneMapping(vec3 color) {
  vec3 c = pow(AgXToneMapping(color), vec3(1.0 / 2.2));
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.62);
  c = mix(vec3(dot(c, vec3(0.2627, 0.678, 0.0593))), c, 1.16);
  return pow(clamp(c * 1.06, 0.0, 1.0), vec3(2.2));
}`;
const EMPTY = 'vec3 CustomToneMapping( vec3 color ) { return color; }';

/** Teaches three.js the film, for a renderer whose toneMapping is CustomToneMapping */
export function loadFilm(): void {
  THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(EMPTY, FILM);
}
loadFilm();

/** The same film as the last step of the live view's effects */
export class FilmEffect extends Effect {
  constructor() {
    super('FilmEffect', `#include <tonemapping_pars_fragment>
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) { outputColor = vec4(CustomToneMapping(inputColor.rgb), inputColor.a); }`,
      { uniforms: new Map([['toneMappingExposure', new THREE.Uniform(1)]]) });
  }
  update(renderer: THREE.WebGLRenderer): void {
    this.uniforms.get('toneMappingExposure')!.value = renderer.toneMappingExposure;
  }
}
