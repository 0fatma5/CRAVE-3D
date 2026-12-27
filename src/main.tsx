import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, Environment, Lightformer, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import './styles.css';

type Choice = { id: string; label: string; color: string };
type Ingredient = 'bun' | 'cheese' | 'sauce';
type Selection = Record<Ingredient, string>;
const choices: Record<Ingredient, Choice[]> = {
  bun: [{ id: 'sesame', label: 'Sesame', color: '#bf792e' }, { id: 'brioche', label: 'Brioche', color: '#d99542' }, { id: 'charcoal', label: 'Charcoal', color: '#38332f' }],
  cheese: [{ id: 'cheddar', label: 'Cheddar', color: '#f6ac32' }, { id: 'swiss', label: 'Swiss', color: '#f9dc92' }, { id: 'pepper', label: 'Pepper jack', color: '#f2d492' }],
  sauce: [{ id: 'classic', label: 'Classic', color: '#d04a28' }, { id: 'smoke', label: 'Smoked', color: '#8e3b22' }, { id: 'green', label: 'Herb aioli', color: '#a6b46a' }]
};
const defaults: Selection = { bun: 'sesame', cheese: 'cheddar', sauce: 'classic' };
const TAU = Math.PI * 2;
const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const mix = (a: number,b: number,t: number) => a +(b-a)*t;
const fract = (x: number) => x - Math.floor(x);
function hash(x:number,y:number,seed=1) {
  return fract(Math.sin(x*127.1+y*311.7+seed*74.7)*43758.5453);
}
function smoothNoise(x:number,y:number,seed=1) {
  const ix=Math.floor(x), iy=Math.floor(y);
  let u=x-ix,v=y-iy; u=u*u*(3-2*u); v=v*v*(3-2*v);
  return mix(mix(hash(ix,iy,seed),hash(ix+1,iy,seed),u),mix(hash(ix,iy+1,seed),hash(ix+1,iy+1,seed),u),v);
}
function grain(x:number,y:number,seed=1) {
  return .52*smoothNoise(x*7,y*7,seed)+.28*smoothNoise(x*25,y*25,seed+1)+.15*smoothNoise(x*95,y*95,seed+2)+.05*smoothNoise(x*240,y*240,seed+3);
}
// Original, offline procedural color/bump maps: no remote assets or HDR requests.
function surfaceTexture(kind:'bread'|'beef'|'cheese'|'lettuce'|'sauce', bump=false) {
  const size=256, canvas=document.createElement('canvas'); canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d')!; const im=ctx.createImageData(size,size);
  for(let j=0;j<size;j++) for(let i=0;i<size;i++){
    const x=i/size,y=j/size,n=grain(x,y,kind.length),detail=smoothNoise(x*190,y*190,5),fine=hash(i,j,9);
    let tone=1, color=[255,255,255];
    if(kind==='bread'){
      const pores=smoothNoise(x*105,y*105,8);
      tone=.77+.23*n-.24*Math.pow(Math.max(0,(.34-pores)/.34),2)+.035*(fine-.5);
      color=[255*tone,247*tone,229*tone];
    }else if(kind==='beef'){
      const crust=smoothNoise(x*48,y*48,13), char=smoothNoise(x*14,y*17,17), fat=smoothNoise(x*99,y*99,19);
      tone=.38+.62*clamp(n*1.55+.20*(detail-.5));
      if(char<.28)tone*=.56;
      if(crust>.66)tone*=1.2;
      const fatSpot=clamp((fat-.78)*3);
      color=[mix(230*tone,228,fatSpot),mix(178*tone,183,fatSpot),mix(128*tone,123,fatSpot)];
      if(char<.18) color=color.map(c=>c*.58);
    }else if(kind==='lettuce'){
      const vein=Math.pow(Math.max(0,Math.cos((x*22+Math.sin(y*16)*.7)*TAU)),20)*.18;
      tone=.70+.25*n+vein; color=[222*tone,255*tone,204*tone];
    }else if(kind==='cheese'){
      tone=.94+.06*n-.06*(detail>.83?1:0); color=[255*tone,250*tone,236*tone];
    }else{
      tone=.89+.11*n; color=[255*tone,246*tone,231*tone];
    }
    const k=(j*size+i)*4;
    if(bump) {
      const b=kind==='beef'?clamp(.57*n+.30*detail+.13*fine):clamp(.70*n+.24*detail+.06*fine);
      im.data[k]=im.data[k+1]=im.data[k+2]=b*255;
    }else {im.data[k]=color[0];im.data[k+1]=color[1];im.data[k+2]=color[2];}
    im.data[k+3]=255;
  }
  ctx.putImageData(im,0,0);
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=bump?THREE.NoColorSpace:THREE.SRGBColorSpace;
  map.anisotropy=8; map.wrapS=THREE.RepeatWrapping; map.wrapT=THREE.RepeatWrapping;
  if(kind==='beef') map.repeat.set(6,1);
  if(kind==='bread') map.repeat.set(2,1);
  return map;
}

type Profile = [number,number][];
function sculptedLathe(profile:Profile, rough:number, kind:'bread'|'beef'|'sauce'|'plain', seed=0) {
  const curve=new THREE.SplineCurve(profile.map(([r,y])=>new THREE.Vector2(r,y)));
  const points=curve.getPoints(50).map(p=>new THREE.Vector2(Math.max(.0001,p.x),p.y));
  const geo=new THREE.LatheGeometry(points,128);
  const pos=geo.getAttribute('position');
  const colors:number[]=[];
  for(let i=0;i<pos.count;i++){
    const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i),r=Math.hypot(x,z),a=Math.atan2(z,x);
    const v=(Math.sin(a*5+seed+y*5)*.37+Math.sin(a*13-y*7+seed)*.24+Math.sin(a*27+y*17+seed)*.16+Math.sin(a*53+y*35)*.09);
    const d=r*rough*v;
    const dy=rough*r*(Math.sin(a*6+seed)*.25+Math.sin(a*21+y*20)*.13);
    pos.setXYZ(i,x+Math.cos(a)*d,y+dy,z+Math.sin(a)*d);
    let tint=1; 
    if(kind==='bread'){
      tint=.77+.16*clamp((y+.08)/.42)+.035*Math.sin(a*7+y*20)+.016*Math.sin(a*23+y*52);
      colors.push(tint, tint*.985, tint*.95);
    }else if(kind==='beef'){
      tint=.85+.14*Math.sin(a*11+y*35+seed)+.07*Math.sin(a*29-y*32);
      colors.push(tint,tint*.96,tint*.92);
    }else { colors.push(1,1,1); }
  }
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.computeVertexNormals();
  return geo;
}
const domePoints:Profile = [[0,-.038],[.55,-.038],[.97,-.027],[1.11,-.006],[1.18,.055]];
for(let i=1;i<=22;i++){
  const theta=i/22*Math.PI/2;
  domePoints.push([1.18*Math.cos(theta),.055+.60*Math.sin(theta)]);
}
const heelPoints:Profile=[[0,-.155],[.60,-.155],[.94,-.15],[1.075,-.12],[1.13,-.055],[1.15,.025],[1.12,.105],[1.04,.155],[.65,.168],[0,.168]];
const beefPoints:Profile=[[0,-.145],[.65,-.148],[.96,-.142],[1.09,-.109],[1.15,-.055],[1.16,.015],[1.12,.093],[1.02,.128],[.72,.139],[0,.145]];
const saucePoints:Profile=[[0,-.018],[.79,-.018],[1.035,-.014],[1.075,.002],[1.05,.026],[.80,.034],[0,.034]];

function Seeds(){
  const ref=useRef<THREE.InstancedMesh>(null);
  const matrices=useMemo(()=>{
    const list:THREE.Matrix4[]=[];
    for(let i=0;i<70;i++){
      const a=i*2.399963+hash(i,2)*.22;
      const r=.08+.99*Math.sqrt((i+.5)/70)*(.91+.10*hash(i,4));
      const y=.055+.60*Math.sqrt(1-Math.pow(r/1.18,2));
      const dydr=-.60*r/(1.18*1.18*Math.sqrt(1-Math.pow(r/1.18,2)));
      const normal=new THREE.Vector3(-dydr*Math.cos(a),1,-dydr*Math.sin(a)).normalize();
      const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),normal);
      q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),hash(i,7)*TAU));
      const s=.8+hash(i,9)*.4;
      list.push(new THREE.Matrix4().compose(
        new THREE.Vector3(r*Math.cos(a),y,r*Math.sin(a)).addScaledVector(normal,.007),
        q,new THREE.Vector3(.050*s,.015*s,.020*s)));
    }
    return list;
  },[]);
  React.useLayoutEffect(()=>{if(ref.current){matrices.forEach((m,i)=>ref.current!.setMatrixAt(i,m));ref.current.instanceMatrix.needsUpdate=true;}},[matrices]);
  return <instancedMesh ref={ref} args={[undefined,undefined,matrices.length]} castShadow receiveShadow>
    <sphereGeometry args={[1,10,7]} />
    <meshStandardMaterial color="#e9c28a" roughness={.71} />
  </instancedMesh>;
}
function Bun({type,top, maps}:{type:string;top:boolean;maps:MaterialMaps}){
  const geo=useMemo(()=>sculptedLathe(top?domePoints:heelPoints,.015,'bread',top?1:3),[top]);
  const color=type==='charcoal'?'#423a32':type==='brioche'?'#db9146':'#cc7c36';
  return <group>
    <mesh geometry={geo} castShadow receiveShadow>
      <meshStandardMaterial color={color} map={maps.bread} bumpMap={maps.breadBump} bumpScale={.045} vertexColors roughness={top?.57:.74} />
    </mesh>
    {top&&type==='sesame'&&<Seeds/>}
  </group>;
}
function Patty({index,maps}:{index:number;maps:MaterialMaps}){
  const geo=useMemo(()=>sculptedLathe(beefPoints,.066,'beef',index+2),[index]);
  const pieces=useMemo(()=>{
    const result:THREE.Matrix4[]=[];
    for(let i=0;i<285;i++){
      const a=i*2.399963;
      const rr=1.125+(hash(i,index)*.075-.0375);
      const h=(hash(i,12+index)-.5)*.22;
      const scale=.65+hash(i,4)*.55;
      result.push(new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a)*rr,h,Math.sin(a)*rr),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(hash(i,2),a,hash(i,8)*.55)),new THREE.Vector3(.027*scale,.025*scale,.028*scale)));
    }
    return result;
  },[index]);
  const ref=useRef<THREE.InstancedMesh>(null);
  React.useLayoutEffect(()=>{if(ref.current){pieces.forEach((m,i)=>{ref.current!.setMatrixAt(i,m);
    const c=new THREE.Color().setRGB(.35+hash(i,5)*.20,.18+hash(i,6)*.13,.10+hash(i,7)*.07);ref.current!.setColorAt(i,c);});
    ref.current.instanceMatrix.needsUpdate=true;if(ref.current.instanceColor)ref.current.instanceColor.needsUpdate=true;}},[pieces]);
  return <group>
    <mesh geometry={geo} castShadow receiveShadow>
      <meshStandardMaterial color="#704127" map={maps.beef} bumpMap={maps.beefBump} bumpScale={.08} vertexColors roughness={.94}/>
    </mesh>
    <instancedMesh ref={ref} args={[undefined,undefined,pieces.length]} castShadow receiveShadow>
      <icosahedronGeometry args={[1,1]} />
      <meshStandardMaterial color="#845138" roughness={.98}/>
    </instancedMesh>
  </group>;
}
function cheeseGeometry(){
  const n=34,positions:number[]=[],uv:number[]=[],idx:number[]=[];
  for(let z=0;z<=n;z++)for(let x=0;x<=n;x++){
    const u=x/n,v=z/n,px=(u-.5)*2.13,pz=(v-.5)*2.13,r=Math.hypot(px,pz);
    const drop=-.23*Math.pow(clamp((r-1.12)/.39),.8);
    const wave=.025*Math.sin(px*7+pz*8)+.014*Math.sin(px*15-pz*6);
    const cornerPull=1-.075*clamp((r-1.18)/.32);
    positions.push(px*cornerPull*(1-.014*Math.cos(v*TAU)),.035+drop+wave*clamp((r-.85)/.5),pz*cornerPull*(1+.012*Math.sin(u*TAU)));
    uv.push(u,v);
    if(x<n&&z<n){const a=z*(n+1)+x,b=a+1,c=a+n+1,d=c+1;idx.push(a,c,b,b,c,d);}
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geo.setIndex(idx);geo.computeVertexNormals();
  return geo;
}
function Cheese({type,rotation,maps}:{type:string;rotation:number;maps:MaterialMaps}){
  const geo=useMemo(cheeseGeometry,[]);
  const color=choices.cheese.find(c=>c.id===type)!.color;
  return <group rotation={[0,rotation,0]}>
    <mesh geometry={geo} castShadow receiveShadow>
      <meshStandardMaterial color={color} map={maps.cheese} side={THREE.DoubleSide} roughness={.46}/>
    </mesh>
    <mesh geometry={geo} position={[0,-.014,0]} castShadow receiveShadow>
      <meshStandardMaterial color={color} side={THREE.DoubleSide} roughness={.57}/>
    </mesh>
    {type==='pepper'&&Array.from({length:24},(_,i)=>{
      const x=(hash(i,4)-.5)*1.75,z=(hash(i,8)-.5)*1.75;
      return <mesh key={i} position={[x,.035,z]} rotation={[-Math.PI/2,0,i]}><circleGeometry args={[.017+hash(i,9)*.012,5]}/><meshStandardMaterial color={i%3?'#98763b':'#a75237'} side={THREE.DoubleSide}/></mesh>;
    })}
  </group>;
}
function leafGeometry(seed:number){
  const rows=18,cols=144,positions:number[]=[],uv:number[]=[],idx:number[]=[],colors:number[]=[];
  for(let j=0;j<=rows;j++){
    const t=j/rows;
    for(let i=0;i<=cols;i++){
      const u=i/cols,a=u*TAU;
      const radius=1.15+.1*Math.sin(a*5+seed)+.085*Math.sin(a*9-seed)+.04*Math.sin(a*17+seed);
      const r=t*radius, fringe=Math.pow(t,4);
      const y=.018*Math.sin(a*4+seed)*t + fringe*(.07*Math.sin(a*11+seed)+.043*Math.sin(a*25-seed)+.025*Math.sin(a*43))+.03*t;
      positions.push(r*Math.cos(a),y,r*Math.sin(a));uv.push(u,t);
      const c=new THREE.Color().setHSL(.225+.027*Math.sin(a*5+seed)+.015*t,.55+.15*t,.28+.12*t+.047*Math.cos(a*16+seed)*t);
      colors.push(c.r,c.g,c.b);
      if(j<rows&&i<cols){const p=j*(cols+1)+i,q=p+cols+1;idx.push(p,p+1,q,p+1,q+1,q);}
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));g.setIndex(idx);g.computeVertexNormals();return g;
}
function Lettuce({maps}:{maps:MaterialMaps}){
  const geos=useMemo(()=>[leafGeometry(1),leafGeometry(4)],[]);
  return <group>{geos.map((g,i)=><mesh key={i} geometry={g} position={[0,.025*i,0]} rotation={[0,i*1.3+.2,0]} castShadow receiveShadow>
    <meshStandardMaterial color="#b4d28c" vertexColors map={maps.lettuce} bumpMap={maps.lettuceBump} bumpScale={.025} roughness={.8} side={THREE.DoubleSide}/>
  </mesh>)}</group>;
}
function tomatoTexture(){
  const c=document.createElement('canvas');c.width=c.height=384;const x=c.getContext('2d')!;
  const s=192; const grad=x.createRadialGradient(s,s,25,s,s,192);
  grad.addColorStop(0,'#f9a169');grad.addColorStop(.25,'#f55a36');grad.addColorStop(.81,'#dd371e');grad.addColorStop(.92,'#f16b3c');grad.addColorStop(1,'#b71612');
  x.fillStyle=grad;x.fillRect(0,0,384,384);
  for(let i=0;i<6;i++){
    const a=i*TAU/6;
    x.save();x.translate(s,s);x.rotate(a);
    x.fillStyle='#bc3519';x.beginPath();x.ellipse(98,0,64,44,0,0,TAU);x.fill();
    x.fillStyle='#e98641';x.beginPath();x.ellipse(99,0,54,34,0,0,TAU);x.fill();
    for(let j=0;j<8;j++){
      const px=60+hash(j,i)*83,py=(hash(j,i+5)-.5)*46;
      x.fillStyle='#edc578';x.beginPath();x.ellipse(px,py,8,3.2,hash(j,i+8)*TAU,0,TAU);x.fill();
    }x.restore();
  }
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t;
}
function Tomatoes(){
  const texture=useMemo(tomatoTexture,[]);
  return <group rotation={[0,.55,0]}>{[-.4,.4].map((x,i)=><mesh key={i} position={[x,.015*i,(i-.5)*.2]} rotation={[.035*(i?1:-1),0,.04]} castShadow receiveShadow>
    <cylinderGeometry args={[.70,.69,.105,64,1]}/>
    <meshStandardMaterial attach="material-0" color="#d33d22" roughness={.43} metalness={0}/>
    <meshStandardMaterial attach="material-1" map={texture} roughness={.48}/>
    <meshStandardMaterial attach="material-2" map={texture} roughness={.48}/>
  </mesh>)}</group>;
}
function Sauce({type,maps}:{type:string;maps:MaterialMaps}){
  const g=useMemo(()=>sculptedLathe(saucePoints,.035,'sauce',5),[]);
  const color=choices.sauce.find(c=>c.id===type)!.color;
  return <group>
    <mesh geometry={g} castShadow receiveShadow><meshStandardMaterial color={color} map={maps.sauce} roughness={.42}/></mesh>
    {Array.from({length:9},(_,i)=>{
      const a=i*TAU/9+.15*hash(i,2);const r=1.03;
      return <mesh key={i} position={[Math.cos(a)*r,-.032,Math.sin(a)*r]} scale={[.063,.021+hash(i,2)*.018,.062]} castShadow receiveShadow><sphereGeometry args={[1,12,8]}/><meshStandardMaterial color={color} roughness={.43}/></mesh>;
    })}
  </group>;
}
type MaterialMaps=ReturnType<typeof useMaterialMaps>;
let cachedMaps: ReturnType<typeof buildMaterialMaps> | undefined;
function buildMaterialMaps(){
  return {
    bread:surfaceTexture('bread'),breadBump:surfaceTexture('bread',true),
    beef:surfaceTexture('beef'),beefBump:surfaceTexture('beef',true),
    cheese:surfaceTexture('cheese'),
    lettuce:surfaceTexture('lettuce'),lettuceBump:surfaceTexture('lettuce',true),
    sauce:surfaceTexture('sauce'),
  };
}
function useMaterialMaps(){ return useMemo(()=>cachedMaps ??= buildMaterialMaps(),[]); }
// Original, lightweight sound effects; browsers require a user gesture to unlock audio.
let audio: AudioContext | undefined;
function unlockAudio(){
  try { audio ??= new AudioContext(); if(audio.state==='suspended') void audio.resume().catch(()=>{}); } catch { /* Audio is optional. */ }
}
function playLanding(index:number){
  if(!audio || audio.state!=='running') return;
  const ctx=audio, now=ctx.currentTime;
  const gain=ctx.createGain(), tone=ctx.createOscillator();
  tone.type='sine'; tone.frequency.setValueAtTime(155+index*9,now); tone.frequency.exponentialRampToValueAtTime(55+index*3,now+.12);
  gain.gain.setValueAtTime(.001,now); gain.gain.exponentialRampToValueAtTime(.12,now+.012); gain.gain.exponentialRampToValueAtTime(.001,now+.19);
  tone.connect(gain); gain.connect(ctx.destination); tone.start(now); tone.stop(now+.20);
  tone.onended=()=>{tone.disconnect();gain.disconnect();};
}
function Layer({y,index,exploded,children}:{y:number;index:number;exploded:boolean;children:React.ReactNode}){
  const ref=useRef<THREE.Group>(null);
  const elapsed=useRef(0);
  const landed=useRef(false);
  const reduced=useMemo(()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches,[]);
  useFrame((_,dt)=>{
    if(!ref.current)return;
    elapsed.current+=Math.min(dt,.25);
    const t= reduced || exploded ? 1 : clamp((elapsed.current-index*.13)/.48);
    if(t>=1 && !landed.current){landed.current=true;if(!reduced)playLanding(index);}
    const ease=1-Math.pow(1-t,3);
    const target=y+(exploded?(index-4)*.21:0);
    ref.current.visible=t>0;
    ref.current.position.y=t<1?y+2.1*(1-ease):THREE.MathUtils.damp(ref.current.position.y,target,9,dt);
    ref.current.rotation.y=(1-ease)*.32;
    ref.current.scale.setScalar(1-.12*(1-ease));
  });
  return <group ref={ref} position={[0,y+2.1,0]} visible={false}>{children}</group>;
}
function Burger({values,exploded}:{values:Selection;exploded:boolean}){
  const ref=useRef<THREE.Group>(null);const {viewport}=useThree(); const maps=useMaterialMaps();
  useFrame((_,dt)=>{
    if(!ref.current)return;
    const fit=Math.min(1,viewport.width/3.45,viewport.height/4.1)*(exploded?.76:1);
    const target=THREE.MathUtils.damp(ref.current.scale.x,fit,7,dt);
    ref.current.scale.setScalar(target);
    ref.current.position.y=THREE.MathUtils.damp(ref.current.position.y,exploded?.04:-.02,7,dt);
  });
  return <group ref={ref} rotation={[0,-.24,0]}>
    <Layer y={-.82} index={0} exploded={exploded}><Bun type={values.bun} top={false} maps={maps}/></Layer>
    <Layer y={-.63} index={1} exploded={exploded}><Sauce type={values.sauce} maps={maps}/></Layer>
    <Layer y={-.575} index={2} exploded={exploded}><Lettuce maps={maps}/></Layer>
    <Layer y={-.405} index={3} exploded={exploded}><Patty index={0} maps={maps}/></Layer>
    <Layer y={-.25} index={4} exploded={exploded}><Cheese type={values.cheese} rotation={.19} maps={maps}/></Layer>
    <Layer y={-.09} index={5} exploded={exploded}><Patty index={1} maps={maps}/></Layer>
    <Layer y={.055} index={6} exploded={exploded}><Cheese type={values.cheese} rotation={-.40} maps={maps}/></Layer>
    <Layer y={.145} index={7} exploded={exploded}><Tomatoes/></Layer>
    <Layer y={.235} index={8} exploded={exploded}><Sauce type={values.sauce} maps={maps}/></Layer>
    <Layer y={.275} index={9} exploded={exploded}><Bun type={values.bun} top maps={maps}/></Layer>
  </group>;
}
function BurgerScene({values,exploded}:{values:Selection;exploded:boolean}){
  return <Canvas shadows camera={{position:[3.15,1.47,5.65],fov:34,near:.1,far:50}} dpr={[1,1.5]}
    gl={{antialias:true,alpha:true,powerPreference:'high-performance'}}
    onCreated={({gl})=>{gl.toneMapping=THREE.ACESFilmicToneMapping;gl.toneMappingExposure=1.08;}}>
    <ambientLight intensity={.55}/>
    <directionalLight position={[3,5,4]} intensity={2.6} color="#fff3db" castShadow shadow-mapSize={[1024,1024]} shadow-normalBias={.025}>
      <orthographicCamera attach="shadow-camera" args={[-3,3,3,-3,.1,12]}/>
    </directionalLight>
    <directionalLight position={[-4,1,3]} intensity={.95} color="#f4e4d5"/>
    <directionalLight position={[-2,3,-3]} intensity={2.1} color="#ffd4a4"/>
    <Suspense fallback={null}>
      <Environment resolution={128}>
        <Lightformer form="rect" intensity={2.2} color="#fff1dd" position={[2,4,4]} scale={[4,3,1]} target={[0,0,0]}/>
        <Lightformer form="rect" intensity={.85} position={[-3,1,2]} scale={[2,4,1]} target={[0,0,0]}/>
        <Lightformer form="rect" intensity={1.7} color="#ffce9b" position={[1,4,-4]} scale={[3,2,1]} target={[0,0,0]}/>
      </Environment>
      <Burger values={values} exploded={exploded}/>
      <ContactShadows position={[0,exploded?-1.43:-1.035,0]} opacity={exploded?.25:.55} scale={4.2} blur={2.8} far={3} resolution={128} color="#100b08"/>
    </Suspense>
    <OrbitControls makeDefault target={[0,.02,0]} enablePan={false} enableZoom={false} enableDamping dampingFactor={.08} rotateSpeed={.65} minPolarAngle={Math.PI*.32} maxPolarAngle={Math.PI*.58}/>
  </Canvas>;
}
function App(){
  const [values,setValues]=useState<Selection>(defaults),[navOpen,setNavOpen]=useState(false);
  const [notice,setNotice]=useState(false);
  useEffect(()=>{
    const enable=()=>unlockAudio();
    window.addEventListener('pointerdown',enable); window.addEventListener('keydown',enable);
    return ()=>{window.removeEventListener('pointerdown',enable);window.removeEventListener('keydown',enable);};
  },[]);
  function set(key:Ingredient,id:string){setValues(v=>({...v,[key]:id}));setNotice(false);playLanding(4);}
  return <main>
    <nav>
      <a className="logo" href="#top" aria-label="Crave home"><span>✦</span> CRAVE</a>
      <div className={'navlinks'+(navOpen?' open':'')}>
        <a href="#menu" onClick={()=>setNavOpen(false)}>Menu</a><a href="#story" onClick={()=>setNavOpen(false)}>Our story</a><a className="order" href="#menu" onClick={()=>setNavOpen(false)}>Build your burger <span>↗</span></a>
      </div>
      <button className="menuBtn" aria-label={navOpen?'Close menu':'Open menu'} aria-expanded={navOpen} onClick={()=>setNavOpen(!navOpen)}>{navOpen?'×':'☰'}</button>
    </nav>
    <section className="hero" id="top">
      <div className="copy" id="story">
        <p className="eyebrow">Smash-built · Never ordinary</p>
        <h1>Built to<br/><em>be craved.</em></h1>
        <p className="lede">Big flavor, zero compromise. Meet the burger that refuses to be forgettable.</p>
        <a className="primary" href="#menu">Customize your burger <span>↗</span></a>
        <div className="social"><span>●</span> @craveburger <span className="line"/> <small>Scroll to discover ↓</small></div>
      </div>
      <div className="stage">
        <div className="stage-glow" aria-hidden="true"/>
        <div className="stamp" aria-hidden="true">THE<br/><b>GOOD</b><br/>STUFF</div>
        <div className="scene" aria-label="Interactive 3D burger, drag to rotate"><BurgerScene values={values} exploded={false}/></div>
        <div className="stage-tools">
          <div className="hint">DRAG TO ROTATE <span>↔</span></div>
        </div>
      </div>
    </section>
    <section className="custom" id="menu">
      <div><p className="eyebrow">Make it yours</p><h2>Your stack.<br/><em>Your rules.</em></h2><p className="custom-note">Build the signature double with your own combination.</p></div>
      <div className="controls">{(Object.keys(choices) as Ingredient[]).map((key,i)=><div className="control" key={key}><label>{'0'+(i+1)} <b>{key}</b></label><div className="pills">{choices[key].map(item=><button className={values[key]===item.id?'selected':''} aria-pressed={values[key]===item.id} onClick={()=>set(key,item.id)} key={item.id}><i style={{background:item.color}}/>{item.label}</button>)}</div></div>)}</div>
      <div className="price"><span>CRAVE SIGNATURE</span><strong>$12.90</strong><a className="primary" href="#top" onClick={()=>setNotice(true)}>View your burger ↑</a><button className="reset" onClick={()=>{setValues({...defaults});setNotice(false);}}>Reset selection</button>{notice&&<small role="status">Your custom stack is ready to preview.</small>}</div>
    </section>
    <footer><span>© 2026 CRAVE BURGER CO.</span><span>MADE LOUD. SERVED HOT.</span><span>Independent 3D concept · Fatma ElZahraa Ahmed</span></footer>
  </main>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
