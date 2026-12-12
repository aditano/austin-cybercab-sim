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
  webgpuApiAvailable,
  webgpuEligible,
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
  coarsePointer: boolean;
  quality: Quality;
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

async function tryWebGpu(
  opts: BootOptions,
): Promise<{ renderer: THREE.WebGLRenderer; adapter: GpuAdapterInfo | null } | null> {
  if (!webgpuEligible({
    requested: opts.webgpuRequested,
    coarse: opts.coarsePointer,
    software: false,
    quality: opts.quality,
    apiAvailable: webgpuApiAvailable(),
  })) {
    return null;
  }

  try {
    const { WebGPURenderer } = await import('three/webgpu');
    const gpuRenderer = new WebGPURenderer({
      canvas: opts.canvas,
      antialias: false,
      // WebGPU only accepts 'low-power' | 'high-performance'; iOS keeps the browser default.
      ...(opts.ios ? {} : { powerPreference: 'high-performance' as const }),
      // preserveDrawingBuffer is WebGL-only; still harnesses stay on the WebGL path in CI.
    });
    await gpuRenderer.init();
    const backend = gpuRenderer.backend as { isWebGPUBackend?: boolean; adapter?: GPUAdapter | null };
    if (!backend.isWebGPUBackend) {
      gpuRenderer.dispose();
      return null;
    }

    let adapter: GpuAdapterInfo | null = null;
    try {
      const raw = backend.adapter as {
        info?: { vendor?: string; architecture?: string; device?: string; description?: string };
        requestAdapterInfo?: () => Promise<{ vendor?: string; architecture?: string; device?: string; description?: string }>;
      } | null | undefined;
      const info = raw?.info ?? (raw?.requestAdapterInfo ? await raw.requestAdapterInfo() : null);
      if (info) {
        adapter = {
          vendor: info.vendor || '',
          architecture: info.architecture || '',
          device: info.device || '',
          description: info.description || '',
        };
      }
    } catch {
      adapter = null;
    }

    // WebGPURenderer shares Scene/Material identity with `three` and exposes the same
    // sizing / shadow / tone-mapping surface the rest of the app already uses.
    return { renderer: gpuRenderer as unknown as THREE.WebGLRenderer, adapter };
  } catch (error) {
    console.warn('WebGPU init failed; falling back to WebGL.', error);
    return null;
  }
}

export async function createRenderPipeline(opts: BootOptions): Promise<RenderPipeline> {
  const webgpu = await tryWebGpu(opts);
  if (webgpu) {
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

  const renderer = new THREE.WebGLRenderer({
    canvas: opts.canvas,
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
        ? 'WebGPU unavailable or not eligible — WebGL 2'
        : 'WebGPU API missing — WebGL 2')
      : 'WebGL 2 (default)',
  };
  const webglPost = buildWebGlPost(renderer, opts.scene, opts.camera, lockSoftware, opts.skyMode ?? 'day');
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  return {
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
