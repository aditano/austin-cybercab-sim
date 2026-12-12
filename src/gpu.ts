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
 * Desktop High/Ultra may request WebGPU. Touch, software GL, and Low/Medium stay on WebGL.
 * Query `?webgpu=1` / stored opt-in must also be set — never the default.
 */
export function webgpuEligible(flags: {
  requested: boolean;
  coarse: boolean;
  software: boolean;
  quality: Quality;
  apiAvailable: boolean;
}): boolean {
  if (!flags.requested) return false;
  if (!flags.apiAvailable) return false;
  if (flags.coarse || flags.software) return false;
  return flags.quality === 'high' || flags.quality === 'ultra';
}

export function describeGpuBoot(result: GpuBootResult): string {
  if (result.backend === 'webgpu' && result.webgpuNative) {
    const tip = result.adapter?.description || result.adapter?.device || 'adapter';
    return `WebGPU · ${tip}`;
  }
  return result.reason;
}
