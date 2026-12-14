import { Component, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { Box, Focus, Layers, Map, Minus, Navigation2, Plus, RotateCcw, RotateCw, Tags, Vote } from 'lucide-react';
import { roles, type RoleId } from '../../shared/office.ts';
import { cameraFor, floorEdition, makeOffice, meetingPin, plan, stationPin } from './diorama.ts';

type Props = { active?: RoleId; selected?: RoleId; select: (id: RoleId) => void; decide: () => void; fallback: () => void };
const renderOptions={alpha:true,antialias:true,powerPreference:'default'} as const;
class SceneGuard extends Component<{ children: ReactNode; fallback: () => void },{ bad: boolean }> {
  state = { bad: false }; static getDerivedStateFromError() { return { bad:true }; }
  componentDidCatch() { this.props.fallback(); }
  render() { return this.state.bad ? null : this.props.children; }
}
function Room({ camera, active, select, decide, fallback, display }: Pick<Props,'active'|'select'|'decide'|'fallback'> & { camera: THREE.OrthographicCamera; display:RefObject<HTMLCanvasElement|null> }) {
  const [office] = useState(makeOffice); const reduced=useRef(false); const set=useThree(state=>state.set),invalidate=useThree(state=>state.invalidate),gl=useThree(state=>state.gl);
  useLayoutEffect(() => { set({camera}); invalidate(); },[camera,set,invalidate]);
  useEffect(() => { const media=matchMedia('(prefers-reduced-motion: reduce)'); const update=()=>{reduced.current=media.matches;}; update(); media.addEventListener('change',update); return ()=>media.removeEventListener('change',update); },[]);
  useEffect(()=>()=>office.dispose(),[office]);
  const unavailable=useRef(fallback);unavailable.current=fallback;
  useEffect(()=>{
    const canvas=gl.domElement;let timer:number|undefined;
    const restored=()=>{window.clearTimeout(timer);gl.shadowMap.needsUpdate=true;invalidate();};
    const lost=(event:Event)=>{event.preventDefault();window.clearTimeout(timer);timer=window.setTimeout(()=>{if(canvas.isConnected && gl.getContext().isContextLost())unavailable.current();},4000);};
    gl.shadowMap.autoUpdate=false;restored();canvas.addEventListener('webglcontextlost',lost);canvas.addEventListener('webglcontextrestored',restored);
    return ()=>{window.clearTimeout(timer);canvas.removeEventListener('webglcontextlost',lost);canvas.removeEventListener('webglcontextrestored',restored);};
  },[gl,invalidate]);
  const lastFrame=useRef(-Infinity);
  useFrame(({clock,invalidate,scene,camera:currentCamera})=>{
    const surface=display.current;if(!surface || gl.getContext().isContextLost())return;
    const moving=Boolean(active) && !reduced.current;
    if(moving){invalidate();if(clock.elapsedTime-lastFrame.current<1/24)return;}
    lastFrame.current=clock.elapsedTime;
    office.people.forEach((person,index)=>{person.rotation.x=moving && active===roles[index].id?Math.sin(clock.elapsedTime*3)*.035:0;});
    gl.render(scene,currentCamera);const source=gl.domElement;
    if(surface.width!==source.width)surface.width=source.width;if(surface.height!==source.height)surface.height=source.height;
    const context=surface.getContext('2d',{willReadFrequently:true});if(!context){unavailable.current();return;}
    context.globalCompositeOperation='copy';context.drawImage(source,0,0);
  },1);
  function pick(event:ThreeEvent<PointerEvent|MouseEvent>):string|undefined {
    for(const hit of event.intersections){let part:THREE.Object3D|null=hit.object;while(part){if(part.userData.pick)return part.userData.pick;part=part.parent;}}
  }
  const [horizontal,height,depth]=plan.light.from;
  return <><hemisphereLight args={[plan.light.sky,plan.light.bounce,1.85]}/><directionalLight position={[horizontal,height,depth]} intensity={2.9} color={plan.light.sun} castShadow shadow-mapSize={[1024,1024]} shadow-camera-left={-15} shadow-camera-right={15} shadow-camera-top={15} shadow-camera-bottom={-15} shadow-normalBias={.021} shadow-bias={-.0002}/><directionalLight position={[-horizontal,7,-depth]} intensity={.88} color={plan.light.sky}/>
    <mesh rotation-x={-Math.PI/2} position-y={-plan.depth-.046} receiveShadow><planeGeometry args={[100,100]}/><shadowMaterial transparent opacity={.17} depthWrite={false}/></mesh>
    <primitive object={office.model} onPointerMove={(event:ThreeEvent<PointerEvent>)=>{gl.domElement.style.cursor=pick(event)?'pointer':'grab';}} onPointerOut={()=>{gl.domElement.style.cursor='grab';}} onClick={(event:ThreeEvent<MouseEvent>)=>{if(event.delta>4)return;const target=pick(event);if(!target)return;event.stopPropagation();if(target==='meeting')decide();else{const role=roles.find(item=>item.id===target);if(role)select(role.id);}}}/></>;
}
export function OfficeScene({ active, selected, select, decide, fallback }: Props) {
  const host=useRef<HTMLDivElement>(null),display=useRef<HTMLCanvasElement>(null); const [size,setSize]=useState({width:0,height:0}); const [zoom,setZoom]=useState(1); const [angle,setAngle]=useState(0); const [labels,setLabels]=useState(true);
  const [topView,setTopView]=useState(false),[zone,setZone]=useState<string>();const drag=useRef<{id:number;start:number;angle:number;turned:boolean}|null>(null);
  useLayoutEffect(()=>{const dom=host.current!; const resize=()=>setSize({width:dom.clientWidth,height:dom.clientHeight});resize();const observer=new ResizeObserver(resize);observer.observe(dom);return()=>observer.disconnect();},[]);
  const checked=useRef<HTMLCanvasElement|null>(null);
  function checkCanvas(canvas:HTMLCanvasElement|null){
    if(!canvas || canvas===checked.current)return;checked.current=canvas;
    try { if(canvas.getContext('webgl2',renderOptions))return; } catch {}
    queueMicrotask(fallback);
  }
  const camera=cameraFor(Math.max(1,size.width),Math.max(1,size.height),zoom,angle,topView,zone);
  const reset=()=>{setZoom(1);setAngle(0);setTopView(false);setZone(undefined);};
  const location=(coordinates:[number,number,number])=>{const point=new THREE.Vector3(...coordinates).project(camera);return {left:`${(point.x+1)*50}%`,top:`${(1-point.y)*50}%`};};
  function orbit(event:ReactPointerEvent<HTMLDivElement>){const grip=drag.current;if(!grip || grip.id!==event.pointerId)return;const delta=event.clientX-grip.start;if(!grip.turned && Math.abs(delta)<5)return;grip.turned=true;event.currentTarget.setPointerCapture(event.pointerId);setAngle((grip.angle-delta*.48)%360);}
  const area=plan.zones.find(item=>item.id===zone);
  return <><div className="scene pavilion-scene" role="region" aria-label={`Denah 3D: ${floorEdition.title}`} ref={host} data-testid="scene"
    onPointerDown={event=>{if(event.button===0 && event.target instanceof HTMLCanvasElement)drag.current={id:event.pointerId,start:event.clientX,angle,turned:false};}} onPointerMove={orbit}
    onPointerUp={event=>{if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}>
    <div className="drawing-id" title={`Desain visual: ${floorEdition.artist}`}><span className="plate-number">A / 02</span><span>{area?area.name:floorEdition.title}</span></div>
    <div className="scene-compass" title="Arah utara"><span>N</span><Navigation2 size={17} style={{transform:`rotate(${plan.camera.azimuth+angle}deg)`}}/></div>
    {size.width>0 && <SceneGuard fallback={fallback}><Canvas className="pavilion-engine" ref={checkCanvas} camera={camera} shadows="percentage" frameloop="demand" dpr={[1,1.4]} gl={renderOptions} onCreated={({gl})=>{gl.setClearColor(0x000000,0);gl.toneMapping=THREE.ACESFilmicToneMapping;gl.toneMappingExposure=1.03;}}><Room camera={camera} active={active} select={select} decide={decide} fallback={fallback} display={display}/></Canvas></SceneGuard>}
    <canvas ref={display} className="pavilion-drawing" data-testid="pavilion-drawing" aria-hidden="true"/>
    {labels && size.width>0 && plan.stations.map((station,index)=>!zone || zone===station.zone?<button key={station.role} className={`desk-pin ${selected===station.role?'chosen':''} ${active===station.role?'working':''}`} style={location(stationPin(index))} onClick={()=>select(roles[index].id)} title={`${roles[index].person} / ${floorEdition.objects[index]}`} aria-label={`Meja ${index+1}: ${roles[index].name}`}>{String(index+1).padStart(2,'0')}</button>:null)}
    {labels && (!zone || zone===plan.meeting.zone) && size.width>0 && <button className="desk-pin meeting-pin" style={location(meetingPin)} onClick={decide} title={plan.meeting.name} aria-label={`Buka meja keputusan: ${plan.meeting.name}`}><Vote size={14}/></button>}
    <div className="camera-readout"><span className="scale-bar" style={{width:2*size.width/(camera.right-camera.left)}}/>2 m</div><div className="camera-tools" aria-label="Kontrol kamera">
      <button title="Kurangi zoom" aria-label="Kurangi zoom" disabled={zoom<=.7} onClick={()=>setZoom(value=>Math.max(.7,+(value-.15).toFixed(2)))}><Minus/></button><span>{Math.round(zoom*100)}%</span><button aria-label="Tambah zoom" title="Tambah zoom" disabled={zoom>=1.9} onClick={()=>setZoom(value=>Math.min(1.9,+(value+.15).toFixed(2)))}><Plus/></button><i/>
      <button aria-label="Putar ke kiri" title="Putar ke kiri" onClick={()=>setAngle(value=>(value-45)%360)}><RotateCcw/></button><button aria-label="Putar kamera" title="Putar ke kanan" onClick={()=>setAngle(value=>(value+45)%360)}><RotateCw/></button><button aria-label="Tampak atas" title={topView?'Tampak isometrik':'Tampak atas'} aria-pressed={topView} onClick={()=>setTopView(value=>!value)}>{topView?<Box/>:<Map/>}</button><button aria-label="Reset kamera" title="Kembali ke seluruh paviliun" onClick={reset}><Focus/></button><button aria-label="Label meja" title="Nomor meja" aria-pressed={labels} onClick={()=>setLabels(value=>!value)}><Tags/></button>
    </div></div><div className="zone-strip" role="group" aria-label="Fokus zona"><Layers size={15}/>{plan.zones.map(item=><button key={item.id} aria-pressed={zone===item.id} onClick={()=>{setZone(zone===item.id?undefined:item.id);setZoom(1);}} title={`Fokus: ${item.name}`}><i style={{background:plan.palette[item.color as keyof typeof plan.palette]}}/>{item.name}</button>)}</div></>;
}