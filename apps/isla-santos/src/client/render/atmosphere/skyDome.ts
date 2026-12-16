/**
 * The sky on screen: one triangle that covers the view at the far plane, drawn after the opaque
 * world (so only the pixels where sky shows are shaded). Per pixel it reads the atmosphere from
 * the lookup table and adds the sun's disc, the moon with its phase, stars, the Milky Way and
 * the clouds. Because it sits at the far plane and distant terrain and the ocean fade into the
 * same table's horizon colours (fog.ts), the horizon has no edge.
 */
import * as THREE from 'three';
import { FOG_VEC4S, fogData, fogGlowGlsl } from './fog';
import { skyBodiesGlsl, skyCloudsGlsl, skyCommonGlsl, type SkyUniforms } from './skyShader';

export class SkyDome {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  readonly #pixelAngle = { value: 0.002 };

  /** `detail` 1 lights the clouds with a second sample towards the sun; 0 is the cheap path. */
  constructor(uniforms: SkyUniforms, mieG: number, detail: 0 | 1) {
    this.material = new THREE.ShaderMaterial({
      name: 'sky-dome',
      uniforms: { ...uniforms, uPixelAngle: this.#pixelAngle, uIslaFog: { value: fogData } },
      depthTest: true,
      depthWrite: false,
      depthFunc: THREE.LessEqualDepth,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          gl_Position = vec4( position.xy, 1.0, 1.0 );
          // The view ray through this corner, turned into world space.
          vec3 view = vec3( ( position.x + projectionMatrix[2][0] ) / projectionMatrix[0][0], ( position.y + projectionMatrix[2][1] ) / projectionMatrix[1][1], - 1.0 );
          vDir = view * mat3( viewMatrix );
        }`,
      fragmentShader: /* glsl */ `
        uniform float uPixelAngle;
        uniform vec4 uUnderwater;
        uniform vec4 uIslaFog[ ${FOG_VEC4S} ];
        varying vec3 vDir;
        ${skyCommonGlsl(mieG)}
        ${skyCloudsGlsl(detail)}
        ${skyBodiesGlsl()}
        ${fogGlowGlsl(mieG)}
        void main() {
          vec3 dir = normalize( vDir );
          vec3 col = islaSky( dir );
          // At and below the horizon: exactly the colour distant land and sea fade into (fog.ts),
          // so there is no edge where the world ends.
          col = mix( islaFogGlow( dir ), col, smoothstep( 0.0, 0.026, dir.y ) );
          // The sun, the moon and the stars sink into the haze at the horizon.
          vec3 bodies = islaStars( dir, uPixelAngle, uSkyNoise ) + islaMoon( dir, uSkyNoise ) + islaSunDisc( dir );
          col += bodies * smoothstep( - 0.003, 0.004, dir.y );
          col = islaClouds( dir, col, cameraPosition );
          // Under water nothing of the sky is seen: the water's own colour in the distance.
          col = mix( col, uUnderwater.rgb, uUnderwater.a );
          gl_FragColor = vec4( col, 1.0 );
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          // Dither: a smooth gradient in 8 bits would show bands.
          float n = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
          gl_FragColor.rgb += ( n - 0.5 ) / 255.0;
        }`,
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.name = 'sky-dome';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    // After everything opaque: the depth test then skips the covered pixels.
    this.mesh.renderOrder = 900;
  }

  /** Tell the shader how large a pixel is (radians), so stars keep their size at any resolution. */
  setView(camera: THREE.PerspectiveCamera, heightPx: number): void {
    this.#pixelAngle.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, heightPx);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
