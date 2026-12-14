export const paintNames = ['ink','paper','base','floor','frame','surface','upholstery','foliage','glass','accent','secondary','highlight'] as const;
export type Paint = typeof paintNames[number] | 'shirt' | 'skin' | 'hair';
export type Vector = [number,number,number];
export type Footprint = [number,number][];
export type Form = 'box'|'soft'|'cyl'|'ball'|'leaf'|'cone'|'half'|'ring';
export type Solid = { form:Form; at:Vector; size:Vector; turn:Vector; paint:Paint };
export type Drawing = { kits:Record<string, unknown[]>; site:unknown[] };
const forms = new Set<Form>(['box','soft','cyl','ball','leaf','cone','half','ring']);
const paints = new Set<string>([...paintNames,'shirt','skin','hair']);
const rad = Math.PI/180;
type Pose = { at:Vector; yaw:number; scale:number };
const identity:Pose = {at:[0,0,0],yaw:0,scale:1};

function requireValue(ok:unknown, message:string): asserts ok { if(!ok) throw Error(`Drawing: ${message}`); }
function number(value:unknown, low=-40, high=40):number {
  requireValue(typeof value==='number' && Number.isFinite(value) && value>=low && value<=high,`coordinate ${String(value)}`); return value;
}
function point(pose:Pose, horizontal:number, height:number, depth:number):Vector {
  const cosine=Math.cos(pose.yaw*rad), sine=Math.sin(pose.yaw*rad);
  return [pose.at[0]+(horizontal*cosine+depth*sine)*pose.scale,pose.at[1]+height*pose.scale,pose.at[2]+(depth*cosine-horizontal*sine)*pose.scale];
}
export function compileRecipe(drawing:Drawing, recipe:string|null):Solid[] {
  const output:Solid[]=[];let visited=0;
  const active=new Set<string>();
  function kit(name:unknown,pose:Pose,level:number) {
    requireValue(typeof name==='string' && Object.hasOwn(drawing.kits,name) && !active.has(name),`unknown or circular kit ${String(name)}`);
    const commands=drawing.kits[name];requireValue(Array.isArray(commands) && commands.length>0 && commands.length<=250,`kit ${name}`);
    active.add(name);for(const command of commands) walk(command,pose,level);active.delete(name);
  }
  function solid(form:Form,at:Vector,size:Vector,turn:Vector,pigment:unknown,pose:Pose) {
    requireValue(typeof pigment==='string' && paints.has(pigment),`unknown paint ${String(pigment)}`);
    requireValue(output.length<2500 && at.every(value=>Math.abs(value)<55) && size.every(value=>value>0 && value*pose.scale<=65),'solid outside fabrication budget');
    output.push({form,at,size:size.map(value=>value*pose.scale) as Vector,turn:[turn[0],turn[1]+pose.yaw,turn[2]],paint:pigment as Paint});
  }
  function walk(raw:unknown,pose:Pose,level:number) {
    requireValue(++visited<=9000 && level<=16,'recipe expansion is too large');
    requireValue(Array.isArray(raw) && typeof raw[0]==='string','expected command tuple');
    const [op,...args]=raw;
    const num=(index:number,low?:number,high?:number)=>number(args[index],low,high);
    if(forms.has(op as Form)) {
      requireValue(args.length===7 || args.length===10,`${op} needs center, size, pigment and optionally three angles`);
      solid(op as Form,point(pose,num(0),num(1),num(2)),[num(3,.001,50),num(4,.001,50),num(5,.001,50)],args.length===10?[num(7,-720,720),num(8,-720,720),num(9,-720,720)]:[0,0,0],args[6],pose);
    } else if(op==='use') {
      requireValue(args.length===5 || args.length===6,'use tuple');
      kit(args[0],{at:point(pose,num(1),num(2),num(3)),yaw:pose.yaw+num(4,-720,720),scale:pose.scale*(args.length===6?num(5,.05,8):1)},level+1);
    } else if(op==='row' || op==='fan') {
      requireValue(args.length===(op==='row'?5:3),`${op} tuple`);const count=num(0,1,24);requireValue(Number.isInteger(count),'integer repeat count');
      for(let index=0;index<count;index++)walk(args.at(-1),op==='row'?{...pose,at:point(pose,index*num(1),index*num(2),index*num(3))}:{...pose,yaw:pose.yaw+index*num(1,-360,360)},level+1);
    } else if(op==='beam') {
      requireValue(args.length===8,'beam tuple');const start=[num(0),num(1),num(2)],end=[num(3),num(4),num(5)];const [dx,dy,dz]=end.map((value,index)=>value-start[index]);const thickness=num(6,.001,4);
      solid('box',point(pose,start[0]+dx/2,start[1]+dy/2,start[2]+dz/2),[thickness,Math.hypot(dx,dy,dz),thickness],[Math.atan2(Math.hypot(dx,dz),dy)/rad,Math.atan2(dx,dz)/rad,0],args[7],pose);
    } else if(op==='frame') {
      requireValue(args.length===7 || args.length===8,'frame tuple');const width=num(3,.02,36),depth=num(4,.02,36),thickness=num(5,.001,4);requireValue(thickness<Math.min(width,depth)/2,'frame opening');
      const local={...pose,at:point(pose,num(0),num(1),num(2)),yaw:pose.yaw+(args.length===8?num(7,-720,720):0)};
      for(const side of [-1,1]){
        solid('box',point(local,0,0,side*(depth-thickness)/2),[width,thickness,thickness],[0,0,0],args[6],local);
        solid('box',point(local,side*(width-thickness)/2,0,0),[thickness,thickness,depth-thickness*2],[0,0,0],args[6],local);
      }
    } else throw Error(`Drawing: unknown shape ${op}`);
  }
  if(recipe===null){requireValue(Array.isArray(drawing.site) && drawing.site.length>0 && drawing.site.length<=250,'site');for(const command of drawing.site)walk(command,identity,0);}
  else kit(recipe,identity,0);
  return output;
}