import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { compileRecipe, type Form, type Paint, type Solid, type Vector } from '../../shared/office-drawing.ts';
import { drawing, plan } from './office-plan.ts';

export { plan, floorEdition } from './office-plan.ts';
const {palette}=plan;
const rad=Math.PI/180;
const cache=new Map<string|null,Solid[]>();
function recipe(name:string|null) {
  if(!cache.has(name))cache.set(name,compileRecipe(drawing,name));return cache.get(name)!;
}
function section(annular:boolean) {
  const shape=new THREE.Shape();
  if(annular){shape.absarc(0,0,.5,0,Math.PI*2,false);const hole=new THREE.Path();hole.absarc(0,0,.39,0,Math.PI*2,true);shape.holes.push(hole);}
  else{shape.moveTo(-.5,0);shape.absellipse(0,0,.5,.5,Math.PI,Math.PI*2,false,0);shape.closePath();}
  const geom=new THREE.ExtrudeGeometry(shape,{depth:1,bevelEnabled:false,curveSegments:24}).rotateX(-Math.PI/2);
  geom.computeBoundingBox();const size=geom.boundingBox!.getSize(new THREE.Vector3());geom.center();geom.scale(1/size.x,1/size.y,1/size.z);return geom;
}
const shapes:Record<Form,THREE.BufferGeometry>={box:new THREE.BoxGeometry(),soft:new RoundedBoxGeometry(1,1,1,2,.14),cyl:new THREE.CylinderGeometry(.5,.5,1,24),ball:new THREE.SphereGeometry(.5,16,12),leaf:new THREE.IcosahedronGeometry(.5,0),cone:new THREE.ConeGeometry(.5,1,12),half:section(false),ring:section(true)};
const surfaces={solid:new THREE.MeshStandardMaterial({roughness:.79}),glass:new THREE.MeshStandardMaterial({roughness:.21,metalness:.08,transparent:true,opacity:.65,depthWrite:false}),lamp:new THREE.MeshStandardMaterial({roughness:.52,emissive:palette.highlight,emissiveIntensity:.25})};
const defaultPaint={...palette,shirt:palette.upholstery,skin:palette.surface,hair:palette.ink};
function kit(name:string|null,paints:Record<Paint,string>=defaultPaint) {
  const group=new THREE.Group();const batches=new Map<string,{form:Form;material:THREE.Material;parts:Solid[]}>();
  for(const solid of recipe(name)){
    const surface=solid.paint==='glass'?'glass':solid.paint==='highlight'?'lamp':'solid';const key=`${surface}:${solid.form}`;
    if(!batches.has(key))batches.set(key,{form:solid.form,material:surfaces[surface],parts:[]});batches.get(key)!.parts.push(solid);
  }
  const transform=new THREE.Object3D();const color=new THREE.Color();
  for(const {form,material,parts} of batches.values()){
    const mesh=new THREE.InstancedMesh(shapes[form],material,parts.length);
    parts.forEach((solid,index)=>{transform.position.set(...solid.at);transform.scale.set(...solid.size);transform.rotation.set(solid.turn[0]*rad,solid.turn[1]*rad,solid.turn[2]*rad,'YXZ');transform.updateMatrix();mesh.setMatrixAt(index,transform.matrix);mesh.setColorAt(index,color.set(paints[solid.paint]));});
    mesh.castShadow=material!==surfaces.glass;mesh.receiveShadow=true;mesh.computeBoundingSphere();group.add(mesh);
  }
  return group;
}
function footprint(points:number[][]) {
  const shape=new THREE.Shape();points.forEach(([horizontal,depth],index)=>index?shape.lineTo(horizontal,-depth):shape.moveTo(horizontal,-depth));shape.closePath();return shape;
}
function plate(points:number[][],bottom:number,thickness:number,color:THREE.ColorRepresentation) {
  const shape=footprint(points);const bevel=thickness>.08;
  const geom=thickness>0?new THREE.ExtrudeGeometry(shape,{depth:thickness,bevelEnabled:bevel,bevelSize:.038,bevelThickness:.023,bevelSegments:1}):new THREE.ShapeGeometry(shape);
  const mesh=new THREE.Mesh(geom.rotateX(-Math.PI/2),new THREE.MeshStandardMaterial({color,roughness:.87}));mesh.position.y=bottom;mesh.castShadow=bevel;mesh.receiveShadow=true;return mesh;
}
const floorHeight=.055;
export function stationPin(index:number):Vector {
  const station=plan.stations[index], angle=station.yaw*rad;return [station.at[0]+Math.sin(angle)*.72,1.94,station.at[1]+Math.cos(angle)*.72];
}
export const meetingPin:Vector=[plan.meeting.at[0]+Math.sin(plan.meeting.yaw*rad)*1.75,1.16,plan.meeting.at[1]+Math.cos(plan.meeting.yaw*rad)*1.75];
export function makeOffice(){
  const model=new THREE.Group();model.name=plan.title;const people:THREE.Group[]=[];
  const slabs=[plate(plan.outline,-plan.depth,plan.depth*.76,palette.base),plate(plan.outline,-plan.depth*.25,plan.depth*.25,palette.floor)];
  for(const zone of plan.zones){const surface=plate(zone.outline,.029,0,new THREE.Color(palette[zone.color as keyof typeof palette]).lerp(new THREE.Color(palette.floor),.36));surface.name=`zone:${zone.id}`;slabs.push(surface);}
  model.add(...slabs);const structure=kit(null);structure.name='site';structure.position.y=floorHeight;model.add(structure);
  const meeting=kit('meeting');meeting.name='meeting';meeting.userData.pick='meeting';meeting.position.set(plan.meeting.at[0],floorHeight,plan.meeting.at[1]);meeting.rotation.y=plan.meeting.yaw*rad;model.add(meeting);
  for(const station of plan.stations){
    const paint={...palette,shirt:station.shirt,skin:station.skin,hair:station.hair};const desk=kit(station.bench,paint);desk.name=`desk:${station.role}`;desk.userData.pick=station.role;desk.rotation.y=station.yaw*rad;desk.position.set(station.at[0],floorHeight,station.at[1]);
    const prop=kit(station.role,paint);prop.name=`prop:${station.role}`;prop.userData.label=station.object;prop.position.set(-.57,.90,.06);
    const chair=kit('chair',paint);chair.position.z=.79;const person=kit('person',paint);person.position.z=.79;person.name=`person:${station.role}`;people.push(person);
    desk.add(prop,chair,person);model.add(desk);
  }
  model.updateMatrixWorld(true);
  return {model,people,dispose(){model.traverse(object=>{if(object instanceof THREE.InstancedMesh)object.dispose();});for(const item of slabs){item.geometry.dispose();item.material.dispose();}}};
}

const fitPoints=(()=>{
  const all:THREE.Vector3[]=[];const zones=new Map<string,THREE.Vector3[]>();
  for(const [horizontal,depth] of plan.outline)for(const height of [-plan.depth-.025,.04])all.push(new THREE.Vector3(horizontal,height,depth));
  for(const zone of plan.zones)zones.set(zone.id,zone.outline.map(([horizontal,depth])=>new THREE.Vector3(horizontal,0,depth)));
  const unit=new THREE.Object3D(),root=new THREE.Object3D(),corner=new THREE.Vector3();
  function add(name:string|null,at:number[],yaw:number,zone?:string,local:Vector=[0,0,0]){
    root.rotation.y=yaw*rad;root.position.set(at[0],floorHeight,at[1]);root.updateMatrix();
    for(const part of recipe(name)){
      unit.position.set(part.at[0]+local[0],part.at[1]+local[1],part.at[2]+local[2]);unit.scale.set(...part.size);unit.rotation.set(part.turn[0]*rad,part.turn[1]*rad,part.turn[2]*rad,'YXZ');unit.updateMatrix();
      for(const horizontal of [-.5,.5])for(const height of [-.5,.5])for(const depth of [-.5,.5]){
        const sample=corner.set(horizontal,height,depth).applyMatrix4(unit.matrix).applyMatrix4(root.matrix).clone();all.push(sample);if(zone)zones.get(zone)!.push(sample);
      }
    }
  }
  add(null,[0,0],0);add('meeting',plan.meeting.at,plan.meeting.yaw,plan.meeting.zone);
  for(const station of plan.stations){add(station.bench,station.at,station.yaw,station.zone);add(station.role,station.at,station.yaw,station.zone,[-.57,.90,.06]);for(const member of ['chair','person'])add(member,station.at,station.yaw,station.zone,[0,0,.79]);}
  return {all,zones};
})();
export function cameraFor(width:number,height:number,zoom:number,angle:number,topView=false,zone?:string){
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,180);
  const azimuth=(plan.camera.azimuth+angle)*rad, elevation=(topView?88:plan.camera.elevation)*rad;
  camera.position.set(Math.sin(azimuth)*Math.cos(elevation)*52,Math.sin(elevation)*52,Math.cos(azimuth)*Math.cos(elevation)*52);camera.lookAt(0,0,0);camera.updateMatrixWorld();
  const corner=new THREE.Vector3();const bounds=new THREE.Box2();const projected=new THREE.Vector2();
  for(const point of (zone?fitPoints.zones.get(zone):null)??fitPoints.all){corner.copy(point).applyMatrix4(camera.matrixWorldInverse);bounds.expandByPoint(projected.set(corner.x,corner.y));}
  const w=Math.max(1,width),h=Math.max(1,height),top=h<350?33:39,bottom=h<350?40:43;
  const scale=Math.max(.01,Math.min(Math.max(1,w-32)/(bounds.max.x-bounds.min.x),Math.max(1,h-top-bottom)/(bounds.max.y-bounds.min.y)))*zoom;
  const center=bounds.getCenter(projected);const middle=center.y+(top-bottom)/(2*scale);
  camera.left=center.x-w/(2*scale);camera.right=center.x+w/(2*scale);camera.top=middle+h/(2*scale);camera.bottom=middle-h/(2*scale);camera.updateProjectionMatrix();
  return Object.assign(camera,{manual:true});
}