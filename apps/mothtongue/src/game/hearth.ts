// The dark, before anybody has lit anything, and before there is anything to light. There is a furnace in it
// somewhere, which has nearly gone out. As soon as there is a real one it is the real one.

const CSS = `
.hearth { position: absolute; inset: 0; z-index: 2; background: #020203; opacity: 0; display: none; pointer-events: none; overflow: hidden; }
.hearth i { position: absolute; left: 24%; top: 34%; width: calc(var(--h) * 40); height: calc(var(--h) * 34); transform: translate(-50%, -50%); background: radial-gradient(closest-side, rgba(214, 78, 18, .5), rgba(150, 44, 10, .2) 45%, rgba(90, 22, 6, 0)); opacity: .3; animation: breathe 4.6s ease-in-out infinite; }
@keyframes breathe { 0%, 100% { opacity: .1 } 44% { opacity: .5 } 60% { opacity: .42 } }
@media (prefers-reduced-motion: reduce) { .hearth i { animation: none; } }
`;

export class Hearth {
  readonly el = document.createElement('div');
  private on = false;

  constructor() {
    const css = document.createElement('style');
    css.textContent = CSS;
    this.el.append(css, document.createElement('i'));
    this.el.className = 'hearth';
    this.el.setAttribute('aria-hidden', 'true');
  }

  light(secs = 0): void {
    if (this.on) return;
    this.on = true;
    this.el.style.transition = secs > 0 ? `opacity ${secs}s ease-out` : 'none';
    this.el.style.display = 'block';
    // It has to have been dark before it can get lighter.
    if (secs > 0) void this.el.offsetWidth;
    this.el.style.opacity = '1';
  }

  out(secs = 1.4): void {
    if (!this.on) return;
    this.on = false;
    this.el.style.transition = `opacity ${secs}s ease-in`;
    this.el.style.opacity = '0';
    setTimeout(() => !this.on && (this.el.style.display = 'none'), secs * 1000 + 60);
  }
}
