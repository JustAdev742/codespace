/** This build's label (vite.config.ts): its commit and when it was built. */
declare const __ISLA_BUILD__: string | undefined;

export const BUILD_LABEL: string = typeof __ISLA_BUILD__ === 'string' ? __ISLA_BUILD__ : 'dev';
