import { describe, expect, it } from 'vitest';
import { formatClock, formatMoney, MAX_TOASTS, speedInUnits, UiState } from './store';

describe('UiState', () => {
  it('queues toasts, caps them, and expires them with a leave animation', () => {
    let t = 100;
    const ui = new UiState();
    const hud = ui.createHudApi(() => t);
    for (let i = 0; i < MAX_TOASTS + 2; i++) hud.notify(`n${i}`, { durationS: 2 });
    expect(ui.toasts.value.map((x) => x.text)).toEqual(['n2', 'n3', 'n4', 'n5']);
    t = 102.1;
    ui.expire(t);
    expect(ui.toasts.value.every((x) => x.leaving)).toBe(true);
    t = 102.5;
    ui.expire(t);
    expect(ui.toasts.value).toHaveLength(0);
  });

  it('respects the subtitles setting and expires subtitles and banners', () => {
    let t = 0;
    const ui = new UiState();
    const hud = ui.createHudApi(() => t);
    ui.subtitlesEnabled = false;
    hud.subtitle('Rosa', 'Not shown');
    expect(ui.subtitle.value).toBeNull();
    ui.subtitlesEnabled = true;
    hud.subtitle('Rosa', 'Shown', 3);
    hud.banner('Mission passed', 'The long way home', 2);
    expect(ui.subtitle.value?.text).toBe('Shown');
    t = 2.5;
    ui.expire(t);
    expect(ui.banner.value).toBeNull();
    expect(ui.subtitle.value).not.toBeNull();
    t = 3;
    ui.expire(t);
    expect(ui.subtitle.value).toBeNull();
  });

  it('tracks blips and the waypoint and bumps the marker version', () => {
    const ui = new UiState();
    const hud = ui.createHudApi(() => 0);
    const v0 = ui.markersVersion.value;
    hud.setBlip({ id: 'm1', x: 10, z: 20, icon: 'mission', label: 'Job' });
    hud.setWaypoint(5, 6);
    expect(ui.blips.get('m1')?.label).toBe('Job');
    expect(hud.waypoint()).toEqual({ x: 5, z: 6, kind: 'player' });
    // The same waypoint again changes nothing; a mission's at the same place is a new one.
    hud.setWaypoint(5, 6);
    expect(ui.markersVersion.value).toBe(v0 + 2);
    hud.setWaypoint(5, 6, 'mission');
    expect(hud.waypoint()).toEqual({ x: 5, z: 6, kind: 'mission' });
    hud.removeBlip('m1');
    hud.clearWaypoint();
    expect(ui.blips.size).toBe(0);
    expect(hud.waypoint()).toBeNull();
    expect(ui.markersVersion.value).toBe(v0 + 5);
  });

  it('keeps the GPS line, redrawing the map only for a new line, not for trimming one', () => {
    const ui = new UiState();
    const hud = ui.createHudApi(() => 0);
    hud.setWaypoint(100, 0);
    const v0 = ui.markersVersion.value;
    hud.setRoute({ x: [0, 50, 100], z: [0, 0, 0] });
    expect(ui.route?.x).toEqual([0, 50, 100]);
    expect(ui.markersVersion.value).toBe(v0 + 1);
    // The player moves along it: the minimap follows, the map is not redrawn.
    hud.setRoute({ x: [20, 50, 100], z: [0, 0, 0] });
    expect(ui.route?.x[0]).toBe(20);
    expect(ui.markersVersion.value).toBe(v0 + 1);
    // A line of one point is no line.
    hud.setRoute({ x: [100], z: [0] });
    expect(ui.route).toBeNull();
    expect(ui.markersVersion.value).toBe(v0 + 2);
    hud.setRoute({ x: [0, 100], z: [0, 0] });
    // Clearing the waypoint takes its line with it.
    hud.clearWaypoint();
    expect(ui.route).toBeNull();
  });

  it('shows a countdown in whole seconds and only changes when the shown time does', () => {
    const ui = new UiState();
    const hud = ui.createHudApi(() => 0);
    hud.setTimer({ label: 'Time', seconds: 599.2 });
    const shown = ui.timer.value;
    expect(shown).toEqual({ label: 'Time', seconds: 600, warnBelowS: 30 });
    hud.setTimer({ label: 'Time', seconds: 599.01 });
    expect(ui.timer.value).toBe(shown);
    hud.setTimer({ label: 'Time', seconds: 598.9 });
    expect(ui.timer.value?.seconds).toBe(599);
    hud.setTimer({ label: 'Time', seconds: -3 });
    expect(ui.timer.value?.seconds).toBe(0);
    hud.setTimer(null);
    expect(ui.timer.value).toBeNull();
  });

  it('keeps a screen stack with back navigation', () => {
    const ui = new UiState();
    ui.open('pause');
    ui.open('settings');
    expect(ui.screen).toBe('settings');
    ui.back();
    expect(ui.screen).toBe('pause');
    ui.open('pause');
    expect(ui.screens.value).toEqual(['pause']);
    ui.closeAll();
    expect(ui.screen).toBeNull();
  });

  it('lets other teams register screens that keep the HUD or skip pausing', () => {
    const ui = new UiState();
    const Comp = () => null;
    ui.registerScreen({ id: 'chat', component: Comp, opts: { showHud: true, pauses: false } });
    ui.registerScreen({ id: 'online', component: Comp, opts: { menuEntry: { label: 'Online Hub', modes: ['online'] } } });
    expect(ui.hudShown).toBe(true);
    ui.open('chat');
    expect(ui.hudShown).toBe(true);
    expect(ui.options('chat').pauses).toBe(false);
    ui.open('online');
    expect(ui.hudShown).toBe(false);
    expect(ui.options('pause')).toEqual({});
    ui.registerWidget({ id: 'net', component: Comp });
    ui.registerWidget({ id: 'net', component: Comp });
    expect(ui.widgets.value.length).toBe(1);
  });
});

describe('formatting', () => {
  it('formats money, clock and speed', () => {
    expect(formatMoney(1234567.9)).toBe('$1,234,567');
    expect(formatMoney(-50)).toBe('-$50');
    expect(formatClock(7.0833334)).toBe('07:05');
    expect(formatClock(24.5)).toBe('00:30');
    expect(speedInUnits(27.78, 'metric')).toBe(100);
    expect(speedInUnits(26.8224, 'imperial')).toBe(60);
  });
});
