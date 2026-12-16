/**
 * Line icons for the on-screen controls: one 24-unit grid, round caps, drawn in the text
 * colour. Hand-written for this game (no icon font, no outside asset).
 */
const PATHS = {
  fire: 'M12 2.5v4.5M12 17v4.5M2.5 12H7M17 12h4.5M12 6.2a5.8 5.8 0 1 0 0 11.6 5.8 5.8 0 0 0 0-11.6ZM12 11.2v1.6',
  aim: 'M4 8.5V4h4.5M15.5 4H20v4.5M20 15.5V20h-4.5M8.5 20H4v-4.5M12 9.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8Z',
  jump: 'M6 13.5 12 7.5l6 6M6 19.5l6-6 6 6',
  crouch: 'M6 5.5l6 6 6-6M5 18.5h14M9 14.5h6',
  reload: 'M19.5 12a7.5 7.5 0 1 1-2.4-5.5M19.8 4.2v4.6h-4.6',
  car: 'M5.2 11 6.7 6.8A2 2 0 0 1 8.6 5.5h6.8a2 2 0 0 1 1.9 1.3L18.8 11M4 11h16a1 1 0 0 1 1 1v5H3v-5a1 1 0 0 1 1-1ZM6.5 17v2M17.5 17v2M6.6 14h2M15.4 14h2',
  exit: 'M11 4.5h7.5v15H11M14.5 12H3.5M7.5 8l-4 4 4 4',
  gas: 'M12 20V4.5M5.5 11 12 4.5l6.5 6.5',
  brake: 'M12 4v15.5M5.5 13l6.5 6.5 6.5-6.5',
  handbrake: 'M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12ZM4.6 6.4a9.4 9.4 0 0 0 0 11.2M19.4 6.4a9.4 9.4 0 0 1 0 11.2M10.6 15V9h2a1.8 1.8 0 0 1 0 3.6h-2',
  horn: 'M4 9.8v4.4h3L12 18V6L7 9.8ZM15.6 9.2a4 4 0 0 1 0 5.6M18.2 6.6a7.8 7.8 0 0 1 0 10.8',
  behind: 'M9 13.5 4 8.8 9 4M4.4 8.8H14a5.6 5.6 0 0 1 0 11.2h-3.5',
  lights: 'M10.5 6a6 6 0 0 0 0 12h.9V6ZM14.6 8h5.6M14.6 12h6.6M14.6 16h5.6',
  weapon: 'M4 8h13.5l-3-3M20 16H6.5l3 3',
  pause: 'M8.5 5v14M15.5 5v14',
  map: 'M3.5 6.5 9 4.5l6 2 5.5-2v13l-5.5 2-6-2-5.5 2ZM9 4.5v13M15 6.5v13',
  siren: 'M7 17v-4a5 5 0 0 1 10 0v4M5 17h14v3H5ZM12 3v2M4.6 6.6 6 8M19.4 6.6 18 8',
  turn: 'M5.2 3.5h5.6A1.2 1.2 0 0 1 12 4.7v9.6a1.2 1.2 0 0 1-1.2 1.2H5.2A1.2 1.2 0 0 1 4 14.3V4.7a1.2 1.2 0 0 1 1.2-1.2ZM15.2 5.2a5.6 5.6 0 0 1 4.6 5.4M21.6 8.4l-1.8 2.6-2.7-1.5M8 20.5h10.8a1.2 1.2 0 0 0 1.2-1.2V15',
  back: 'M14.5 5.5 8 12l6.5 6.5',
  plus: 'M12 5.5v13M5.5 12h13',
  minus: 'M5.5 12h13',
  locate: 'M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6ZM12 3v3.2M12 17.8V21M3 12h3.2M17.8 12H21',
  clear: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
  fullscreen: 'M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15',
} as const;

export type TouchIcon = keyof typeof PATHS;

export function Icon({ name }: { name: TouchIcon }) {
  return (
    <svg class="tc-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}
