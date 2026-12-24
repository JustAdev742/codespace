import * as THREE from 'three';

/**
 * Adds world-space texturing to a standard material. `body` is GLSL that sets gAlb, gRough and gNrm (a normal relative to the surface)
 * from the world position vW; it may also bend the surface's own normal, gBase. `vertex` may move the point and set vW and vWN itself.
 */
export function worldMaterial(params: THREE.MeshStandardMaterialParameters, uniforms: Record<string, THREE.IUniform>, body: string, more: { head?: string; vertexHead?: string; vertex?: string } = {}): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial(params), declare = Object.keys(uniforms).map(k => `uniform ${uniforms[k].value instanceof THREE.Texture ? 'sampler2D' : typeof uniforms[k].value === 'number' ? 'float' : 'vec3'} ${k};`).join(' '), head = more.head ?? '';
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nvarying vec3 vW; varying vec3 vWN; ${more.vertex ? declare + head + (more.vertexHead ?? '') : ''}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${more.vertex ?? 'vW = (modelMatrix * vec4(position,1.)).xyz; vWN = normalize(mat3(modelMatrix) * normal);'}`);
    s.fragmentShader = s.fragmentShader.replace('void main() {', `varying vec3 vW; varying vec3 vWN; ${declare} ${head}
      vec3 gAlb; float gRough; vec3 gNrm; vec3 gBase; vec4 tx(sampler2D t, float s){ return texture2D(t, vW.xz*s); }
      void surfaceAt(){ gBase = vWN; ${body} }\nvoid main() {`)
      .replace('#include <color_fragment>', 'surfaceAt(); diffuseColor.rgb = gAlb;').replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <normal_fragment_maps>', '{ vec3 wn = normalize(gBase); vec3 ref = abs(wn.x) > .8 ? vec3(0.,0.,1.) : vec3(1.,0.,0.); vec3 t = normalize(ref - wn*dot(ref,wn)), b = cross(wn, t); vec3 n2 = normalize(t*gNrm.x - b*gNrm.y + wn*gNrm.z); normal = normalize((viewMatrix * vec4(n2,0.)).xyz); }');
  };
  m.customProgramCacheKey = () => (more.vertex ?? '') + body; return m;
}
