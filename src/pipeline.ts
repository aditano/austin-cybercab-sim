import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import {
  describeGpuBoot,
  raceWithTimeout,
  webgpuApiAvailable,
  webgpuEligible,
  WEBGPU_INIT_TIMEOUT_MS,
  type GpuAdapterInfo,
  type RenderBackend,
  type GpuBootResult,
} from './gpu';
import type { Quality, SkyMode } from './logic';
import type { WebGpuPostControls } from './webgpu-post';

export type WebGlPostStack = {
  composer: EffectComposer;
  ssaoPass: SSAOPass | null;
  bloomPass: UnrealBloomPass;
  smaaPass: SMAAPass;
  gradePass: ShaderPass;
  bokehPass: BokehPass;
};

export type RenderPipeline = {
  /** Active draw canvas (may be a fresh node if a failed WebGPU attempt poisoned the original). */
  canvas: HTMLCanvasElement;
  renderer: THREE.WebGLRenderer;
  backend: RenderBackend;
  boot: GpuBootResult;
  softwareGl: boolean;
  lockSoftware: boolean;
  gpuLabel: string;
  /** Classic EffectComposer stack; null on native WebGPU. */
  webglPost: WebGlPostStack | null;
  /** TSL PostProcessing stack; null on WebGL. */
  webgpuPost: WebGpuPostControls | null;
  pmrem: THREE.PMREMGenerator;
};

type BootOptions = {
  canvas: HTMLCanvasElement;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  ios: boolean;
  webgpuRequested: boolean;
  preserveDrawingBuffer: boolean;
  forcedPreset: Quality | null;
  skyMode?: SkyMode;
};

function configureCommon(renderer: THREE.WebGLRenderer, software: boolean) {
  renderer.setPixelRatio(software ? 1 : Math.min(devicePixelRatio, 1.25));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = !software;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.localClippingEnabled = true;
}

function detectSoftwareGl(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || '') : '';
    return /swiftshader|llvmpipe|softpipe|microsoft basic render/i.test(gpu);
  } catch {
    return false;
  }
}

function buildWebGlPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  lockSoftware: boolean,
  skyMode: SkyMode = 'day',
): WebGlPostStack {
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const ssaoPass = lockSoftware ? null : new SSAOPass(scene, camera, innerWidth, innerHeight, 8);
  if (ssaoPass) {
    ssaoPass.kernelRadius = 0.85;
    ssaoPass.minDistance = 0.00001;
    ssaoPass.maxDistance = 0.0005;
    composer.addPass(ssaoPass);
    ssaoPass.enabled = false;
  }
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), lockSoftware ? 0.04 : 0.08, 0.32, 0.96);
  composer.addPass(bloomPass);
  const smaaPass = new SMAAPass();
  smaaPass.enabled = !lockSoftware;
  composer.addPass(smaaPass);
  const gradePass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      uWarm: { value: skyMode === 'evening' ? 1 : 0 },
    },
    vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: `uniform sampler2D tDiffuse;uniform float uWarm;varying vec2 vUv;
      void main(){
        vec3 c=texture2D(tDiffuse,vUv).rgb;
        float l=dot(c,vec3(0.2126,0.7152,0.0722));
        // Slightly richer midtones for Congress stills; evening adds a warm shoulder.
        c=mix(vec3(l),c,mix(1.12,1.18,uWarm));
        float toe=smoothstep(0.0,0.38,l);
        float shoulder=smoothstep(0.55,1.0,l);
        c*=mix(0.58,1.05,toe);
        c=mix(c,c*vec3(1.06,1.01,0.94),shoulder*0.35);
        c=mix(c,c*vec3(1.08,0.98,0.86),uWarm*0.22);
        // Soft vignette keeps the walk/chase eye on the avenue.
        float vig=smoothstep(0.95,0.28,length(vUv-0.5));
        c*=mix(0.92,1.0,vig);
        gl_FragColor=vec4(c,1.0);
      }`,
  });
  gradePass.enabled = false;
  composer.addPass(gradePass);
  const bokehPass = new BokehPass(scene, camera, { focus: 8, aperture: 0.00015, maxblur: 0.006 });
  bokehPass.enabled = false;
  composer.addPass(bokehPass);
  composer.addPass(new OutputPass());
  return { composer, ssaoPass, bloomPass, smaaPass, gradePass, bokehPass };
}

type WebGpuRendererLike = {
  init: () => Promise<void>;
  dispose: () => void;
  backend: { isWebGPUBackend?: boolean; adapter?: GPUAdapter | null };
};

function readAdapterInfo(backend: WebGpuRendererLike['backend']): GpuAdapterInfo | null {
  try {
    const raw = backend.adapter as {
      info?: { vendor?: string; architecture?: string; device?: string; description?: string };
      requestAdapterInfo?: () => Promise<{ vendor?: string; architecture?: string; device?: string; description?: string }>;
    } | null | undefined;
    // Probe path is sync-friendly when `adapter.info` exists; async path handled by caller.
    const info = raw?.info ?? null;
    if (!info) return null;
    return {
      vendor: info.vendor || '',
      architecture: info.architecture || '',
      device: info.device || '',
      description: info.description || '',
    };
  } catch {
    return null;
  }
}

async function readAdapterInfoAsync(backend: WebGpuRendererLike['backend']): Promise<GpuAdapterInfo | null> {
  const sync = readAdapterInfo(backend);
  if (sync) return sync;
  try {
    const raw = backend.adapter as {
      requestAdapterInfo?: () => Promise<{ vendor?: string; architecture?: string; device?: string; description?: string }>;
    } | null | undefined;
    const info = raw?.requestAdapterInfo ? await raw.requestAdapterInfo() : null;
    if (!info) return null;
    return {
      vendor: info.vendor || '',
      architecture: info.architecture || '',
      device: info.device || '',
      description: info.description || '',
    };
  } catch {
    return null;
  }
}

function replaceSceneCanvas(old: HTMLCanvasElement): HTMLCanvasElement {
  const next = document.createElement('canvas');
  next.id = old.id || 'scene';
  if (old.className) next.className = old.className;
  old.replaceWith(next);
  return next;
}

type WebGpuTryResult =
  | { status: 'ready'; renderer: THREE.WebGLRenderer; adapter: GpuAdapterInfo | null }
  | { status: 'skip' }
  | { status: 'poisoned' };

async function tryWebGpu(opts: BootOptions): Promise<WebGpuTryResult> {
  if (!webgpuEligible({
    requested: opts.webgpuRequested,
    apiAvailable: webgpuApiAvailable(),
  })) {
    return { status: 'skip' };
  }

  let probe: WebGpuRendererLike | null = null;
  let gpuRenderer: WebGpuRendererLike | null = null;
  let touchedAppCanvas = false;
  try {
    const { WebGPURenderer } = await import('three/webgpu');
    const power = opts.ios ? {} : { powerPreference: 'high-performance' as const };

    // Probe on a detached canvas. WebGPURenderer often falls back to its internal WebGL2
    // backend when no adapter exists (SwiftShader / soft GPU). Disposing that fallback on
    // the *app* canvas poisons WebGL (`Context Lost` / null precision) and freezes boot.
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = 1;
    probeCanvas.height = 1;
    probe = new WebGPURenderer({
      canvas: probeCanvas,
      antialias: false,
      ...power,
    }) as unknown as WebGpuRendererLike;
    await raceWithTimeout(probe.init(), WEBGPU_INIT_TIMEOUT_MS, 'WebGPURenderer.init');
    if (!probe.backend.isWebGPUBackend) {
      probe.dispose();
      probe = null;
      return { status: 'skip' };
    }
    const adapter = await readAdapterInfoAsync(probe.backend);
    probe.dispose();
    probe = null;

    // Native WebGPU confirmed — only now bind the visible #scene canvas.
    touchedAppCanvas = true;
    gpuRenderer = new WebGPURenderer({
      canvas: opts.canvas,
      antialias: false,
      ...power,
      // preserveDrawingBuffer is WebGL-only; still harnesses stay on the WebGL path in CI.
    }) as unknown as WebGpuRendererLike;
    await raceWithTimeout(gpuRenderer.init(), WEBGPU_INIT_TIMEOUT_MS, 'WebGPURenderer.init');
    if (!gpuRenderer.backend.isWebGPUBackend) {
      gpuRenderer.dispose();
      gpuRenderer = null;
      return { status: 'poisoned' };
    }

    // WebGPURenderer shares Scene/Material identity with `three` and exposes the same
    // sizing / shadow / tone-mapping surface the rest of the app already uses.
    return {
      status: 'ready',
      renderer: gpuRenderer as unknown as THREE.WebGLRenderer,
      adapter,
    };
  } catch (error) {
    console.warn('WebGPU init failed; falling back to WebGL.', error);
    try { probe?.dispose(); } catch { /* already dead */ }
    try { gpuRenderer?.dispose(); } catch { /* already dead */ }
    return { status: touchedAppCanvas ? 'poisoned' : 'skip' };
  }
}

export async function createRenderPipeline(opts: BootOptions): Promise<RenderPipeline> {
  let canvas = opts.canvas;
  const webgpu = await tryWebGpu({ ...opts, canvas });
  if (webgpu.status === 'ready') {
    const renderer = webgpu.renderer;
    configureCommon(renderer, false);
    const boot: GpuBootResult = {
      backend: 'webgpu',
      webgpuNative: true,
      adapter: webgpu.adapter,
      reason: 'Native WebGPU backend',
    };
    const { createWebGpuPost } = await import('./webgpu-post');
    const webgpuPost = createWebGpuPost(renderer as unknown as import('three/webgpu').Renderer, opts.scene, opts.camera);
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    return {
      canvas,
      renderer,
      backend: 'webgpu',
      boot,
      softwareGl: false,
      lockSoftware: false,
      gpuLabel: describeGpuBoot(boot),
      webglPost: null,
      webgpuPost,
      pmrem,
    };
  }

  if (webgpu.status === 'poisoned') {
    canvas = replaceSceneCanvas(canvas);
  }

  const renderer = new THREE.WebGLRenderer({
    canvas,
    // SMAA handles AA on Medium+; MSAA here would pay twice for the same edge work.
    antialias: false,
    powerPreference: opts.ios ? 'default' : 'high-performance',
    // The paused harness reads the canvas after a still frame. Live playback leaves the buffer disposable.
    preserveDrawingBuffer: opts.preserveDrawingBuffer,
  });
  const softwareGl = detectSoftwareGl(renderer);
  const lockSoftware = softwareGl && !opts.forcedPreset;
  configureCommon(renderer, lockSoftware);
  const boot: GpuBootResult = {
    backend: 'webgl',
    webgpuNative: false,
    adapter: null,
    reason: opts.webgpuRequested
      ? (webgpuApiAvailable()
        ? 'WebGPU init failed or non-native backend — WebGL 2'
        : 'WebGPU API missing — WebGL 2')
      : 'WebGL 2 (WebGPU forced off)',
  };
  const webglPost = buildWebGlPost(renderer, opts.scene, opts.camera, lockSoftware, opts.skyMode ?? 'day');
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  return {
    canvas,
    renderer,
    backend: 'webgl',
    boot,
    softwareGl,
    lockSoftware,
    gpuLabel: describeGpuBoot(boot),
    webglPost,
    webgpuPost: null,
    pmrem,
  };
}
