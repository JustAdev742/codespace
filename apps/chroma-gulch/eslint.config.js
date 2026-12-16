// Lint rules for the whole project: the simulation and shared code run in Node and in the
// browser, the client only in the browser, the server, tools and tests only in Node.
import js from '@eslint/js';
import globals from 'globals';

const rules = {
  ...js.configs.recommended.rules,
  'no-unused-vars': ['error', { args: 'none', varsIgnorePattern: '^_', caughtErrors: 'none' }],
  'no-empty': ['error', { allowEmptyCatch: true }],
  'no-constant-condition': ['error', { checkLoops: false }],
  'no-control-regex': 'off', // names and chat are stripped of control characters on purpose
  'no-inner-declarations': 'off',
  eqeqeq: ['error', 'always', { null: 'ignore' }],
  'no-var': 'error',
  'prefer-const': ['error', { destructuring: 'all' }],
  'no-implicit-globals': 'error',
  'no-shadow-restricted-names': 'error',
  'no-self-compare': 'error',
  'no-unreachable-loop': 'error',
  'no-template-curly-in-string': 'error',
  'no-unmodified-loop-condition': 'error',
  'no-constructor-return': 'error',
  'no-promise-executor-return': 'off',
};

export default [
  { ignores: ['dist/**', 'node_modules/**'] },
  { files: ['src/shared/**/*.js', 'src/sim/**/*.js'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals['shared-node-browser'], performance: 'readonly' } }, rules },
  { files: ['src/client/**/*.js'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.browser } }, rules },
  { files: ['src/server/**/*.js', 'tools/**/*.{js,mjs}', 'tests/**/*.mjs', 'eslint.config.js'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } }, rules },
  // tools that run in a page (the model viewer), or that stand a page up inside Node (the audio check)
  { files: ['tools/model-viewer/**/*.js'], languageOptions: { globals: { ...globals.browser } } },
  { files: ['tools/audio-check.mjs'], languageOptions: { globals: { ...globals.node, window: 'writable', OfflineAudioContext: 'readonly' } } },
  // the profiler and the accessibility walk drive a page: the functions they hand to page.evaluate run in the browser
  { files: ['tools/perf.mjs', 'tools/a11y.mjs'], languageOptions: { globals: { ...globals.node, window: 'readonly', document: 'readonly' } } },
  { files: ['tools/touch.mjs'], languageOptions: { globals: { ...globals.node, window: 'readonly', document: 'readonly', getComputedStyle: 'readonly', innerWidth: 'readonly', innerHeight: 'readonly', requestAnimationFrame: 'readonly' } } },
  // the trailer: the stage, the clock and the shot list run in the page; the capture and the cut drive one
  { files: ['tools/trailer/*.js'], languageOptions: { globals: { ...globals.browser } } },
  { files: ['tools/trailer/*.mjs'], languageOptions: { globals: { ...globals.node, window: 'readonly', document: 'readonly', OfflineAudioContext: 'readonly' } } },
  // the room runs on the server and, for solo play, in the page
  { files: ['src/server/room.js'], languageOptions: { globals: { ...globals['shared-node-browser'], performance: 'readonly', crypto: 'readonly' } } },
];
