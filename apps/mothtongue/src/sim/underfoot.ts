// The ground doesn't move. Everybody asks how high it is under them sixty times a second, and most of them
// haven't moved either, since they last asked.

/** How many places there is room to remember. Whoever comes along next can have somebody else's. */
const ROOM = 4096;

/** Gives the very same answer as `f`, and doesn't work it out twice running for whoever is standing still. */
export function remembered(f: (x: number, z: number) => number): (x: number, z: number) => number {
  const xs = new Float64Array(ROOM).fill(NaN);
  const zs = new Float64Array(ROOM);
  const ys = new Float64Array(ROOM);
  const as = new Float64Array(2);
  const bits = new Int32Array(as.buffer);
  return (x, z) => {
    as[0] = x;
    as[1] = z;
    let k = (bits[0] as number) ^ Math.imul(bits[1] as number, 0x9e3779b1) ^ Math.imul(bits[2] as number, 0x85ebca6b) ^ Math.imul(bits[3] as number, 0xc2b2ae35);
    k = (k ^ (k >>> 15) ^ (k >>> 7)) & (ROOM - 1);
    if (xs[k] === x && zs[k] === z) return ys[k] as number;
    const y = f(x, z);
    xs[k] = x;
    zs[k] = z;
    ys[k] = y;
    return y;
  };
}
