import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CAPITOL, ROAD_Y } from './geo';
import type { StreetAssets, PropKind } from './assets';
import { kindFromIndex } from './assets';
import { streetBudget, type Quality } from './logic';

type OakLod = 'high' | 'mid' | 'impostor';
type OakTemplate = { bark: THREE.BufferGeometry; leaves: THREE.BufferGeometry };

type Feature = { id?:number; name?:string; kind?:string; height?:number; levels?:number; lanes?:number; coordinates:number[][] };
type MapData = { roads:Feature[]; buildings:Feature[]; water:Feature[] };
const point = (p:number[]) => new THREE.Vector2((p[0]+97.745)*96100,-(p[1]-30.264)*111320);
const seeded = (n:number) => { let x=Math.sin(n*127.1+311.7)*43758.5453123; return x-Math.floor(x); };

let mapDataPromise: Promise<MapData> | null = null;

export function loadMapData(): Promise<MapData> {
  if (!mapDataPromise) {
    mapDataPromise = fetch(`${import.meta.env.BASE_URL}data/austin.json`).then((response) => {
      if (!response.ok) throw new Error('Map unavailable');
      return response.json() as Promise<MapData>;
    });
  }
  return mapDataPromise;
}

type StreetSpot = { kind: PropKind | 'park'; x: number; z: number; yaw: number; seed: number };

export function createWorld(scene:THREE.Scene, onStatus?: (text: string) => void): {
  update(dt:number):void;
  ready: Promise<void>;
  city: THREE.Group;
  dress(assets: StreetAssets, quality: Quality, eye?: { x: number; z: number }): THREE.Object3D[];
  setRoadFidelity(quality: Quality): void;
} {
  const root=new THREE.Group(); root.name='Austin · geographic city'; scene.add(root);
  const city=new THREE.Group(); root.add(city);
  const loading = new THREE.LoadingManager();
  const textureReady = new Promise<void>((resolve) => { loading.onLoad = () => resolve(); });
  const texLoader = new THREE.TextureLoader(loading);
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  function mapTexture(file:string, srgb:boolean) {
    const texture=texLoader.load(`${import.meta.env.BASE_URL}textures/${file}`);
    texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
    texture.anisotropy=coarse ? 2 : 8;
    texture.colorSpace=srgb?THREE.SRGBColorSpace:THREE.NoColorSpace;
    return texture;
  }
  const asphaltDiff=mapTexture('asphalt_diff.jpg',true),asphaltNor=mapTexture('asphalt_nor.jpg',false),asphaltRough=mapTexture('asphalt_rough.jpg',false);
  const wallDiff=mapTexture('wall_diff.jpg',true),wallNor=mapTexture('wall_nor.jpg',false),wallRough=mapTexture('wall_rough.jpg',false);
  const concreteDiff=mapTexture('concrete_diff.jpg',true),concreteNor=mapTexture('concrete_nor.jpg',false),concreteRough=mapTexture('concrete_rough.jpg',false);
  const barkDiff=mapTexture('bark_diff.jpg',true),barkNor=mapTexture('bark_nor.jpg',false);
  // World-space triplanar sampling so instanced road boxes and extruded walls share one texel size.
  function texturedMaterial(color:number,diffuse:THREE.Texture,normal:THREE.Texture,rough:THREE.Texture,scale:number,roughness:number,physical=false) {
    const material=physical
      ? new THREE.MeshPhysicalMaterial({color,map:diffuse,normalMap:normal,roughnessMap:rough,roughness,metalness:.04,envMapIntensity:.42,clearcoat:.06,clearcoatRoughness:.4})
      : new THREE.MeshStandardMaterial({color,map:diffuse,normalMap:normal,roughnessMap:rough,roughness,metalness:.02,envMapIntensity:.35});
    const scaleLit=scale.toFixed(4);
    material.normalScale=new THREE.Vector2(physical?0.85:0.55,physical?0.85:0.55);
    material.onBeforeCompile=shader=>{
      shader.vertexShader='varying vec3 vSurfacePosition;\n'+shader.vertexShader;
      shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
        vec4 surfacePosition=vec4(transformed,1.0);
        #ifdef USE_INSTANCING
          surfacePosition=instanceMatrix*surfacePosition;
        #endif
        vSurfacePosition=(modelMatrix*surfacePosition).xyz;`);
      shader.fragmentShader='varying vec3 vSurfacePosition;\n'+shader.fragmentShader;
      shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`#ifdef USE_MAP
        vec3 triBlend=pow(abs(normalize(cross(dFdx(vSurfacePosition),dFdy(vSurfacePosition)))),vec3(4.0));
        triBlend/=triBlend.x+triBlend.y+triBlend.z;
        vec2 uvX=vSurfacePosition.zy*${scaleLit};
        vec2 uvY=vSurfacePosition.xz*${scaleLit};
        vec2 uvZ=vSurfacePosition.xy*${scaleLit};
        diffuseColor*=texture2D(map,uvX)*triBlend.x+texture2D(map,uvY)*triBlend.y+texture2D(map,uvZ)*triBlend.z;
        #endif`);
      shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',`float roughnessFactor=roughness;
        #ifdef USE_ROUGHNESSMAP
          vec3 roughBlend=pow(abs(normalize(cross(dFdx(vSurfacePosition),dFdy(vSurfacePosition)))),vec3(4.0));
          roughBlend/=roughBlend.x+roughBlend.y+roughBlend.z;
          roughnessFactor*=texture2D(roughnessMap,vSurfacePosition.zy*${scaleLit}).g*roughBlend.x
            +texture2D(roughnessMap,vSurfacePosition.xz*${scaleLit}).g*roughBlend.y
            +texture2D(roughnessMap,vSurfacePosition.xy*${scaleLit}).g*roughBlend.z;
        #endif`);
      shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',`#ifdef USE_NORMALMAP
        vec3 normalBlend=pow(abs(normalize(cross(dFdx(vSurfacePosition),dFdy(vSurfacePosition)))),vec3(4.0));
        normalBlend/=normalBlend.x+normalBlend.y+normalBlend.z;
        vec3 tx=texture2D(normalMap,vSurfacePosition.zy*${scaleLit}).xyz*2.0-1.0;
        vec3 ty=texture2D(normalMap,vSurfacePosition.xz*${scaleLit}).xyz*2.0-1.0;
        vec3 tz=texture2D(normalMap,vSurfacePosition.xy*${scaleLit}).xyz*2.0-1.0;
        vec3 mapped=normalize(vec3(tx.z,tx.y,tx.x)*normalBlend.x+vec3(ty.x,ty.z,ty.y)*normalBlend.y+vec3(tz.x,tz.y,tz.z)*normalBlend.z);
        normal=normalize(mix(normal,mapped,.72));
        #endif`);
    };
    material.customProgramCacheKey=()=>`world-pbr-${scaleLit}-${physical?1:0}`;
    return material;
  }
  const asphalt=texturedMaterial(0x8d9296,asphaltDiff,asphaltNor,asphaltRough,.42,0.34,true);
  (asphalt as THREE.MeshPhysicalMaterial).metalness=0.28;
  (asphalt as THREE.MeshPhysicalMaterial).envMapIntensity=1.45;
  (asphalt as THREE.MeshPhysicalMaterial).clearcoat=0.35;
  (asphalt as THREE.MeshPhysicalMaterial).clearcoatRoughness=0.22;
  // Lit roughness / oil-sheen variation so the road is not a flat grey slab.
  {
    const asphaltMat = asphalt as THREE.MeshPhysicalMaterial;
    const priorCompile = asphaltMat.onBeforeCompile;
    asphaltMat.onBeforeCompile = (shader, rendererArg) => {
      priorCompile.call(asphaltMat, shader, rendererArg);
      // texturedMaterial already replaced <roughnessmap_fragment>; append wear after that block.
      const marker = '+texture2D(roughnessMap,vSurfacePosition.xy*0.4200).g*roughBlend.z;\n        #endif';
      if (shader.fragmentShader.includes(marker)) {
        shader.fragmentShader = shader.fragmentShader.replace(marker, `${marker}
        {
          vec2 wearUv = vSurfacePosition.xz * 0.085;
          float n1 = fract(sin(dot(floor(wearUv * 18.0), vec2(127.1, 311.7))) * 43758.5453);
          float n2 = fract(sin(dot(wearUv * 3.1, vec2(269.5, 183.3))) * 43758.5453);
          float tar = smoothstep(0.72, 0.92, n1) * 0.55;
          float polish = smoothstep(0.55, 0.9, n2) * (1.0 - tar);
          roughnessFactor = clamp(roughnessFactor * (1.0 - polish * 0.38 + tar * 0.22), 0.08, 1.0);
          diffuseColor.rgb *= 1.0 - tar * 0.12;
        }`);
      }
    };
    const priorKey = asphaltMat.customProgramCacheKey.bind(asphaltMat);
    asphaltMat.customProgramCacheKey = () => `${priorKey()}|road-wear`;
  }
  const pavement=texturedMaterial(0xffffff,concreteDiff,concreteNor,concreteRough,.55,.96);
  const curb=texturedMaterial(0xd7d2c8,concreteDiff,concreteNor,concreteRough,.7,.9);
  const metal=new THREE.MeshStandardMaterial({color:0x3a4244,metalness:.82,roughness:.28,envMapIntensity:1.05});
  const stripe=new THREE.MeshStandardMaterial({color:0xb7ad98,roughness:0.88,metalness:0,envMapIntensity:0.04});
  // Worn lane paint / gold centerline with a faint clearcoat sheen (still lit, not unlit boxes).
  const lane=new THREE.MeshPhysicalMaterial({
    color:0x8a7f6c, roughness:0.58, metalness:0.06, envMapIntensity:0.55,
    clearcoat:0.35, clearcoatRoughness:0.42,
  });
  const gold=new THREE.MeshPhysicalMaterial({
    color:0x9a8452, roughness:0.5, metalness:0.08, envMapIntensity:0.6,
    clearcoat:0.45, clearcoatRoughness:0.38,
  });
  const wearPatch=new THREE.MeshPhysicalMaterial({
    map:asphaltDiff, normalMap:asphaltNor, roughnessMap:asphaltRough,
    color:0x6e7378, roughness:0.62, metalness:0.22, envMapIntensity:1.2,
    clearcoat:0.28, clearcoatRoughness:0.3,
    polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-1,
  });
  wearPatch.normalScale=new THREE.Vector2(0.7, 0.7);
  const lawn=new THREE.MeshStandardMaterial({color:0x3c552d,roughness:.94});
  const benchWood=new THREE.MeshStandardMaterial({map:barkDiff,color:0xc4b2a2,roughness:.88});
  const trunkMat=new THREE.MeshStandardMaterial({map:barkDiff,normalMap:barkNor,color:0xffffff,roughness:.86,normalScale:new THREE.Vector2(.8,.8)});
  const leafMap=mapTexture('leaves_diff.jpg',true);
  const leafAlpha=mapTexture('leaves_alpha.png',false);
  leafMap.wrapS=leafMap.wrapT=THREE.ClampToEdgeWrapping;
  leafAlpha.wrapS=leafAlpha.wrapT=THREE.ClampToEdgeWrapping;
  // The atlas is yellow-green. This multiplier is darker than the raw atlas so the lit cards land near rgb(60,85,45).
  const oakWind = { value: 0 };
  const oakLeafMat=new THREE.MeshStandardMaterial({
    map:leafMap, alphaMap:leafAlpha, alphaTest:0.42,
    color:new THREE.Color(0.32, 0.4, 0.34),
    roughness:0.92, metalness:0, side:THREE.DoubleSide, envMapIntensity:0.08,
  });
  let oakWindEnabled = false;
  oakLeafMat.onBeforeCompile = (shader) => {
    shader.uniforms.oakWind = oakWind;
    shader.vertexShader = 'uniform float oakWind;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      if (oakWind > 0.001) {
        float h = max(transformed.y - 2.4, 0.0);
        float sway = oakWind * h * 0.035;
        transformed.x += sin(oakWind * 1.7 + transformed.y * 0.55 + transformed.z * 0.2) * sway;
        transformed.z += cos(oakWind * 1.3 + transformed.y * 0.4) * sway * 0.65;
      }`,
    );
  };
  oakLeafMat.customProgramCacheKey = () => (oakWindEnabled ? 'oak-wind' : 'oak-still');
  const waterMaterial=new THREE.MeshPhysicalMaterial({color:0x2a656c,metalness:0.55,roughness:0.08,transparent:true,opacity:0.92,envMapIntensity:1.7,clearcoat:1,clearcoatRoughness:.12});
  function pbrMap(file:string, srgb:boolean) {
    const texture=texLoader.load(`${import.meta.env.BASE_URL}textures/facades/${file}`);
    texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
    texture.anisotropy=coarse?2:8;
    texture.generateMipmaps=true;
    texture.minFilter=THREE.LinearMipmapLinearFilter;
    texture.magFilter=THREE.LinearFilter;
    texture.colorSpace=srgb?THREE.SRGBColorSpace:THREE.NoColorSpace;
    return texture;
  }
  const stoneColor=pbrMap('stone-color.jpg',true), stoneNor=pbrMap('stone-normal.jpg',false), stoneRough=pbrMap('stone-rough.jpg',false);
  const brickColor=pbrMap('brick-color.jpg',true), brickNor=pbrMap('brick-normal.jpg',false), brickRough=pbrMap('brick-rough.jpg',false);
  const plasterColor=pbrMap('plaster-color.jpg',true), plasterNor=pbrMap('plaster-normal.jpg',false), plasterRough=pbrMap('plaster-rough.jpg',false);
  const roofMap=pbrMap('roof.jpg',true);
  type WallMaps = { color: THREE.Texture; normal: THREE.Texture; rough: THREE.Texture; scaleU: number; scaleV: number; bay: number; floorH: number; curtain: boolean };
  const wallSets: WallMaps[] = [
    { color: stoneColor, normal: stoneNor, rough: stoneRough, scaleU: 0.36, scaleV: 0.72, bay: 2.7, floorH: 3.35, curtain: false },
    { color: brickColor, normal: brickNor, rough: brickRough, scaleU: 1.05, scaleV: 1.05, bay: 2.25, floorH: 3.15, curtain: false },
    { color: plasterColor, normal: plasterNor, rough: plasterRough, scaleU: 0.48, scaleV: 0.48, bay: 3.05, floorH: 3.5, curtain: false },
    { color: stoneColor, normal: stoneNor, rough: stoneRough, scaleU: 0.34, scaleV: 0.68, bay: 1.85, floorH: 3.6, curtain: true },
    { color: plasterColor, normal: plasterNor, rough: plasterRough, scaleU: 0.32, scaleV: 0.32, bay: 2.05, floorH: 3.8, curtain: true },
  ];
  // Punched windows on a PBR wall. Dark texels are not recolored, so the facade cannot turn into a blue/beige checker.
  function makeFacade(index:number) {
    const set=wallSets[index%wallSets.length];
    const material=new THREE.MeshStandardMaterial({
      map:set.color, normalMap:set.normal, roughnessMap:set.rough,
      color:set.curtain?0xd5ddd8:0xffffff, roughness:set.curtain?0.55:0.86, metalness:set.curtain?0.18:0.02, envMapIntensity:0.9,
    });
    material.normalScale=new THREE.Vector2(set.curtain?0.35:0.85, set.curtain?0.35:0.85);
    const key=`wall-${index}-${set.scaleU}-${set.bay}-${set.curtain?1:0}`;
    material.onBeforeCompile=shader=>{
      shader.uniforms.roofMap={value:roofMap};
      shader.vertexShader='varying vec3 vSurfacePosition;\n'+shader.vertexShader;
      shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
        vec4 surfacePosition=vec4(transformed,1.0);
        #ifdef USE_INSTANCING
          surfacePosition=instanceMatrix*surfacePosition;
        #endif
        vSurfacePosition=(modelMatrix*surfacePosition).xyz;`);
      shader.fragmentShader='uniform sampler2D roofMap;\nvarying vec3 vSurfacePosition;\n'+shader.fragmentShader;
      const sample=`
        vec3 geomN=normalize(cross(dFdx(vSurfacePosition),dFdy(vSurfacePosition)));
        float roof=smoothstep(0.5,0.82,abs(geomN.y));
        float xWall=step(abs(geomN.z),abs(geomN.x));
        float along=mix(vSurfacePosition.x,vSurfacePosition.z,xWall);
        float up=vSurfacePosition.y;
        vec2 wallUv=vec2(along*${set.scaleU.toFixed(4)}, up*${set.scaleV.toFixed(4)});
        vec3 brick=texture2D(map,wallUv).rgb;
        brick=clamp((brick-0.42)*1.45+0.42,0.0,1.0);
        float brickRough=texture2D(roughnessMap,wallUv).g;
        vec3 nTex=texture2D(normalMap,wallUv).xyz*2.0-1.0;
        vec3 upRef=abs(geomN.y)>0.85?vec3(1.0,0.0,0.0):vec3(0.0,1.0,0.0);
        vec3 tangent=normalize(cross(upRef,geomN));
        vec3 bitangent=cross(geomN,tangent);
        vec3 mappedN=normalize(tangent*nTex.x+bitangent*nTex.y+geomN*nTex.z);
        float bay=${set.bay.toFixed(3)};
        float floorH=${set.floorH.toFixed(3)};
        float row=floor(up/floorH);
        float jitter=fract(sin((row+${index}.0)*17.13)*43.758)*0.55;
        float fx=fract((along+${(index*1.37).toFixed(3)}+jitter)/bay);
        float fy=fract(up/floorH);
        float pier=smoothstep(0.0,${set.curtain?'0.32':'0.12'},fx)*smoothstep(0.0,${set.curtain?'0.32':'0.12'},1.0-fx);
        float sill=smoothstep(${set.curtain?'0.04':'0.18'},${set.curtain?'0.46':'0.30'},fy)*smoothstep(${set.curtain?'0.08':'0.16'},${set.curtain?'0.40':'0.28'},1.0-fy);
        float punched=pier*sill;
        float shopFx=fract(along/3.35);
        float shopPier=smoothstep(0.04,0.1,shopFx)*smoothstep(0.04,0.1,1.0-shopFx);
        float shop=shopPier*smoothstep(0.25,0.55,up)*(1.0-smoothstep(3.15,3.55,up));
        float glassMix=${set.curtain?'mix(shop,pier*sill,step(4.0,up))':'mix(shop,punched,step(3.7,up))'};
        glassMix*=(1.0-roof);
        vec3 viewDir=normalize(cameraPosition-vSurfacePosition);
        float fres=pow(1.0-clamp(abs(dot(normalize(mappedN),viewDir)),0.0,1.0),2.2);
        vec3 glassCol=mix(vec3(0.035,0.045,0.05),vec3(0.62,0.68,0.7),fres*0.62);
        float pane=floor(along/bay)+floor(up/floorH)*13.0;
        float warm=step(0.82,fract(sin(pane*12.9898)*43758.5453));
        glassCol=mix(glassCol,vec3(0.62,0.36,0.16),warm*0.28*step(4.2,up));
        vec3 roofCol=texture2D(roofMap,vSurfacePosition.xz*0.09).rgb;
        vec3 albedo=mix(mix(brick,glassCol,glassMix),roofCol,roof);
        diffuseColor=vec4(albedo,1.0);
        roughnessFactor=mix(roughness*brickRough,0.045,glassMix);
        roughnessFactor=mix(roughnessFactor,0.78,roof);
        normal=normalize(mix(normal,mappedN,0.8*(1.0-glassMix)*(1.0-roof)));
      `;
      shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>','');
      shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>','float roughnessFactor=roughness;');
      shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>', sample);
    };
    material.customProgramCacheKey=()=>key;
    return material;
  }
  const facadeMaterials=wallSets.map((_,index)=>makeFacade(index));
  function mullionMap(tint:string) {
    const canvas=document.createElement('canvas'); canvas.width=256; canvas.height=512;
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle=tint; ctx.fillRect(0,0,256,512);
    ctx.strokeStyle='rgba(18,22,26,0.88)'; ctx.lineWidth=5;
    for(let x=0;x<=256;x+=16){ ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,512); ctx.stroke(); }
    for(let y=0;y<=512;y+=28){ ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(256,y); ctx.stroke(); }
    const texture=new THREE.CanvasTexture(canvas);
    texture.colorSpace=THREE.SRGBColorSpace;
    texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
    texture.anisotropy=coarse?4:8;
    return texture;
  }
  function glassWall(tint:string, color:number) {
    return new THREE.MeshPhysicalMaterial({
      map:mullionMap(tint), color, metalness:0.78, roughness:0.07,
      clearcoat:1, clearcoatRoughness:0.1, envMapIntensity:1.75,
    });
  }
  const glassWalls=[glassWall('#c9d4d8',0xffffff), glassWall('#b7c6c2',0xf2f6f4), glassWall('#d9d4cc',0xf7f4ef)];
  const manholeCanvas=document.createElement('canvas');manholeCanvas.width=manholeCanvas.height=128;
  const manholeCtx=manholeCanvas.getContext('2d')!;
  // Sample asphalt greys so the lid reads as cast iron on asphalt, not a flat black disc.
  const asphaltGrad=manholeCtx.createRadialGradient(64,64,8,64,64,62);
  asphaltGrad.addColorStop(0,'#4a5054'); asphaltGrad.addColorStop(0.55,'#3a4044'); asphaltGrad.addColorStop(1,'#2c3236');
  manholeCtx.fillStyle=asphaltGrad;manholeCtx.beginPath();manholeCtx.arc(64,64,60,0,Math.PI*2);manholeCtx.fill();
  manholeCtx.strokeStyle='#8b9296';manholeCtx.lineWidth=5;manholeCtx.stroke();
  manholeCtx.strokeStyle='#1c2124';manholeCtx.lineWidth=2;
  for(let ring=0;ring<5;ring++){manholeCtx.beginPath();manholeCtx.arc(64,64,16+ring*8,0,Math.PI*2);manholeCtx.stroke();}
  for(let i=0;i<16;i++){
    const a=(i/16)*Math.PI*2;
    manholeCtx.beginPath();manholeCtx.moveTo(64+Math.cos(a)*18,64+Math.sin(a)*18);
    manholeCtx.lineTo(64+Math.cos(a)*52,64+Math.sin(a)*52);manholeCtx.stroke();
  }
  const manholeTex=new THREE.CanvasTexture(manholeCanvas);manholeTex.colorSpace=THREE.SRGBColorSpace;
  const manholeMat=new THREE.MeshStandardMaterial({
    map:manholeTex, roughness:0.42, metalness:0.72, envMapIntensity:1.05,
    polygonOffset:true, polygonOffsetFactor:-2, polygonOffsetUnits:-2,
  });
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(12000,12000),new THREE.MeshStandardMaterial({color:0x7d8270,roughness:1})); ground.rotation.x=-Math.PI/2; ground.position.y=-0.02; ground.receiveShadow=true; root.add(ground);
  const boxGeometry=new THREE.BoxGeometry(1,1,1);
  function box(parent:THREE.Object3D,x:number,y:number,z:number,w:number,h:number,d:number,material:THREE.Material,rotation=0) {
    const m=new THREE.Mesh(boxGeometry,material); m.position.set(x,y,z);m.scale.set(w,h,d);m.rotation.y=rotation;m.castShadow=true;m.receiveShadow=true; parent.add(m);return m;
  }
  function strip(parent:THREE.Object3D,a:THREE.Vector2,b:THREE.Vector2,width:number,y:number,mat:THREE.Material,height=0.12) {
    const dx=b.x-a.x,dz=b.y-a.y;return box(parent,(a.x+b.x)/2,y,(a.y+b.y)/2,width,height,Math.hypot(dx,dz),mat,Math.atan2(dx,dz));
  }
  function polygon(parent:THREE.Object3D,coords:number[][],height:number,material:THREE.Material,base=0) {
    if(coords.length<3)return;
    const pts=coords.map(point);const shape=new THREE.Shape(pts.map(p=>new THREE.Vector2(p.x,-p.y)));
    const geo=new THREE.ExtrudeGeometry(shape,{depth:height,bevelEnabled:false});geo.rotateX(-Math.PI/2);
    const m=new THREE.Mesh(geo,material);m.position.y=base;m.castShadow=height>1;m.receiveShadow=true;parent.add(m);return {m,pts};
  }
  function centroidOf(pts:THREE.Vector2[]) {
    const c=new THREE.Vector2();
    for(const p of pts) c.add(p);
    return c.multiplyScalar(1/Math.max(1,pts.length));
  }
  function insetPts(pts:THREE.Vector2[], t:number) {
    const c=centroidOf(pts);
    return pts.map(p=>c.clone().lerp(p, 1-t));
  }
  function extrude(parent:THREE.Object3D, pts:THREE.Vector2[], height:number, material:THREE.Material, base:number) {
    if(pts.length<3||height<0.35) return;
    const shape=new THREE.Shape(pts.map(p=>new THREE.Vector2(p.x,-p.y)));
    const geo=new THREE.ExtrudeGeometry(shape,{depth:height,bevelEnabled:false});
    geo.rotateX(-Math.PI/2);
    const mesh=new THREE.Mesh(geo,material);
    mesh.position.y=base;
    mesh.castShadow=height>1;
    mesh.receiveShadow=true;
    parent.add(mesh);
  }
  function cornice(parent:THREE.Object3D, pts:THREE.Vector2[], y:number, material:THREE.Material, depth=0.7, thick=0.42) {
    for(let e=1;e<pts.length;e++) {
      const a=pts[e-1], b=pts[e], length=a.distanceTo(b);
      if(length<1.2||length>160) continue;
      box(parent,(a.x+b.x)/2,y,(a.y+b.y)/2,length,thick,depth,material,Math.atan2(-(b.y-a.y),b.x-a.x));
    }
  }
  const streetSpots:StreetSpot[]=[];
  const dressed=new THREE.Group(); dressed.name='street-models';
  let junctions:THREE.Vector2[]=[];
  function nearJunction(p:THREE.Vector2,radius=15) {return junctions.some(j=>j.distanceToSquared(p)<radius*radius);}
  function road(parent:THREE.Object3D,f:Feature) {
    const pts=f.coordinates.map(point);const major=/primary|secondary|trunk/.test(f.kind||'')||/Congress|Cesar Chavez|Riverside/.test(f.name||'');
    const walking=/footway|path|cycleway|pedestrian/.test(f.kind||'');
    const service=/service/.test(f.kind||'');
    const width=walking?2.5:service?4.2:major?Math.max(14,Math.min(23,(f.lanes||4)*3.3)):9;
    let travelled=0;
    for(let i=1;i<pts.length;i++) {
      const a=pts[i-1],b=pts[i],len=a.distanceTo(b);if(len<0.2)continue;
      strip(parent,a,b,width+5,0.00,pavement);strip(parent,a,b,width,.10,walking?pavement:asphalt);
      if(walking||service)continue;
      const direction=b.clone().sub(a).normalize(),normal=new THREE.Vector2(-direction.y,direction.x);
      for(let d=0.4;d<len;d+=Math.min(12,len)) {
        const center=a.clone().addScaledVector(direction,d);
        if(nearJunction(center,major?17:14))continue;
        const end=a.clone().addScaledVector(direction,Math.min(d+11.6,len));
        for(const side of [-1,1])strip(parent,center.clone().addScaledVector(normal,side*(width/2+.16)),end.clone().addScaledVector(normal,side*(width/2+.16)),.28,.18,curb,.16);
        if(major)for(const side of [-1,1])strip(parent,center.clone().addScaledVector(normal,side*.17),end.clone().addScaledVector(normal,side*.17),.10,.165,gold,.012);
        if(/Congress Avenue/.test(f.name||''))for(const side of [-1,1])strip(parent,center.clone().addScaledVector(normal,side*(width/2-1.7)),end.clone().addScaledVector(normal,side*(width/2-1.7)),.14,.17,lane,.02);
        if(Math.floor((travelled+d)/12)%2===0)for(const offset of major?[-width*.25,width*.25]:[0])strip(parent,center.clone().addScaledVector(normal,offset),end.clone().addScaledVector(normal,offset),.14,.165,lane,.014);
        // Lit asphalt-wear patches (sample asphalt maps) — not unlit black boxes.
        if(major && Math.floor((travelled+d)/9)%5===2) {
          const patch=center.clone().addScaledVector(normal,(seeded(travelled+d)-0.5)*width*0.35);
          const yaw=Math.atan2(direction.x,direction.y);
          const patchMesh=new THREE.Mesh(new THREE.PlaneGeometry(1.6+seeded(d)*1.4,0.35+seeded(d+3)*0.45),wearPatch);
          patchMesh.rotation.x=-Math.PI/2;
          patchMesh.rotation.z=yaw+(seeded(d+7)-0.5)*0.4;
          patchMesh.position.set(patch.x,0.168,patch.y);
          patchMesh.receiveShadow=true;
          patchMesh.castShadow=false;
          parent.add(patchMesh);
        }
      }
      if(major)for(let d=12;d<len-8;d+=28) {
        const congress=/Congress Avenue/.test(f.name||'');
        const sides=congress?[-1,1]:[1];
        const v=a.clone().addScaledVector(direction,d).addScaledVector(normal,width*.5+4.4);
        if(nearJunction(v,22))continue;
        const yaw=Math.atan2(-direction.y,direction.x);
        const seed=d+i*12;
        const hubNear = (v.x - 80) ** 2 + (v.y + 20) ** 2 < 175 * 175
          || (v.x - 165) ** 2 + (v.y + 300) ** 2 < 175 * 175;
        for(const side of sides) {
          const spot=a.clone().addScaledVector(direction,d).addScaledVector(normal,side*(width*.5+5.2));
          if(nearJunction(spot,16)) continue;
          box(parent,spot.x,.09,spot.y,2.1,.16,2.1,lawn);
          streetSpots.push({kind:'tree',x:spot.x,z:spot.y,yaw,seed:seed+side*17});
          if(congress && hubNear && Math.floor(d/14)%2===0) {
            const mid=a.clone().addScaledVector(direction,d+7).addScaledVector(normal,side*(width*.5+5.2));
            streetSpots.push({kind:'tree',x:mid.x,z:mid.y,yaw,seed:seed+40+side});
          }
        }
        const p=a.clone().addScaledVector(direction,d+12).addScaledVector(normal,width*.5+1.1);
        streetSpots.push({kind:'lamp',x:p.x,z:p.y,yaw:Math.atan2(-normal.y,normal.x),seed:seed+3});
        const seat=v.clone().addScaledVector(direction,4);
        streetSpots.push({kind:'bench',x:seat.x,z:seat.y,yaw,seed:seed+7});
        if(Math.floor(d/28)%3===0) streetSpots.push({kind:'planter',x:v.x+normal.x*1.6,z:v.y+normal.y*1.6,yaw,seed:seed+9});
        if(Math.floor(d/28)%4===1) streetSpots.push({kind:'hydrant',x:p.x+normal.x*0.6,z:p.y+normal.y*0.6,yaw,seed:seed+11});
        if(Math.floor(d/28)%5===2) streetSpots.push({kind:'trash',x:seat.x-direction.x*2.2,z:seat.y-direction.y*2.2,yaw,seed:seed+13});
        // Denser Poly Haven furniture pool on Congress hubs (dress() caps by quality).
        if (congress && hubNear) {
          const seat2 = a.clone().addScaledVector(direction, d + 18).addScaledVector(normal, width * 0.5 + 4.2);
          streetSpots.push({ kind: 'bench', x: seat2.x, z: seat2.y, yaw, seed: seed + 21 });
          streetSpots.push({ kind: 'planter', x: seat2.x + normal.x * 1.4, z: seat2.y + normal.y * 1.4, yaw, seed: seed + 23 });
          if (Math.floor(d / 28) % 2 === 0) {
            streetSpots.push({ kind: 'trash', x: seat2.x - direction.x * 1.8, z: seat2.y - direction.y * 1.8, yaw, seed: seed + 25 });
          }
          if (Math.floor(d / 28) % 2 === 1) {
            streetSpots.push({ kind: 'hydrant', x: p.x + normal.x * 1.1, z: p.y + normal.y * 1.1, yaw, seed: seed + 27 });
          }
          if (Math.floor(d / 14) % 3 === 0) {
            streetSpots.push({ kind: 'planter', x: v.x - normal.x * 1.2, z: v.y - normal.y * 1.2, yaw: yaw + Math.PI, seed: seed + 29 });
          }
        }
        // Kenney stop/warn glTFs are integer-quantized. Instancing them at street scale
        // produced the giant orange octagon, so they are not placed.
      }
      travelled+=len;
    }
  }
  const awnings: { x:number; z:number; yaw:number; width:number }[] = [];
  const shopSigns: { x:number; z:number; yaw:number; text:string }[] = [];
  const shopNames = ['COFFEE','BOOKS','MARKET','HOTEL','GALLERY','DINER','FLORIST','NEWS'];
  function dressFrontage(pts:THREE.Vector2[]) {
    const center=centroidOf(pts);
    const nearHub=(center.x-80)**2+(center.y+20)**2<150*150 || (center.x-165)**2+(center.y+300)**2<120*120;
    if(!nearHub) return;
    for(let e=1;e<pts.length;e++) {
      const a=pts[e-1],b=pts[e],length=a.distanceTo(b);
      if(length<8||length>42||awnings.length>=28) continue;
      const yaw=Math.atan2(-(b.y-a.y),b.x-a.x);
      const nx=-Math.sin(yaw), nz=-Math.cos(yaw);
      awnings.push({ x:(a.x+b.x)/2+nx*1.05, z:(a.y+b.y)/2+nz*1.05, yaw, width:Math.min(length-0.4,16) });
      if(shopSigns.length<8 && length>10) shopSigns.push({ x:(a.x+b.x)/2+nx*1.2, z:(a.y+b.y)/2+nz*1.2, yaw, text:shopNames[shopSigns.length%shopNames.length] });
    }
  }
  function building(parent:THREE.Object3D,f:Feature,index:number) {
    const h=Math.min(250,Math.max(4,Number(f.height)||Number(f.levels)*3.5||8+seeded(index)*12));
    const pts=f.coordinates.map(point);
    if(pts.length<3) return;
    const tall=h>26;
    const glass=tall && index%4===0;
    const masonry=facadeMaterials[index%3];
    const shaftMat=glass?glassWalls[index%glassWalls.length]:facadeMaterials[tall?3+(index%2):index%3];
    dressFrontage(pts);
    if(!tall) {
      extrude(parent,pts,h,masonry,0);
      if(h>9) cornice(parent,pts,h,masonry,0.62,0.36);
      return;
    }
    const podiumH=Math.min(12, Math.max(5.4, 5+seeded(index)*3.4));
    extrude(parent,pts,podiumH,masonry,0);
    cornice(parent,pts,podiumH,masonry,0.85,0.4);
    const shaft=insetPts(pts, 0.055+seeded(index+1)*0.05);
    const setback=podiumH+(h-podiumH)*(0.46+seeded(index+4)*0.16);
    extrude(parent,shaft,Math.max(2.2,setback-podiumH),shaftMat,podiumH);
    cornice(parent,shaft,setback,shaftMat,0.55,0.32);
    const crown=insetPts(shaft, 0.07+seeded(index+6)*0.06);
    const crownMat=glass?glassWalls[(index+1)%glassWalls.length]:facadeMaterials[(index+1)%3];
    extrude(parent,crown,Math.max(2.2,h-setback),crownMat,setback);
    if(h>40) cornice(parent,crown,h,crownMat,0.48,0.28);
    if(h>55) {
      const c=centroidOf(crown);
      box(parent,c.x,h+1.3,c.y,Math.min(12,5+h*0.015),2.2,Math.min(10,4+h*0.012),masonry);
    }
  }
  function signTexture(text:string,color:string) {
    const canvas=document.createElement('canvas');canvas.width=512;canvas.height=128;const ctx=canvas.getContext('2d')!;
    ctx.fillStyle=color;ctx.fillRect(0,0,512,128);ctx.strokeStyle='#e9eadf';ctx.lineWidth=5;ctx.strokeRect(7,7,498,114);
    ctx.fillStyle='#f3f2e8';ctx.font='600 45px Arial';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,256,66);
    const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({map:texture,roughness:.7,side:THREE.DoubleSide});
  }
  const congressSign=signTexture('CONGRESS AVE','#234e45'),secondSign=signTexture('W 2ND ST','#234e45');
  function streetIntersection(parent:THREE.Object3D,c:THREE.Vector2) {
    const along=new THREE.Vector2(.31,-.951),across=new THREE.Vector2(.951,.31);
    for(const side of [-1,1]) {
      // Ladder crossings set back from the intersection center on all four approaches.
      for(let t=-8;t<=8;t+=1.65) {
        const p=c.clone().addScaledVector(along,side*10).addScaledVector(across,t);
        box(parent,p.x,.21,p.y,.64,.055,3.3,stripe,Math.atan2(along.x,along.y));
      }
      for(let t=-3.5;t<=3.5;t+=1.5) {
        const p=c.clone().addScaledVector(across,side*15).addScaledVector(along,t);
        box(parent,p.x,.21,p.y,.65,.055,3,stripe,Math.atan2(across.x,across.y));
      }
      const corner=c.clone().addScaledVector(across,side*14).addScaledVector(along,side*8.2);
      box(parent,corner.x,2.8,corner.y,.11,5.6,.11,metal);
      const sign=new THREE.Mesh(new THREE.PlaneGeometry(2.8,.7),congressSign);sign.position.set(corner.x,5.45,corner.y);sign.rotation.y=Math.atan2(-along.y,along.x);parent.add(sign);
      const second=new THREE.Mesh(new THREE.PlaneGeometry(2.2,.6),secondSign);second.position.set(corner.x,4.72,corner.y);second.rotation.y=Math.atan2(-across.y,across.x);parent.add(second);
      const signal=corner.clone().addScaledVector(across,-side*6.4);
      box(parent,(corner.x+signal.x)/2,5.9,(corner.y+signal.y)/2,6.6,.12,.12,metal,Math.atan2(-across.y,across.x));
      box(parent,signal.x,5.25,signal.y,.4,1.1,.35,metal);
      const lenses=[{y:5.52,color:0x8a3030,emissive:0x3a1010,on:0},{y:5.25,color:0xdca65a,emissive:0xcb8729,on:.15},{y:4.98,color:0x2f8a48,emissive:0x1f6a32,on:.45}];
      for(const lens of lenses) {
        const light=new THREE.Mesh(new THREE.CircleGeometry(.09,12),new THREE.MeshStandardMaterial({color:lens.color,emissive:lens.emissive,emissiveIntensity:lens.on}));
        light.position.set(signal.x,lens.y,signal.y+.2);parent.add(light);
      }
      box(parent,corner.x+along.x*3,.28,corner.y+along.y*3,1,.55,1,curb);
    }
  }
  function parkedTraffic(roads:Feature[]) {
    const positions:THREE.Vector2[]=[];
    for(const r of roads) {
      if(!/Congress Avenue|[EW].*2nd Street/.test(r.name||''))continue;
      const pts=r.coordinates.map(point);const major=/Congress/.test(r.name||'');const width=major?Math.max(14,Math.min(23,(r.lanes||4)*3.3)):9;
      for(let i=1;i<pts.length;i++) {
        const a=pts[i-1],b=pts[i],length=a.distanceTo(b);if(length<30)continue;
        const direction=b.clone().sub(a).normalize(),normal=new THREE.Vector2(-direction.y,direction.x);
        for(let t=20;t<length-10;t+=48) {
          const c=a.clone().addScaledVector(direction,t).addScaledVector(normal,width/2+0.9);
          if(c.length()>620||nearJunction(c,26)||positions.some(p=>p.distanceTo(c)<16)||positions.length>=16)continue;
          positions.push(c);
          streetSpots.push({kind:'park',x:c.x,z:c.y,yaw:Math.atan2(-direction.x,-direction.y),seed:positions.length});
        }
      }
    }
  }
  function dressLandmarks(parent:THREE.Object3D,data:MapData) {
    const granite=new THREE.MeshStandardMaterial({color:0xd7b09a,roughness:.78});
    const domeMat=new THREE.MeshStandardMaterial({color:0xc45c52,roughness:.72,metalness:.06,emissive:0x4a2824,emissiveIntensity:.08});
    const statueMat=new THREE.MeshStandardMaterial({color:0xf6f1e8,roughness:.5});
    const lit=new THREE.MeshStandardMaterial({color:0xf0d2a0,emissive:0xffb45a,emissiveIntensity:.7});
    const crownGlass=new THREE.MeshPhysicalMaterial({color:0xb7d0d2,metalness:.55,roughness:.08,transparent:true,opacity:.84,envMapIntensity:1.3});
    const named=new Map<string,Feature>();
    for(const b of data.buildings||[]) if(b.name) named.set(b.name,b);
    const centroid=(coords:number[][])=>{let x=0,z=0;for(const c of coords){const p=point(c);x+=p.x;z+=p.y;}return {x:x/coords.length,z:z/coords.length};};
    const frost=named.get('Frost Bank Tower');
    if(frost) {
      const c=centroid(frost.coordinates),h=frost.height||157;
      const prism=new THREE.Mesh(new THREE.ConeGeometry(16,42,4),crownGlass);
      prism.position.set(c.x,h+18,c.z);prism.rotation.y=Math.PI/4;prism.castShadow=true;parent.add(prism);
      const spike=new THREE.Mesh(new THREE.BoxGeometry(8,46,8),crownGlass);
      spike.position.set(c.x+5,h+26,c.z);spike.rotation.z=-.38;spike.castShadow=true;parent.add(spike);
      const ring=new THREE.Mesh(new THREE.TorusGeometry(13,.7,6,4),lit);
      ring.rotation.x=Math.PI/2;ring.rotation.y=Math.PI/4;ring.position.set(c.x,h+2,c.z);parent.add(ring);
    }
    const independent=named.get('The Independent');
    if(independent) {
      const c=centroid(independent.coordinates),h=independent.height||209;
      const slab=new THREE.MeshStandardMaterial({color:0xd5ddd8,roughness:.42,metalness:.22});
      for(let i=0;i<8;i++) {
        const shift=(i%2===0?1:-1)*(8+(i%3)*2);
        box(parent,c.x+shift,h*(.5+i*.055),c.z,24,Math.max(3.4,h*.032),20,slab,.2);
      }
    }
    const austonian=named.get('The Austonian');
    if(austonian) {
      const c=centroid(austonian.coordinates),h=austonian.height||190;
      const spireMat=new THREE.MeshStandardMaterial({color:0xd5dbd8,metalness:.35,roughness:.32});
      box(parent,c.x,h+7,c.z,11,14,11,spireMat);
      const tip=new THREE.Mesh(new THREE.ConeGeometry(3.4,22,8),spireMat);
      tip.position.set(c.x,h+24,c.z);tip.castShadow=true;parent.add(tip);
    }
    const cap=point([CAPITOL.lon,CAPITOL.lat]);
    const cx=cap.x,cz=cap.y;
    box(parent,cx,22,cz,128,44,84,granite);
    box(parent,cx,30,cz+46,48,58,24,granite);
    for(let i=-4;i<=4;i++) box(parent,cx+i*5,28,cz+62,1.6,46,1.6,granite);
    const pediment=new THREE.Mesh(new THREE.ConeGeometry(28,16,4),granite);
    pediment.position.set(cx,62,cz+56);pediment.rotation.y=Math.PI/4;parent.add(pediment);
    for(const side of [-1,1]) box(parent,cx+side*54,20,cz,42,34,56,granite);
    const drum=new THREE.Mesh(new THREE.CylinderGeometry(26,30,34,28),domeMat);
    drum.position.set(cx,78,cz);drum.castShadow=true;parent.add(drum);
    const dome=new THREE.Mesh(new THREE.SphereGeometry(42,36,20,0,Math.PI*2,0,Math.PI/2),domeMat);
    dome.position.set(cx,95,cz);dome.castShadow=true;parent.add(dome);
    const ribMat=new THREE.MeshStandardMaterial({color:0xf3e4d4,roughness:.5,emissive:0xc48a74,emissiveIntensity:.2});
    for(let i=0;i<10;i++){
      const rib=new THREE.Mesh(new THREE.BoxGeometry(.9,30,.9),ribMat);
      const a=i/10*Math.PI*2;
      rib.position.set(cx+Math.cos(a)*14,112,cz+Math.sin(a)*14);
      rib.lookAt(cx,112,cz);
      parent.add(rib);
    }
    const lantern=new THREE.Mesh(new THREE.CylinderGeometry(4.2,5.2,16,12),domeMat);
    lantern.position.set(cx,132,cz);parent.add(lantern);
    const statue=new THREE.Mesh(new THREE.ConeGeometry(1.8,18,6),statueMat);
    statue.position.set(cx,150,cz);parent.add(statue);
  }
  function createFallback() {
    const coords=(x:number,z:number)=>[-97.745+x/96100,30.264-z/111320];
    const roads:Feature[]=[];
    roads.push({name:'Congress Avenue',kind:'primary',coordinates:[coords(-370,1300),coords(360,-1200)]});
    for(let z=-1100;z<1300;z+=125)roads.push({kind:'secondary',coordinates:[coords(-1100,z-280),coords(1100,z+360)]});
    for(const x of [-530,-260,270,540])roads.push({kind:'residential',coordinates:[coords(x-370,1300),coords(x+360,-1200)]});
    const buildings:Feature[]=[];
    for(let row=0;row<17;row++)for(let col=0;col<8;col++) {
      const z=-1100+row*125;if(z>120&&z<410)continue;
      const x=-850+col*240-z*.29;
      const height=z<90?15+seeded(row*31+col)*95:5+seeded(col+row*7)*13;
      buildings.push({height,coordinates:[coords(x,z),coords(x+76,z+22),coords(x+61,z+82),coords(x-15,z+60),coords(x,z)]});
    }
    render({roads,buildings,water:[{name:'Lady Bird Lake',coordinates:[coords(-2000,-260),coords(-1100,-80),coords(0,175),coords(2000,390),coords(2000,610),coords(0,390),coords(-1100,100),coords(-2000,-60)]}]});
  }
  function projectTheatre(lon:number, lat:number) { return point([lon, lat]); }
  function marquee(parent:THREE.Object3D, x:number, z:number, title:string, yaw:number) {
    const canvas=document.createElement('canvas'); canvas.width=1024; canvas.height=256;
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle='#140c08'; ctx.fillRect(0,0,1024,256);
    ctx.strokeStyle='#f2d48a'; ctx.lineWidth=18; ctx.strokeRect(18,18,988,220);
    ctx.fillStyle='#ffe7a3';
    for(let i=48;i<1000;i+=34){ ctx.beginPath(); ctx.arc(i,36,8,0,Math.PI*2); ctx.fill(); ctx.beginPath(); ctx.arc(i,220,8,0,Math.PI*2); ctx.fill(); }
    ctx.fillStyle='#f6e7b0'; ctx.font='700 118px Georgia, serif'; ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.fillText(title,512,128);
    const tex=new THREE.CanvasTexture(canvas); tex.colorSpace=THREE.SRGBColorSpace; tex.anisotropy=8;
    const board=new THREE.Mesh(new THREE.BoxGeometry(8.6,2.15,0.38), new THREE.MeshStandardMaterial({map:tex,emissive:0x4a3214,emissiveMap:tex,emissiveIntensity:0.45,roughness:0.42,metalness:0.04}));
    board.position.set(x,8.4,z); board.rotation.y=yaw; board.castShadow=true; parent.add(board);
    const stem=new THREE.Mesh(new THREE.BoxGeometry(0.18,3.6,0.18), metal);
    stem.position.set(x,5.4,z); stem.castShadow=true; parent.add(stem);
  }
  function yieldFrame() {
    return new Promise<void>((resolve) => {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
      else setTimeout(resolve, 0);
    });
  }
  async function render(data:MapData) {
    city.clear();
    streetSpots.length=0;
    awnings.length=0;
    shopSigns.length=0;
    dressed.clear();
    const nodes=new Map<string,{point:THREE.Vector2,names:Set<string>}>();
    for(const r of data.roads||[]) {
      if(/footway|path|cycleway|pedestrian|service/.test(r.kind||''))continue;
      for(const coord of r.coordinates) {
        const p=point(coord),key=`${p.x.toFixed(1)},${p.y.toFixed(1)}`;
        const node=nodes.get(key)||{point:p,names:new Set<string>()};node.names.add(r.name||String(r.id));nodes.set(key,node);
      }
    }
    junctions=[...nodes.values()].filter(n=>n.names.size>1).map(n=>n.point);
    for(const w of data.water||[])polygon(city,w.coordinates,.08,waterMaterial,-.17);
    const buildings = data.buildings || [];
    for (let i = 0; i < buildings.length; i++) {
      building(city, buildings[i], i);
      if (i > 0 && i % 80 === 0) {
        onStatus?.(`Building downtown · ${Math.round((i / buildings.length) * 100)}%`);
        await yieldFrame();
      }
    }
    const roads = data.roads || [];
    for (let i = 0; i < roads.length; i++) {
      road(city, roads[i]);
      if (i > 0 && i % 120 === 0) await yieldFrame();
    }
    streetIntersection(city,point([-97.7442121,30.2643199]));
    parkedTraffic(data.roads||[]);
    // Congress bridge balustrades and regular concrete piers, aligned to the street.
    for(const side of [-1,1])for(let z=150;z<435;z+=4) {
      const x=60-z*.3+side*12;box(city,x,.7,z,.28,1.2,.28,pavement);
      box(city,x,1.2,z,.24,.18,4.5,pavement,-.291);
    }
    for(let z=165;z<435;z+=45)for(const side of [-1,1])box(city,60-z*.3+side*8,-1.7,z,2,4,4,pavement);
    // Waterfront canopy and planted promenades follow the riverbanks.
    for(let i=0;i<115;i++) {
      const x=-1400+i*25,z=180+x*.15;
      if(Math.abs(x-(20-z*.3))<35)continue;
      streetSpots.push({kind:'tree',x,z:z-40-seeded(i)*20,yaw:seeded(i)*Math.PI*2,seed:i*3});
      streetSpots.push({kind:'tree',x,z:z+210+seeded(i*8)*20,yaw:seeded(i*11)*Math.PI*2,seed:i*7});
    }
    for(let i=0;i<22;i++) {
      const x=-700+i*62,z=365+x*.15;
      box(city,x,.02,z,24,.08,6,lawn);
    }
    await yieldFrame();
    onStatus?.('Merging the avenue');
    // Batch street furniture and markings: thousands of details, a handful of draws.
    const batches=new Map<THREE.Material,THREE.Mesh[]>();
    for(const child of [...city.children]) {
      if(child instanceof THREE.Mesh && !(child instanceof THREE.InstancedMesh) && child.geometry===boxGeometry) {
        const material=child.material as THREE.Material;
        const list=batches.get(material)||[];list.push(child);batches.set(material,list);
      }
    }
    for(const [material,meshes] of batches) {
      const batch=new THREE.InstancedMesh(boxGeometry,material,meshes.length);
      meshes.forEach((mesh,i)=>{mesh.updateMatrix();batch.setMatrixAt(i,mesh.matrix);city.remove(mesh);});
      batch.castShadow=true;batch.receiveShadow=true;city.add(batch);
    }
    await yieldFrame();
    const instanceGroups=new Map<THREE.Material,THREE.InstancedMesh[]>();
    for(const child of [...city.children]) if(child instanceof THREE.InstancedMesh) {
      const material=child.material as THREE.Material;
      const group=instanceGroups.get(material)||[];group.push(child);instanceGroups.set(material,group);
    }
    for(const [material,meshes] of instanceGroups) {
      if(meshes.length<2)continue;
      const batch=new THREE.InstancedMesh(boxGeometry,material,meshes.reduce((n,m)=>n+m.count,0));
      const matrix=new THREE.Matrix4();let index=0;
      for(const mesh of meshes){for(let i=0;i<mesh.count;i++){mesh.getMatrixAt(i,matrix);batch.setMatrixAt(index++,matrix);}city.remove(mesh);mesh.dispose();}
      batch.castShadow=true;batch.receiveShadow=true;city.add(batch);
    }
    await yieldFrame();
    const solids=new Map<THREE.Material,THREE.Mesh[]>();
    for(const child of [...city.children]) {
      if(child instanceof THREE.Mesh && !(child instanceof THREE.InstancedMesh) && child.material!==waterMaterial && child.material!==congressSign && child.material!==secondSign) {
        const material=child.material as THREE.Material;
        const list=solids.get(material)||[];list.push(child);solids.set(material,list);
      }
    }
    const solidEntries = [...solids.entries()];
    for (let s = 0; s < solidEntries.length; s++) {
      const [material, meshes] = solidEntries[s];
      const geometries=meshes.map(mesh=>{mesh.updateMatrix();return mesh.geometry.clone().applyMatrix4(mesh.matrix);});
      const merged=mergeGeometries(geometries);
      geometries.forEach(geometry=>geometry.dispose());
      if(merged){meshes.forEach(mesh=>city.remove(mesh));const mesh=new THREE.Mesh(merged,material);mesh.castShadow=material.userData.castShadow!==false;mesh.receiveShadow=true;city.add(mesh);}
      if (s % 2 === 1) await yieldFrame();
    }
    dressLandmarks(city,data);
    if(awnings.length) {
      const awningMat=new THREE.MeshStandardMaterial({color:0xffffff,roughness:0.74,metalness:0.02});
      const awningMesh=new THREE.InstancedMesh(boxGeometry,awningMat,awnings.length);
      const awningDummy=new THREE.Object3D();
      const awningTints=[0x1f4d3a,0x6e2430,0x1c3a5a,0xc4a574,0x243026];
      awnings.forEach((awning,i)=>{
        awningDummy.position.set(awning.x,2.85,awning.z);
        awningDummy.rotation.set(0,awning.yaw,0);
        awningDummy.scale.set(awning.width,0.07,1.2);
        awningDummy.updateMatrix();
        awningMesh.setMatrixAt(i,awningDummy.matrix);
        awningMesh.setColorAt(i,new THREE.Color(awningTints[i%awningTints.length]));
      });
      awningMesh.castShadow=true;awningMesh.receiveShadow=true;awningMesh.computeBoundingSphere();awningMesh.frustumCulled=true;city.add(awningMesh);
    }
    for(const sign of shopSigns) {
      const board=new THREE.Mesh(new THREE.PlaneGeometry(Math.min(3.2,2.2),0.55),signTexture(sign.text,'#1b1a17'));
      board.position.set(sign.x,3.55,sign.z);
      board.rotation.y=sign.yaw;
      city.add(board);
    }
    const paramount=projectTheatre(-97.7418633,30.2693791);
    const stateTheatre=projectTheatre(-97.7418048,30.2695354);
    marquee(city,paramount.x,paramount.y,'PARAMOUNT',Math.PI/2);
    marquee(city,stateTheatre.x,stateTheatre.y,'STATE',Math.PI/2);
    let holes=0;
    for(const spot of streetSpots) {
      if(spot.kind!=='lamp'||holes>=14) continue;
      if((spot.x-80)**2+(spot.z+20)**2>160*160 && (spot.x-165)**2+(spot.z+300)**2>160*160) continue;
      const lid=new THREE.Mesh(new THREE.CircleGeometry(0.58,20),manholeMat);
      lid.rotation.x=-Math.PI/2;
      lid.position.set(spot.x+Math.sin(spot.yaw)*2.4,0.172,spot.z+Math.cos(spot.yaw)*2.4);
      lid.receiveShadow=true;
      lid.castShadow=false;
      city.add(lid);
      holes++;
    }
    city.add(dressed);
  }
  function makeScooter() {
    const deck=new THREE.BoxGeometry(0.16,0.045,0.9); deck.translate(0,0.18,0);
    const stem=new THREE.BoxGeometry(0.04,0.82,0.04); stem.translate(0,0.58,0.36);
    const bar=new THREE.BoxGeometry(0.42,0.03,0.04); bar.translate(0,0.98,0.36);
    const wheel=new THREE.CylinderGeometry(0.11,0.11,0.04,10); wheel.rotateZ(Math.PI/2);
    const front=wheel.clone(); front.translate(0,0.12,0.4);
    const rear=wheel.clone(); rear.translate(0,0.12,-0.38);
    return mergeGeometries([deck,stem,bar,front,rear]) ?? deck;
  }
  function liveOakGeometry() {
    const bark: THREE.BufferGeometry[] = [];
    const trunk = new THREE.CylinderGeometry(0.42, 0.72, 2.2, 8, 3);
    trunk.translate(0, 1.1, 0);
    bark.push(trunk);
    const limbs: [number, number, number, number, number, number][] = [
      [0.3, 1.12, 1.75, 3.6, 0.24, 0.07],
      [1.45, 1.02, 1.9, 4.0, 0.26, 0.08],
      [2.65, 1.18, 1.65, 3.5, 0.22, 0.07],
      [3.9, 1.08, 1.95, 3.8, 0.23, 0.07],
      [5.15, 1.22, 1.6, 3.3, 0.2, 0.06],
      [0.95, 0.72, 2.35, 2.4, 0.12, 0.045],
    ];
    for (const [yaw, pitch, y, len, r0, r1] of limbs) {
      const geo = new THREE.CylinderGeometry(r1, r0, len, 5, 2);
      geo.translate(0, len * 0.5, 0);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
      geo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(0, y, 0), q, new THREE.Vector3(1, 1, 1)));
      bark.push(geo);
    }
    const crown: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 28; i++) {
      const ang = seeded(i * 19) * Math.PI * 2;
      const rad = Math.pow(seeded(i * 7), 0.62) * 2.9;
      const lift = Math.sqrt(Math.max(0, 1 - (rad / 3.7) ** 2));
      const y = 3.55 + lift * 1.55 - Math.pow(rad / 2.9, 1.35) * 0.45;
      const w = 1.35 + seeded(i * 3) * 1.15;
      const h = 0.95 + seeded(i * 5) * 0.85;
      const plane = new THREE.PlaneGeometry(w, h);
      const uv = plane.attributes.uv;
      const u0 = seeded(i * 11) * 0.42;
      const v0 = seeded(i * 13) * 0.42;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, u0 + uv.getX(k) * 0.55, v0 + uv.getY(k) * 0.55);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler((seeded(i * 17) - 0.5) * 0.85, ang + seeded(i * 23) * Math.PI, (seeded(i * 29) - 0.5) * 0.35, 'YXZ'));
      plane.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(ang) * rad, y, Math.sin(ang) * rad * 0.9), q, new THREE.Vector3(1, 1, 1)));
      crown.push(plane);
    }
    const barkGeo = mergeGeometries(bark);
    const crownGeo = mergeGeometries(crown);
    bark.forEach((geo) => geo.dispose());
    crown.forEach((geo) => geo.dispose());
    return { barkGeo, crownGeo };
  }
  const oakGeometry = liveOakGeometry();
  const oakLods = new Map<OakLod, OakTemplate>();
  const oakLoader = new GLTFLoader();
  oakLoader.setMeshoptDecoder(MeshoptDecoder);
  function extractOak(scene: THREE.Object3D): OakTemplate | null {
    const found: { bark: THREE.BufferGeometry | null; leaves: THREE.BufferGeometry | null } = {
      bark: null,
      leaves: null,
    };
    scene.updateMatrixWorld(true);
    scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const geo = obj.geometry.clone();
      geo.applyMatrix4(obj.matrixWorld);
      if (/leaf/i.test(obj.name)) found.leaves = geo;
      else found.bark = geo;
    });
    if (!found.bark || !found.leaves) {
      found.bark?.dispose();
      found.leaves?.dispose();
      return null;
    }
    return { bark: found.bark, leaves: found.leaves };
  }
  const oakReady = Promise.all((['high', 'mid', 'impostor'] as OakLod[]).map(async (lod) => {
    try {
      const gltf = await oakLoader.loadAsync(`${import.meta.env.BASE_URL}models/props/live-oak-${lod}.glb`);
      const template = extractOak(gltf.scene);
      if (template) oakLods.set(lod, template);
    } catch {
      // Leaf-card procedural fallback remains.
    }
  }));
  const scooterGeometry=makeScooter();
  const scooterMat=new THREE.MeshStandardMaterial({color:0x2a3134,metalness:0.4,roughness:0.42});
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dummy = new THREE.Object3D();
  function oakTemplateFor(lod: OakLod, quality: Quality): OakTemplate | null {
    // Low keeps the procedural leaf-card crown; baked LODs are Medium+.
    if (quality === 'low') {
      if (!oakGeometry.barkGeo || !oakGeometry.crownGeo) return null;
      return { bark: oakGeometry.barkGeo, leaves: oakGeometry.crownGeo };
    }
    return oakLods.get(lod) ?? (oakGeometry.barkGeo && oakGeometry.crownGeo
      ? { bark: oakGeometry.barkGeo, leaves: oakGeometry.crownGeo }
      : null);
  }
  function placeOakBand(parent: THREE.Object3D, spots: StreetSpot[], quality: Quality, lod: OakLod) {
    const template = oakTemplateFor(lod, quality);
    if (!spots.length || !template) return;
    const trunks = new THREE.InstancedMesh(template.bark, trunkMat, spots.length);
    const leaves = new THREE.InstancedMesh(template.leaves, oakLeafMat, spots.length);
    trunks.castShadow = quality !== 'low';
    trunks.receiveShadow = true;
    leaves.castShadow = quality !== 'low';
    leaves.receiveShadow = false;
    spots.forEach((spot, i) => {
      const s = 0.9 + seeded(spot.seed) * 0.16;
      dummy.position.set(spot.x, 0, spot.z);
      dummy.rotation.set(0, spot.yaw + seeded(spot.seed + 4) * 0.6, 0);
      dummy.scale.set(s, s * (0.9 + seeded(spot.seed + 2) * 0.18), s);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      leaves.setMatrixAt(i, dummy.matrix);
    });
    trunks.instanceMatrix.needsUpdate = true;
    leaves.instanceMatrix.needsUpdate = true;
    trunks.computeBoundingSphere();
    leaves.computeBoundingSphere();
    trunks.frustumCulled = true;
    leaves.frustumCulled = true;
    parent.add(trunks, leaves);
  }
  function placeOaks(parent: THREE.Object3D, spots: StreetSpot[], quality: Quality, eye: THREE.Vector2) {
    if (!spots.length) return;
    oakWindEnabled = (quality === 'high' || quality === 'ultra') && !reduceMotion;
    oakLeafMat.needsUpdate = true;
    if (quality === 'low') {
      placeOakBand(parent, spots, quality, 'impostor');
      return;
    }
    const near: StreetSpot[] = [];
    const mid: StreetSpot[] = [];
    const far: StreetSpot[] = [];
    const nearR = quality === 'ultra' ? 48 : 36;
    const midR = quality === 'ultra' ? 140 : 110;
    for (const spot of spots) {
      const d2 = (spot.x - eye.x) ** 2 + (spot.z - eye.y) ** 2;
      if (d2 < nearR * nearR) near.push(spot);
      else if (d2 < midR * midR) mid.push(spot);
      else far.push(spot);
    }
    placeOakBand(parent, near, quality, 'high');
    placeOakBand(parent, mid, quality, 'mid');
    placeOakBand(parent, far, quality, 'impostor');
  }
  function instanceSpots(
    assets: StreetAssets,
    kind: PropKind,
    spots: StreetSpot[],
    quality: Quality,
    parent: THREE.Object3D,
  ) {
    if (!spots.length) return;
    const metrics = assets.propScale(kind, quality);
    const meshes = assets.instanceProp(kind, quality, spots.length);
    if (!metrics || !meshes.length) return;
    for (const mesh of meshes) {
      spots.forEach((spot, i) => {
        dummy.position.set(spot.x, metrics.lift, spot.z);
        dummy.rotation.set(0, spot.yaw, 0);
        dummy.scale.setScalar(metrics.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      parent.add(mesh);
    }
  }
  function dress(assets: StreetAssets, quality: Quality, eye?: { x: number; z: number }): THREE.Object3D[] {
    dressed.clear();
    const budget = streetBudget(quality);
    const paints = [0xe8e4dc, 0x2c3338, 0x8d3a32, 0x1e2428, 0xd7d3c8, 0x4d5960, 0x6b7180, 0xc9c3b6, 0xbf5700, 0xdfe3e0];
    const south = new THREE.Vector2(80, -20);
    const downtown = new THREE.Vector2(165, -300);
    const spotDist = (spot: StreetSpot, hub: THREE.Vector2) => (spot.x - hub.x) ** 2 + (spot.z - hub.y) ** 2;
    const keep = (spot: StreetSpot, far: number) => spotDist(spot, south) < far * far || spotDist(spot, downtown) < far * far;
    const stride = Math.max(1, Math.round(budget.treeStride / 28));
    const trees = streetSpots.filter((s) => s.kind === 'tree').filter((_, i) => i % stride === 0);
    const oakCap = quality === 'ultra' ? 70 : quality === 'high' ? 52 : quality === 'medium' ? 36 : 14;
    const oakRadius = quality === 'low' ? 110 : quality === 'medium' ? 240 : 320;
    const nearest = (spot: StreetSpot) => Math.min(spotDist(spot, south), spotDist(spot, downtown));
    // Keep crowns out of the walk camera. The opening eye is not the south hub.
    const walkEye = new THREE.Vector2(eye?.x ?? 88.8, eye?.z ?? -54.5);
    const clearOfCamera = (spot: StreetSpot) => (spot.x - walkEye.x) ** 2 + (spot.z - walkEye.y) ** 2 > 11 * 11;
    const oakTrees = trees.filter((spot) => keep(spot, oakRadius) && clearOfCamera(spot)).sort((a, b) => nearest(a) - nearest(b)).slice(0, oakCap);
    placeOaks(dressed, oakTrees, quality, walkEye);
    const scanKinds: PropKind[] = ['lamp', 'planter'];
    const kenneyKinds: PropKind[] = ['pole', 'cone', 'dumpster', 'signal'];
    for (const kind of kenneyKinds) {
      instanceSpots(assets, kind, streetSpots.filter((s) => s.kind === kind && keep(s, budget.propFar)), quality, dressed);
    }
    for (const kind of scanKinds) {
      const spots = streetSpots.filter((s) => s.kind === kind && keep(s, budget.propFar));
      if (!spots.length) continue;
      if (budget.scans && budget.propNear > 0) {
        const near = spots.filter((s) => nearest(s) < budget.propNear * budget.propNear);
        const far = spots.filter((s) => nearest(s) >= budget.propNear * budget.propNear);
        // Poly Haven near Congress hubs; Kenney (Medium resolve) for the far band.
        instanceSpots(assets, kind, near, quality, dressed);
        instanceSpots(assets, kind, far, 'medium', dressed);
      } else {
        instanceSpots(assets, kind, spots, quality, dressed);
      }
    }
    const unique: PropKind[] = ['bench', 'hydrant', 'trash'];
    for (const kind of unique) {
      const farLimit = budget.scans ? Math.max(budget.propNear, 90) : Math.min(90, budget.propFar);
      const candidates = streetSpots
        .filter((s) => s.kind === kind && keep(s, farLimit))
        .sort((a, b) => nearest(a) - nearest(b));
      const nearCap = budget.furnitureNearCap;
      const near = candidates.filter((s) => nearest(s) < Math.max(budget.propNear, 40) ** 2).slice(0, Math.max(nearCap, 0));
      const far = candidates.filter((s) => nearest(s) >= Math.max(budget.propNear, 40) ** 2).slice(0, quality === 'low' ? 0 : 8);
      const chosen = budget.scans ? [...near, ...far] : candidates.slice(0, quality === 'medium' ? 12 : 6);
      for (const spot of chosen) {
        const useScan = budget.scans && nearest(spot) < budget.propNear * budget.propNear;
        const model = assets.spawnProp(kind, useScan ? quality : (quality === 'low' ? 'low' : 'medium'));
        if (!model) continue;
        model.position.set(spot.x, 0, spot.z);
        model.rotation.y = spot.yaw;
        dressed.add(model);
      }
    }
    const inLens = (x: number, z: number) => (x - 80) ** 2 + (z + 20) ** 2 < 3.2 * 3.2;
    const parks = streetSpots.filter((s) => s.kind === 'park' && !inLens(s.x, s.z)).slice(0, budget.parked);
    const scooterSpots = streetSpots.filter((s) => s.kind === 'tree' && spotDist(s, south) < 110 * 110).filter((_, i) => i % 5 === 1).slice(0, quality === 'low' ? 3 : 8);
    scooterSpots.forEach((spot) => {
      const scooter = new THREE.Mesh(scooterGeometry, scooterMat);
      scooter.position.set(spot.x + Math.sin(spot.yaw) * 1.15, ROAD_Y, spot.z + Math.cos(spot.yaw) * 1.15);
      scooter.rotation.y = spot.yaw + 0.4;
      scooter.castShadow = quality !== 'low';
      dressed.add(scooter);
    });
    const cars: THREE.Object3D[] = [];
    parks.forEach((spot, i) => {
      const mesh = assets.spawnCar(kindFromIndex(i), paints[i % paints.length], quality);
      mesh.position.set(spot.x, ROAD_Y, spot.z);
      mesh.rotation.y = spot.yaw;
      dressed.add(mesh);
      cars.push(mesh);
    });
    return cars;
  }
  const ready = (async () => {
    onStatus?.('Loading the map');
    let data: MapData | null = null;
    try { data = await loadMapData(); } catch { data = null; }
    onStatus?.('Building downtown');
    await yieldFrame();
    if (data?.roads?.length && data.buildings?.length) await render(data);
    else createFallback();
    await Promise.all([
      Promise.race([textureReady, new Promise<void>((resolve) => { setTimeout(resolve, 12000); })]),
      Promise.race([oakReady, new Promise<void>((resolve) => { setTimeout(resolve, 8000); })]),
    ]);
  })();
  let time=0;
  function setRoadFidelity(quality: Quality) {
    const wet = quality === 'high' || quality === 'ultra';
    const mat = asphalt as THREE.MeshPhysicalMaterial;
    mat.metalness = wet ? 0.36 : 0.28;
    mat.envMapIntensity = wet ? 1.75 : quality === 'medium' ? 1.5 : 1.35;
    mat.clearcoat = wet ? 0.55 : 0.35;
    mat.clearcoatRoughness = wet ? 0.14 : 0.22;
    mat.roughness = wet ? 0.28 : 0.34;
    mat.needsUpdate = true;
    lane.envMapIntensity = wet ? 0.85 : 0.55;
    gold.envMapIntensity = wet ? 0.9 : 0.6;
    wearPatch.envMapIntensity = wet ? 1.55 : 1.2;
    wearPatch.clearcoat = wet ? 0.42 : 0.28;
  }

  return {
    city,
    ready,
    dress,
    setRoadFidelity,
    update(dt:number) {
      time += dt;
      if (!reduceMotion) waterMaterial.roughness = 0.19 + Math.sin(time * 0.3) * 0.025;
      oakWind.value = oakWindEnabled && !reduceMotion ? time : 0;
    },
  };
}
