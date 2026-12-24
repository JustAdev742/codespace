// Development page: the empty proving ground from fixed cameras. ?p=x,y,z&t=x,y,z&fov=
import * as THREE from 'three';
import { Stage } from './gfx/stage';
import { Ground } from './world/ground';
import { Scenery } from './world/scenery';
const q = new URLSearchParams(location.search), stage = new Stage(document.getElementById('c') as HTMLCanvasElement, { quality: 'medium' }), v = (n: string, d: string) => new THREE.Vector3(...(q.get(n) ?? d).split(',').map(Number) as [number, number, number]);
const t0 = performance.now(), g = new Ground(), t1 = performance.now(), s = new Scenery(g, 'medium'); stage.scene.add(s.group); console.info('ground', (t1 - t0) | 0, 'scenery', (performance.now() - t1) | 0);
stage.camera.fov = +(q.get('fov') ?? 55); stage.camera.position.copy(v('p', '0,60,120')); const t = v('t', '0,0,0'); stage.camera.lookAt(t); stage.resize(); stage.follow(t); s.update(stage.renderer, stage.camera.position, 1); if (q.has('nofog')) stage.scene.fog = null;
stage.render(); stage.render(); (window as unknown as { ready: boolean }).ready = true;
