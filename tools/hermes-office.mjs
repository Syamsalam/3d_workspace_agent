import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { compileRecipe, paintNames } from '../shared/office-drawing.ts';

const execute = promisify(execFile);
const briefPath = fileURLToPath(new URL('./hermes-office-brief.md', import.meta.url));
const assetPath = fileURLToPath(new URL('../web/src/office-art.json', import.meta.url));
const fabricationPath = fileURLToPath(new URL('./hermes-fabrication-brief.md',import.meta.url));
const hashText = text => createHash('sha256').update(text).digest('hex');
const parseReply = text => JSON.parse(text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
const roleIds = ['pm','delivery','design','fullstack','mobile','qa','devops','rd'];
const label = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 100;

async function commission(prompt, replay=false) {
  const localHome=process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA,'OfficeAgent','HermesVisual');
  const home=process.env.HERMES_HOME ?? (localHome && existsSync(join(localHome,'bin','hermes.exe')) ? localHome : undefined);
  const program=process.env.HERMES_BIN ?? (home && existsSync(join(home,'bin','hermes.exe')) ? join(home,'bin','hermes.exe') : 'hermes');
  const winCopilot=(process.env.PATH || '').split(delimiter).map(dir=>join(dir,'copilot.exe')).find(path=>existsSync(path));
  const cache=join(localHome || tmpdir(),'studio-art-cache');
  const hash=hashText(prompt);const work=join(cache,'briefs',hash);const query='commission.md';
  if(replay) {
    const saved=JSON.parse(await readFile(join(cache,`${hash}.receipt.json`),'utf8'));
    assert(saved.promptSha256===hash && saved.agent==='Hermes Agent' && saved.provider==='copilot-acp');return saved;
  }
  await mkdir(work,{recursive:true});await writeFile(join(work,query),prompt);
  const env={...process.env,...(home?{HERMES_HOME:home}:{}),...(winCopilot?{HERMES_COPILOT_ACP_COMMAND:winCopilot}:{}),HERMES_COPILOT_ACP_ARGS:'--acp --stdio --disable-builtin-mcps --no-ask-user --deny-tool=shell --deny-tool=write',HERMES_NONINTERACTIVE:'1'};
  let result;
  try { result=await execute(program,['chat','--oneshot','--ignore-rules','--provider','copilot-acp','--model','copilot-acp','--toolsets','bot_room','--max-turns','2','--format','stream-json','--query-file',query],{cwd:work,env,encoding:'utf8',timeout:360000,maxBuffer:2_000_000,windowsHide:true}); }
  catch(error) {throw Error(`Hermes CLI did not complete (${error.code ?? 'unknown'}). Check the local Hermes profile, Copilot login and connectivity.`);}
  const events=result.stdout.trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));const last=events.at(-1);
  assert(last?.type==='result' && last.exit_code===0,'Hermes did not complete');assert(!events.some(event=>event.type==='tool_use'),'Visual commission must not invoke tools');
  const receipt={agent:'Hermes Agent',provider:'copilot-acp',promptSha256:hash,session:last.session_id,text:last.text};
  await writeFile(join(cache,`${hash}.receipt.json`),JSON.stringify(receipt),{mode:0o600});return receipt;
}

const roleAliases=[/^product manager\b/i,/^delivery lead\b/i,/^product designer\b/i,/^full[- ]stack\b/i,/^mobile\b/i,/^(qa|quality assurance)\b/i,/^devops\b/i,/^(r&d|data scien)/i];
const hex=value=>typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value);
const finite=(value,min,max)=>Number.isFinite(value) && value>=min && value<=max;
const planPoint=point=>Array.isArray(point) && point.length===2 && point.every(value=>finite(value,-24,24));
function inside([horizontal,depth],outline) {
  let enclosed=false;
  for(let index=0,previous=outline.length-1;index<outline.length;previous=index++) {
    const [left,back]=outline[previous], [right,front]=outline[index];
    if((front>depth)!==(back>depth) && horizontal<(left-right)*(depth-front)/(back-front)+right) enclosed=!enclosed;
  }
  return enclosed;
}
function validateConcept(design) {
  for(const key of ['title','premise','architecture','furniture','landmark']) assert(typeof design[key]==='string' && design[key].length>2 && design[key].length<=3500,`concept.${key}`);
  assert.deepEqual(Object.keys(design.palette).sort(),[...paintNames].sort());assert(Object.values(design.palette).every(hex));
  assert(Array.isArray(design.outline) && design.outline.length>=6 && design.outline.length<=24 && design.outline.every(planPoint));assert(finite(design.depth,.25,1));
  assert(design.zones.length>=3 && design.zones.length<=6);
  for(const zone of design.zones) assert(/^[a-z][a-z0-9_-]{0,32}$/.test(zone.id) && label(zone.name) && zone.outline.length>=3 && zone.outline.length<=24 && zone.outline.every(planPoint) && paintNames.includes(zone.color),'invalid zone');
  assert(new Set(design.zones.map(zone=>zone.id)).size===design.zones.length);
  assert(design.stations.length===roleIds.length);
  const stations=design.stations.map((station,index)=>{
    const role=roleIds[index];assert(station.role===role || roleAliases[index].test(station.role),`role ${index}: ${station.role}`);
    assert(label(station.object) && /^[a-z][a-z0-9_-]{0,32}$/.test(station.bench) && [station.shirt,station.skin,station.hair].every(hex),`station ${role}`);
    return {...station,role};
  });
  for(const anchor of [...stations,design.meeting]) {
    assert(planPoint(anchor.at) && inside(anchor.at,design.outline) && finite(anchor.yaw,-360,360),'anchor outside floor');
    const zone=design.zones.find(item=>item.id===anchor.zone);assert(zone && inside(anchor.at,zone.outline),`anchor outside ${anchor.zone}`);
  }
  for(const [index,station] of stations.entries()) for(const other of stations.slice(index+1)) assert(Math.hypot(station.at[0]-other.at[0],station.at[1]-other.at[1])>=2.55,'overlapping stations');
  assert(label(design.meeting.name) && typeof design.meeting.design==='string');
  assert(finite(design.camera.azimuth,-360,360) && finite(design.camera.elevation,25,55),'camera');
  assert(Array.isArray(design.light.from) && design.light.from.length===3 && design.light.from.every(value=>finite(value,-50,50)) && design.light.from[1]>0 && [design.light.sun,design.light.sky,design.light.bounce].every(hex),'light');
  return {...design,stations};
}

function validateDrawing(design,drawing) {
  assert(drawing && drawing.kits && Object.keys(drawing.kits).length<=100,'missing or oversized kit library');
  for(const key of Object.keys(drawing.kits))assert(/^[a-z][a-z0-9_-]{0,40}$/.test(key) && !['constructor','prototype'].includes(key),'invalid kit id');
  const instances=[null,'meeting',...design.stations.flatMap(station=>[station.bench,'chair','person',station.role])];
  let total=0;for(const name of instances){
    let parts;try{parts=compileRecipe(drawing,name);}catch(error){throw Error(`${name ?? 'site'}: ${error.message}`);}
    assert(parts.length>=(name===null?20:2),`empty ${name ?? 'site'}`);
    if(name===null || name==='meeting')assert(parts.every(part=>paintNames.includes(part.paint)),`material outside workstation: ${name}`);
    total+=parts.length;
  }
  assert(total<=6500,'scene instance budget exceeded');return total;
}

async function main() {
  const command=process.argv.slice(2).join(' ');
  assert(['','--concept','--concept --last','--fabricate','--last','--check'].includes(command),'Usage: node tools/hermes-office.mjs [--concept [--last]|--fabricate|--last|--check]');
  const brief=(await readFile(briefPath,'utf8')).replace(/\r\n/g,'\n');
  const template=(await readFile(fabricationPath,'utf8')).replace(/\r\n/g,'\n');
  const drawingPrompt=design=>`${template.trimEnd()}\n\nMASTERPLAN JSON:\n${JSON.stringify(design)}\n`;
  const metadata=(design,drawing)=>({schema:2,agent:'Hermes Agent',provider:'copilot-acp',conceptPromptSha256:hashText(brief),fabricationPromptSha256:hashText(drawingPrompt(design)),drawingSha256:hashText(JSON.stringify(drawing))});
  if(command==='--check'){
    const saved=JSON.parse(await readFile(assetPath,'utf8'));const design=validateConcept(saved.design);
    assert.deepEqual(saved.authoring,metadata(design,saved.drawing),'Asset does not match the two commission briefs');
    console.log(`Verified ${design.title}: ${design.zones.length} zones, 8 stations, ${validateDrawing(design,saved.drawing)} fabricated pieces.`);return;
  }
  const concept=await commission(brief,['--last','--concept --last','--fabricate'].includes(command));
  const design=validateConcept(parseReply(concept.text));
  if(command.startsWith('--concept')){console.log(`${design.title}: ${design.premise}\n${design.zones.map(zone=>zone.name).join(' / ')}; 8 stations.`);return;}
  const fabricated=await commission(drawingPrompt(design),command==='--last');
  const drawing=parseReply(fabricated.text);const total=validateDrawing(design,drawing);
  const temporary = `${assetPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary,JSON.stringify({authoring:metadata(design,drawing),design,drawing},null,2)+'\n',{flag:'wx'});
    await rename(temporary,assetPath);console.log(`Hermes Agent: ${design.title}, ${Object.keys(drawing.kits).length} kits, ${total} fabricated pieces.`);
  }finally{await rm(temporary,{force:true});}
}
if (resolve(process.argv[1] || '.') === fileURLToPath(import.meta.url)) main().catch(error=>{console.error(error.message);process.exitCode=1;});