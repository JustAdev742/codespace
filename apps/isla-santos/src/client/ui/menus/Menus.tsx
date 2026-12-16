import { useRef } from 'preact/hooks';
import type { UiEnv } from '../env';
import { useMenuNav } from './nav';

interface Item {
  label: string;
  detail?: string;
  action: () => void;
}

function MenuList({ items }: { items: Item[] }) {
  return (
    <nav class="menu" aria-label="Menu">
      {items.map((it, i) => (
        <button key={it.label} class="menu-item" data-autofocus={i === 0 ? '' : undefined} onClick={it.action}>
          {it.label}
          {it.detail && <small>{it.detail}</small>}
        </button>
      ))}
    </nav>
  );
}

function Brand() {
  return (
    <div class="brand">
      ISLA <span>SANTOS</span>
    </div>
  );
}

const MODE_LABEL = { story: 'Story', freeroam: 'Free Roam', online: 'Online' } as const;

export function PauseMenu({ env, onResume }: { env: UiEnv; onResume: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  useMenuNav(root);
  const loc = env.ui.location.value;
  const clock = env.ui.clock.value;
  const items: Item[] = [
    { label: 'Resume', action: onResume },
    { label: 'Map', detail: 'Plan a route, set a waypoint', action: () => env.ui.open('map') },
    { label: 'Settings', detail: 'Graphics, camera, interface', action: () => env.ui.open('settings') },
    { label: 'Controls', detail: 'Keyboard, mouse and controller', action: () => env.ui.open('controls') },
    ...[...env.ui.registered.value.values()]
      .filter((r) => r.opts.menuEntry && (!r.opts.menuEntry.modes || r.opts.menuEntry.modes.includes(env.mode)))
      .map((r) => ({ label: r.opts.menuEntry!.label, detail: r.opts.menuEntry!.detail, action: () => env.ui.open(r.id) })),
  ];
  if (env.canSwitchMode) {
    items.push(
      env.mode === 'online'
        ? { label: 'Leave Online', detail: 'Return to Free Roam', action: () => env.switchMode('freeroam') }
        : { label: 'Go Online', detail: 'Join other players on the island', action: () => env.switchMode('online') },
    );
    if (!env.automation) items.push({ label: 'Title Screen', action: () => env.switchMode(null) });
  }
  return (
    <div class="screen screen-dim" data-screen="pause" ref={root}>
      <div class="screen-header">
        <Brand />
        <div class="pause-meta">
          <b>{MODE_LABEL[env.mode]}</b>
          {env.mode !== 'online' && <span>Paused</span>}
          {loc.district && <span>{loc.district}</span>}
          {clock && <span>{clock.time}</span>}
        </div>
      </div>
      <MenuList items={items} />
      <div class="footer-hints">
        <span>
          <span class="key">Enter</span>Select
        </span>
        <span>
          <span class="key">Esc</span>Resume
        </span>
      </div>
    </div>
  );
}

export function TitleScreen({ env, onPlay }: { env: UiEnv; onPlay: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  useMenuNav(root);
  const items: Item[] = [
    { label: 'Free Roam', detail: 'The whole island, your rules', action: onPlay },
    ...(env.canSwitchMode
      ? [{ label: 'Online', detail: 'Sessions, crews, businesses and races with other players', action: () => (env.mode === 'online' ? onPlay() : env.switchMode('online')) }]
      : []),
    { label: 'Settings', action: () => env.ui.open('settings') },
    { label: 'Controls', action: () => env.ui.open('controls') },
  ];
  return (
    <div class="screen title-screen" data-screen="title" ref={root}>
      <div class="title-logo">
        <h1>
          ISLA<span>SANTOS</span>
        </h1>
        <p>Everyone here is working an angle</p>
      </div>
      <nav class="menu title-menu" aria-label="Main menu">
        {items.map((it, i) => (
          <button key={it.label} class="menu-item" data-autofocus={i === 0 ? '' : undefined} onClick={it.action}>
            {it.label}
            {it.detail && <small>{it.detail}</small>}
          </button>
        ))}
      </nav>
      <div class="footer-hints">
        <span>
          <span class="key">Enter</span>Select
        </span>
        <span>
          <span class="key">↑</span>
          <span class="key">↓</span>Navigate
        </span>
      </div>
    </div>
  );
}
