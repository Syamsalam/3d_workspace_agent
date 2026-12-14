import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { resolve } from 'node:path';
import { InstancedMesh } from 'three';
import { roles, type Run } from '../shared/office.ts';
import { compileRecipe } from '../shared/office-drawing.ts';
import officeArt from '../web/src/office-art.json' with { type: 'json' };
import { makeOffice } from '../web/src/diorama.ts';

test('Hermes masterplan controls footprint, architecture, desk poses and meeting anchor',()=>{
  const {model,people,dispose}=makeOffice();
  expect(model.name).toBe(officeArt.design.title); expect(people).toHaveLength(roles.length);
  expect(officeArt.design.stations.map(station=>station.role)).toEqual(roles.map(role=>role.id));
  expect(officeArt.authoring.schema).toBe(2);expect(officeArt.authoring.conceptPromptSha256).not.toBe(officeArt.authoring.fabricationPromptSha256);
  expect(officeArt.design.outline.length).toBeGreaterThan(4);for(const zone of officeArt.design.zones)expect(model.getObjectByName(`zone:${zone.id}`)).toBeDefined();
  const meeting=model.getObjectByName('meeting')!;expect([meeting.position.x,meeting.position.z]).toEqual(officeArt.design.meeting.at);
  const geometryCount=(name:string)=>model.getObjectByName(name)!.children.reduce((sum,mesh)=>sum+(mesh instanceof InstancedMesh?mesh.count:0),0);
  expect(geometryCount('site')).toBe(compileRecipe(officeArt.drawing,null).length);expect(geometryCount('meeting')).toBe(compileRecipe(officeArt.drawing,'meeting').length);
  for(const station of officeArt.design.stations){
    const desk=model.getObjectByName(`desk:${station.role}`)!;expect([desk.position.x,desk.position.z]).toEqual(station.at);expect(desk.rotation.y).toBeCloseTo(station.yaw*Math.PI/180);
    const prop=desk.getObjectByName(`prop:${station.role}`);
    expect(prop?.userData.label).toBe(station.object);
    const count=prop?.children.reduce((sum,mesh)=>sum+(mesh instanceof InstancedMesh?mesh.count:0),0);
    expect(count).toBe(compileRecipe(officeArt.drawing,station.role).length);
  }
  dispose();
});

function colors(image: Buffer, area?:{x:number;y:number;width:number;height:number}) {
  const {width,height,data}=PNG.sync.read(image); const palette=new Set<string>(); let foreground=0;
  const bounds=area??{x:0,y:0,width,height};const top=Math.floor(bounds.y)+8,left=Math.floor(bounds.x)+8;
  for(let row=top;row<Math.min(height,bounds.y+bounds.height)-8;row+=4)for(let col=left;col<Math.min(width,bounds.x+bounds.width)-8;col+=4){const offset=(row*width+col)*4;const [red,green,blue]=data.subarray(offset,offset+3);palette.add(`${red>>4}:${green>>4}:${blue>>4}`);if(Math.max(red,green,blue)-Math.min(red,green,blue)>26 && Math.min(red,green,blue)<185)foreground++;}
  return {palette:palette.size,foreground};
}
for(const size of [{name:'desktop',width:1440,height:900},{name:'mobile',width:390,height:844}])test(`office renders and operates: ${size.name}`,async({page})=>{
  await page.setViewportSize(size);const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message)); await page.goto('/');
  await expect(page.getByText('Terhubung',{exact:true})).toBeVisible(); const scene=page.getByTestId('scene');const canvas=scene.getByTestId('pavilion-drawing');await expect(canvas).toBeVisible();
  await expect(scene).toHaveAccessibleName(`Denah 3D: ${officeArt.design.title}`);
  await expect(scene.getByTitle(`Desain visual: ${officeArt.authoring.agent}`)).toContainText(officeArt.design.title);
  await expect.poll(async()=>colors(await canvas.screenshot()).foreground).toBeGreaterThan(300);
  const first=await canvas.screenshot();expect(colors(first).palette).toBeGreaterThan(40);
  const bounds=await canvas.boundingBox();expect(bounds).not.toBeNull();
  const captured=await page.screenshot({path:resolve('test-results',`office-${size.name}.png`),fullPage:true,scale:'css'});
  expect(colors(captured,bounds!).foreground).toBeGreaterThan(colors(first).foreground*.65);
  const wing=officeArt.design.zones.find(item=>officeArt.design.stations.some(seat=>seat.zone===item.id))!;
  await page.getByRole('button',{name:wing.name,exact:true}).click();await expect(scene.locator('.desk-pin:not(.meeting-pin)')).toHaveCount(officeArt.design.stations.filter(station=>station.zone===wing.id).length);
  await expect(scene.locator('.drawing-id')).toContainText(wing.name);await page.getByRole('button',{name:'Tampak atas'}).click();await expect(page.getByRole('button',{name:'Tampak atas'})).toHaveAttribute('aria-pressed','true');await page.getByRole('button',{name:'Reset kamera'}).click();
  await page.getByRole('button',{name:'Putar kamera'}).click();await expect.poll(async()=>Math.abs(colors(await canvas.screenshot()).foreground-colors(first).foreground)).toBeGreaterThan(8);
  await page.getByRole('button',{name:'Tambah zoom'}).click();await expect(page.getByText('115%',{exact:true})).toBeVisible();await page.getByRole('button',{name:'Reset kamera'}).click();
  for (const [index,role] of roles.entries()) { const pin=page.getByRole('button',{name:`Meja ${index+1}: ${role.name}`,exact:true});await expect(pin).toHaveAttribute('title',`${role.person} / ${officeArt.design.stations[index].object}`);await pin.click();await expect(page.getByRole('heading',{name:role.person,exact:true})).toBeVisible(); }
  await page.getByRole('button',{name:'Direktori tim',exact:true}).click();await page.getByRole('button',{name:'Daftar',exact:true}).click();await expect(page.locator('.seat-list button')).toHaveCount(8);
  await page.getByRole('button',{name:'Mulai riset',exact:true}).click();await expect(page.getByRole('dialog')).toContainText('Agent-Reach');await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:'3D',exact:true}).click();await page.getByRole('button',{name:`Buka meja keputusan: ${officeArt.design.meeting.name}`,exact:true}).click();await expect(page.getByRole('heading',{name:'Belum ada kandidat proyek'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(errors).toEqual([]);
});
test('WebGL disabled leaves eight keyboard-accessible seats',async({page})=>{
  await page.addInitScript(()=>{const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(this:HTMLCanvasElement, type:string,...args:unknown[]){if(type.startsWith('webgl'))return null;return Reflect.apply(original,this,[type,...args]);} as typeof original;});
  await page.goto('/');await expect(page.locator('.seat-list button')).toHaveCount(8);const seat=page.locator('.seat-list button').first();await seat.focus();await page.keyboard.press('Enter');await expect(page.getByRole('heading',{name:'Ari',exact:true})).toBeVisible();
});

test('owner chooses candidate and separately confirms publication of tested SHA',async({page})=>{
  const actions:string[]=[];const sha='a'.repeat(40);let current:Run|null=null;
  const result:Run={id:'a4bf097a-8f07-42ea-bcde-625dd672d38d',topic:'Devtools global',stage:'ideas',status:'decision',created:new Date().toISOString(),notes:[],artifacts:{},logs:[],repairs:0,attempts:0,
    evidence:[{id:'one',source:'Ask HN',title:'Catatan migrasi terpencar',url:'https://news.ycombinator.com/item?id=1',excerpt:'',fetched:'2026-01-01'},{id:'two',source:'GitHub Issues',title:'Upgrade tidak terdokumentasi',url:'https://github.com/example/demo/issues/2',excerpt:'',fetched:'2026-01-02'}],
    candidates:[{id:'c83695f3-38a3-4f71-9055-49eb62882cba',status:'pending',title:'Ringkasan migrasi',audience:'Developer',problem:'Catatan terpencar',feature:'Ringkasan perubahan',alternative:'Cek manual',risk:'Bias sampel',evidenceIds:['one','two']}]};
  await page.route('**/api/office',route=>route.fulfill({json:{run:current,history:[]}}));
  await page.route('**/api/research',route=>{expect(route.request().postDataJSON()).toEqual({});actions.push('research');current=result;return route.fulfill({status:202,json:{id:result.id}});});
  await page.route('**/api/decision',route=>{const body=route.request().postDataJSON();actions.push(`${body.action}:${body.target.kind}:${body.target.repo}`);result.target=body.target;result.candidates[0].status='approved';result.stage='devops';result.status='review';result.review={revision:sha,qaRevision:sha,passed:true,diff:'+ fitur',base:'main',branch:'studio/example',report:'1 test passed'};return route.fulfill({json:{ok:true}});});
  await page.route('**/api/publish',route=>{actions.push(`publish:${route.request().postDataJSON().revision}`);result.status='published';result.pr='https://github.com/example/demo/pull/1';return route.fulfill({json:{ok:true}});});
  await page.goto('/');await page.getByRole('button',{name:'Mulai riset',exact:true}).click();await page.getByRole('button',{name:'Jalankan riset'}).click();await expect(page.getByRole('heading',{name:'Ringkasan migrasi'})).toBeVisible();await expect(page.getByRole('link',{name:/Catatan migrasi terpencar/})).toBeVisible();
  await page.getByRole('button',{name:'Pilih proyek'}).click();await page.getByRole('combobox',{name:'Tujuan',exact:true}).selectOption('existing');await page.getByLabel('Pemilik / nama repo').fill('example/demo');await page.getByLabel('Base branch (opsional)').fill('main');expect(actions).toEqual(['research']);
  await page.getByRole('button',{name:'Setujui proyek'}).click();await expect(page.getByText('+ fitur')).toBeVisible();await page.getByRole('button',{name:'Tinjau publikasi PR'}).click();expect(actions).toEqual(['research','approve:existing:example/demo']);
  await page.getByRole('button',{name:'Setujui dan buka PR'}).click();await expect(page.getByRole('link',{name:'Buka pull request'})).toHaveAttribute('href','https://github.com/example/demo/pull/1');expect(actions.at(-1)).toBe(`publish:${sha}`);
});

test('empty PM result explains why and lets the owner deepen that research round',async({page})=>{
  const run:Run={id:'a4bf097a-8f07-42ea-bcde-625dd672d38d',topic:'Devtools global',stage:'ideas',status:'closed',created:new Date().toISOString(),notes:[],artifacts:{},logs:[],repairs:0,attempts:0,candidates:[],evidence:[],research:{evidenceIds:[],summary:'Belum ada dua laporan untuk hambatan ini.'}};
  const actions:unknown[]=[];await page.route('**/api/office',route=>route.fulfill({json:{run,history:[]}}));
  await page.route('**/api/deepen',route=>{actions.push(route.request().postDataJSON());run.status='running';run.stage='collect';run.research={focus:'Pencarian alternatif PM',evidenceIds:[]};return route.fulfill({status:202,json:{id:run.id}});});
  await page.goto('/');await page.getByRole('button',{name:'Meja keputusan',exact:true}).click();await expect(page.getByText('Belum ada dua laporan untuk hambatan ini.')).toBeVisible();
  await page.getByRole('button',{name:'Perdalam pencarian'}).click();await page.getByRole('button',{name:'Jalankan riset'}).click();
  await expect(page.getByText('Fokus pencarian: Pencarian alternatif PM')).toBeVisible();expect(actions).toEqual([{id:run.id}]);
});