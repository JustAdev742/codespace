// How much room there is. On a telephone it all has to go in the one pocket: the shapes, the pictures, and whatever else
// the telephone was doing. So the maps that nobody ever looks straight at are made with fewer dots there.

/** Whoever starts it all says so, before any of it has been made. */
export const pocket = { is: false };
export const dots = (n: number): number => (pocket.is ? Math.round(n * 0.75) : n);
