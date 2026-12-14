// The dress rehearsal: before the title screen comes up, every shader the session can need is
// compiled, and one of everything is drawn once, behind the boot card.
//
// A renderer compiles a shader program the first time something new is drawn - a new material,
// or an old one in a new state (see-through, instanced, skinned) - and the frame it happens in
// waits for it. Measured before this existed: 34 programs compiled during play, 13 of them in
// one frame on the ride out of town. Here the browser is asked for all of them up front, off the
// main thread where it can (KHR_parallel_shader_compile), and then one frame is drawn with the
// cast on stage. The frame reaches what compiling alone does not - the shadow pass has depth
// shaders of its own - and uploads the cast's buffers and textures while nobody is watching.
//
// It only works because the scene's lights never change in number (scenery.js keeps one
// firelight for the whole valley): the renderer builds a different program for each count.
import * as THREE from 'three';

const LIMIT = 20000; // a lost context never finishes compiling; the game is not held up for it
const _focus = new THREE.Vector3();

/** @returns {Promise<{ms:number, programs:number, timedOut:boolean}>} what it cost and how many programs it compiled */
export async function rehearse({ engine, world, sky, terrain, scenery, entities }) {
  const { renderer, scene, camera } = engine;
  const t0 = performance.now(), before = renderer.info.programs.length;
  const cast = entities.rehearsal();
  // on the town's campfire, in the title screen's shot near enough: the same frame uploads its ground and scenery
  const c = world.townCamp, y = world.heightAt(c.x, c.z);
  cast.root.position.set(c.x, y, c.z);
  cast.root.updateMatrixWorld(true);
  scene.add(cast.root);
  camera.position.set(c.x, y + 14, c.z + 44);
  camera.lookAt(c.x, y + 1, c.z);
  camera.updateMatrixWorld(true);
  sky.update(0, _focus.set(c.x, y, c.z));
  terrain.update(camera.position);
  scenery.update(0, 0);
  let timedOut = false;
  try {
    await Promise.race([
      renderer.compileAsync(scene, camera),
      new Promise((resolve) => setTimeout(() => { timedOut = true; resolve(); }, LIMIT)),
    ]);
    if (!timedOut) engine.render();
  } finally {
    scene.remove(cast.root);
  }
  return { ms: performance.now() - t0, programs: renderer.info.programs.length - before, timedOut };
}
