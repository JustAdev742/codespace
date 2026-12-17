import type { UprightChoice } from '../../core/device';
import type { UiEnv } from '../env';
import { uiSound } from '../sound';

/**
 * Shown on a phone held upright that has not chosen how to play (core/device planStage): the
 * game is played on the long edge, so it asks the player to turn the phone, and play waits.
 * With rotation unlocked the page turns with the phone and this screen goes away by itself.
 *
 * A phone with rotation lock on never turns its page, and nothing a web page can read says so or
 * which way the phone is held. So the screen offers two "Play this way" buttons, each printed
 * along one long edge: the one the player can read with the phone on its side is the right
 * direction, and the game turns itself to match. "Play upright" is the third way.
 */
export function TurnScreen({ env }: { env: UiEnv }) {
  const choose = (choice: UprightChoice) => {
    uiSound('ui_select');
    env.settings.set('uprightPhone', choice);
  };
  return (
    <div class="screen turn-screen" data-screen="turn" role="dialog" aria-labelledby="turn-title">
      <div class="turn-ask">
        <svg class="turn-phone" viewBox="0 0 64 64" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <g class="turn-phone-body">
            <rect x="21" y="8" width="22" height="40" rx="4" />
            <path d="M29 43h6" />
          </g>
          <path class="turn-phone-arrow" d="M45.5 4.6A27 27 0 0 0 8.6 14.5M13.1 12.4 8.6 14.5 8.2 9.5" />
        </svg>
        <h2 id="turn-title">Turn your phone sideways</h2>
        <p>{env.ui.screens.value.includes('title') ? 'The game plays on the long edge of the screen.' : 'Paused. The game plays on the long edge of the screen.'}</p>
      </div>
      <div class="turn-locked">
        <p>Screen won't rotate?</p>
        <div class="turn-ways">
          <button type="button" class="turn-way turn-way-left" aria-label="Play with the phone's top to the left" onClick={() => choose('left')}>
            <span>Play this way</span>
          </button>
          <button type="button" class="turn-way turn-way-right" aria-label="Play with the phone's top to the right" onClick={() => choose('right')}>
            <span>Play this way</span>
          </button>
        </div>
        <button type="button" class="turn-upright" onClick={() => choose('upright')}>
          Play upright
        </button>
      </div>
    </div>
  );
}
