// Whether the web app's engine can use this browser's WebGPU.

/**
 * WebKit: Safari, and every browser on iOS and iPadOS. It offers WebGPU, but rejects the bind
 * groups that the web app's llama.cpp build (wllama 4.1.0) creates: a model fails to load with
 * "GPUBindGroupEntry.resource is required" while its KV cache is cleared (seen in WebKit 26.6 on
 * macOS). The engine therefore leaves WebGPU off there and runs on the processor.
 */
export function isWebKit(userAgent: string): boolean {
  // Chromium-based browsers also say AppleWebKit, and Chrome/ (HeadlessChrome/ included).
  return /AppleWebKit\//.test(userAgent) && !/(?:Chrome|Chromium)\//.test(userAgent);
}

/** usable: the engine may use WebGPU; webkit: offered but unusable (see isWebKit); none: not offered. */
export type WebGpuState = 'usable' | 'webkit' | 'none';

export function webGpuState(nav: { userAgent?: string; gpu?: unknown } | undefined): WebGpuState {
  if (!nav || !('gpu' in nav) || !nav.gpu) return 'none';
  return isWebKit(nav.userAgent ?? '') ? 'webkit' : 'usable';
}
