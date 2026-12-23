// Development page without graphics: laps of the course by the keyboard autopilot. window.laps(car, style, assists, seconds)
import { loadShunt } from 'shunt-physics';
import { Ground } from './world/ground';
import { Autopilot, styles } from './game/autopilot';
import { places } from './game/places';
const files = import.meta.glob('../../vehicles/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const shunt = await loadShunt(), ground = new Ground();
Object.assign(window, { ready: true, laps: (car: string, style: 'smooth' | 'keys', aids: object, seconds: number, grip?: number) => {
  const world = shunt.createWorld(); ground.addTo(world); const s = places[0].spawn, v = world.addVehicle(files[`../../vehicles/${car}.json`]); v.place({ x: s.x, y: 0.02, z: s.z }); Object.assign(v.assists, { abs: 1, traction: 0.5, stability: 0.4, steering: 0.75, countersteer: 0.55 }, aids);
  const pilot = new Autopilot(ground.course, grip ? { ...styles[style], grip } : styles[style]); let reversals = 0, prev = 0; const t0 = performance.now(), trace: number[][] = []; for (let i = 0; i < seconds * 100; ++i) { pilot.drive(v, 0.01, v.controls); if (v.controls.steer !== prev) { ++reversals; prev = v.controls.steer; } world.stepFixed(4); if (i % 100 === 0) trace.push([Math.round(v.position.x), Math.round(v.position.z), Math.round(v.speed * 3.6)]); }
  const ms = performance.now() - t0; world.dispose(); return { car, style, lap: pilot.lap, time: +pilot.best.toFixed(1), off: +pilot.offTrack.toFixed(1), maxOff: +pilot.maxOffset.toFixed(1), slipDeg: +(pilot.maxSlip * 57.3).toFixed(0), spins: pilot.spins, top: +(pilot.topSpeed * 3.6).toFixed(0), taps: +(reversals / seconds).toFixed(1), msPerSimSecond: +(ms / seconds).toFixed(2), trace };
} });
