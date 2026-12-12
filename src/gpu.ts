import type { Quality } from './logic';

export type RenderBackend = 'webgl' | 'webgpu';

export type GpuAdapterInfo = {
  vendor: string;
  architecture: string;
  device: string;
  description: string;
};

export type GpuBootResult = {
  backend: RenderBackend;
  /** True when the active WebGPURenderer is on a real WebGPU device (not its WebGL2 fallback). */
  webgpuNative: boolean;
  adapter: GpuAdapterInfo | null;
  reason: string;
};

/** Browser advertises WebGPU (`navigator.gpu`). */
export function webgpuApiAvailable(nav: { gpu?: unknown } = typeof navigator === 'undefined' ? {} : navigator): boolean {
  return typeof nav.gpu === 'object' && nav.gpu !== null;
}

/**
 * Auto-request WebGPU whenever the API is present and the user has not forced it off.
 * No quality-tier, coarse-pointer, or software-GL gates — any device may try WebGPU.
 * Init failure still falls back to WebGL in the pipeline.
 */
export function webgpuEligible(flags: {
  requested: boolean;
  apiAvailable: boolean;
  /** @deprecated Ignored — kept optional so older call sites type-check during refactors. */
  coarse?: boolean;
  /** @deprecated Ignored. */
  software?: boolean;
  /** @deprecated Ignored. */
  quality?: Quality;
}): boolean {
  return flags.requested && flags.apiAvailable;
}

/**
 * Resolve whether WebGPU should be requested at boot.
 * URL wins; absent URL → stored `false` forces WebGL; missing store defaults to on (auto).
 */
export function resolveWebgpuRequest(query: boolean | null, stored: boolean | undefined): boolean {
  if (query !== null) return query;
  return stored !== false;
}

export function describeGpuBoot(result: GpuBootResult): string {
  if (result.backend === 'webgpu' && result.webgpuNative) {
    const tip = result.adapter?.description || result.adapter?.device || 'adapter';
    return `WebGPU · ${tip}`;
  }
  return result.reason;
}
