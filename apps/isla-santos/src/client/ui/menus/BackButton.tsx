import type { UiEnv } from '../env';
import { uiSound } from '../sound';
import { Icon } from '../touch/icons';

/** The way out of a screen for a finger or a mouse, in the screen's header (a keyboard has Esc). */
export function BackButton({ env, label = 'Back' }: { env: UiEnv; label?: string }) {
  return (
    <button
      type="button"
      class="back-btn"
      onClick={() => {
        uiSound('ui_back');
        env.ui.back();
      }}
    >
      <Icon name="back" />
      {label}
    </button>
  );
}
