/**
 * TSL post stack for the optional WebGPURenderer path (Three r180).
 * Classic EffectComposer passes (SSAOPass / UnrealBloomPass / SMAAPass / SSRPass) are WebGL-only.
 */
import { UnsignedByteType, type Camera, type Scene } from 'three';
import {
  PostProcessing,
  type Renderer,
} from 'three/webgpu';
import {
  blendColor,
  colorToDirection,
  directionToColor,
  metalness,
  mrt,
  normalView,
  output,
  pass,
  roughness,
  sample,
  vec2,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import type { Quality } from './logic';

export type WebGpuPostControls = {
  apply(opts: {
    quality: Quality;
    post: boolean;
    aa: boolean;
    ssr: boolean;
    coarse: boolean;
  }): void;
  render(): void;
  setSize(_width: number, _height: number): void;
  /** Parity note surfaced in the graphics menu / docs. */
  gaps: readonly string[];
};

type AoNode = ReturnType<typeof ao>;
type BloomNode = ReturnType<typeof bloom>;
type SsrNode = ReturnType<typeof ssr>;

export function createWebGpuPost(renderer: Renderer, scene: Scene, camera: Camera): WebGpuPostControls {
  const postProcessing = new PostProcessing(renderer);

  const scenePass = pass(scene, camera);
  scenePass.setMRT(mrt({
    output,
    normal: directionToColor(normalView),
    metalrough: vec2(metalness, roughness),
  }));

  const scenePassColor = scenePass.getTextureNode('output');
  const scenePassNormal = scenePass.getTextureNode('normal');
  const scenePassDepth = scenePass.getTextureNode('depth');
  const scenePassMetalRough = scenePass.getTextureNode('metalrough');

  const normalTexture = scenePass.getTexture('normal');
  normalTexture.type = UnsignedByteType;
  const metalRoughTexture = scenePass.getTexture('metalrough');
  metalRoughTexture.type = UnsignedByteType;

  const sceneNormal = sample((uv) => colorToDirection(scenePassNormal.sample(uv)));

  const aoPass: AoNode = ao(scenePassDepth, sceneNormal, camera);
  aoPass.resolutionScale = 0.5;

  const ssrPass: SsrNode = ssr(
    scenePassColor,
    scenePassDepth,
    sceneNormal,
    scenePassMetalRough.r,
    scenePassMetalRough.g,
  );
  ssrPass.maxDistance.value = 0.55;
  ssrPass.opacity.value = 0.38;
  ssrPass.thickness.value = 0.02;
  ssrPass.quality.value = 0.5;

  const bloomPass: BloomNode = bloom(scenePassColor, 0.1, 0.28, 0.82);

  let wantPost = false;
  let wantAa = false;
  let wantSsr = false;
  let wantAo = false;

  function rebuild() {
    // TSL operator nodes are not typed as TextureNode; the runtime graph accepts them.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let colorNode: any = scenePassColor;

    if (wantPost && wantAo) {
      colorNode = aoPass.getTextureNode().mul(colorNode);
    }
    if (wantPost && wantSsr) {
      colorNode = blendColor(colorNode, ssrPass);
    }
    if (wantPost) {
      colorNode = colorNode.add(bloomPass);
    }

    postProcessing.outputNode = wantAa ? smaa(colorNode) : colorNode;
    postProcessing.needsUpdate = true;
  }

  rebuild();

  return {
    gaps: [
      'SSAOPass → GTAONode (not identical kernel/radius semantics)',
      'UnrealBloomPass → BloomNode (TSL; strength/radius/threshold uniforms)',
      'SMAAPass → SMAANode',
      'SSRPass mesh selects → MRT metalness/roughness SSRNode (whole-frame, not paint-only list)',
      'Custom grade ShaderPass and BokehPass are not ported on the WebGPU path yet',
      'CSM is WebGL-only; WebGPU uses the single directional shadow map',
      'world.ts onBeforeCompile triplanar/window GLSL does not run under the WebGPU backend',
    ],
    apply({ quality, post, aa, ssr: ssrOn, coarse }) {
      wantPost = post && !coarse;
      wantAa = aa && !coarse;
      wantAo = wantPost && quality !== 'low';
      wantSsr = wantPost && ssrOn && quality === 'ultra';

      aoPass.radius.value = quality === 'ultra' ? 0.35 : quality === 'high' ? 0.28 : 0.2;
      aoPass.scale.value = quality === 'ultra' ? 1.15 : 1;
      bloomPass.threshold.value = quality === 'ultra' ? 0.74 : 0.82;
      bloomPass.strength.value = !wantPost ? 0 : quality === 'ultra' ? 0.16 : quality === 'high' ? 0.1 : 0.045;
      bloomPass.radius.value = quality === 'ultra' ? 0.38 : 0.28;
      ssrPass.opacity.value = quality === 'ultra' ? 0.38 : 0;

      rebuild();
    },
    render() {
      postProcessing.render();
    },
    setSize() {
      // PassNode tracks the drawing buffer via the renderer; nothing extra to resize.
    },
  };
}
