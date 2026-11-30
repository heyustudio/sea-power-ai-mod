import assert from 'node:assert/strict';import {test} from 'node:test';import {EventEmitter} from 'node:events';import {chmod,mkdir,mkdtemp,readFile,rm,symlink,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {dirname,join} from 'node:path';
import {ScenarioCatalog} from '../host/scenarios.ts';import {ScenarioLauncher} from '../host/scenario-launch.ts';import type {LiveSession} from '../host/live.ts';import {bridgeMarker} from '../host/desktop-launch.ts';
import {createHash} from 'node:crypto';import {legacyOpponent,opposingBriefs} from '../host/opposing-briefs.ts';

const sha256=(s:string)=>createHash('sha256').update(s).digest('hex');

test('all catalog briefs are bounded original orders pinned to distinct stock files',()=>{
  const entries=Object.entries(opposingBriefs);assert.equal(entries.length,47);
  for(const [path,[digest,orders]] of entries){assert.match(path,/^missions\/.+\.ini$/);assert.match(digest,/^[0-9a-f]{64}$/);assert.ok(orders.trim()&&orders.length<=4000,path);}
  assert.equal(new Set(entries.map(([,profile])=>profile[0])).size,entries.length);
});

test('stock catalog reads opening assets, excludes hidden/non-game entries and never returns private or future text',async t=>{
  const game=await mkdtemp(join(tmpdir(),'stock-catalog-'));t.after(()=>rm(game,{recursive:true,force:true}));
  const root=join(game,'Sea Power_Data/StreamingAssets/original/missions'),dir=join(root,'Intro');await mkdir(dir,{recursive:true});
  const add=async(path:string,data:string)=>{const f=join(root,path);await mkdir(dirname(f),{recursive:true});await writeFile(f,data);return f;};
  const content='[Mission]\nPlayerTaskforce=Taskforce2\n[Language_en]\nName=Visible scenario\nDescription=Opening summary\nTaskforce1StartMessage=Title|Hidden opening|Start\nTaskforce2StartMessage=Title|My side opening|Start\nTaskforce2LaterMessage=Future information\n';
  await add('Intro/_info.ini','[Language_en]\nName=Intro Scenarios\n[Language_en]\nName=Duplicate\n');
  await add('Intro/A.ini',content);await add('Intro/B.ini',content.replace('Visible scenario','Briefing with XML'));
  await add('Intro/B_briefing/BriefingText_en.xml','<StackPanel><TextBlock Text="Beginning &amp; setup"/><TextBlock><Run Text="Go ahead"/></TextBlock></StackPanel>');
  await add('Hidden/_info.ini','[General]\nHidden=True\n');await add('Hidden/Mission.ini',content);await add('Video Tutorials/Video.ini',content);
  await add('Intro/Not a scenario.ini','[Language_en]\nName=Not a scenario\n');await symlink(await add('Hidden/Other.ini',content),join(dir,'Link.ini'));
  const catalog=new ScenarioCatalog(game),list=await catalog.list();assert.equal(list.length,2);const a=list.find(v=>v.title==='Visible scenario')!,b=list.find(v=>v.title==='Briefing with XML')!;
  assert.deepEqual(Object.keys(a),['id','title','group','description']);assert.equal(a.group,'Intro Scenarios');assert.equal((await catalog.brief(a.id))?.briefing,'My side opening');
  assert.equal((await catalog.brief(b.id))?.briefing,'Beginning & setup\n\nGo ahead');assert.equal(await catalog.get('../Intro/A.ini'),undefined);
});

test('opponent picker accepts unbriefed missions but uses prepared orders only for an exact match',async t=>{
  const game=await mkdtemp(join(tmpdir(),'stock-opponents-'));t.after(()=>rm(game,{recursive:true,force:true}));
  const root=join(game,'Sea Power_Data/StreamingAssets/original');
  const write=async(path:string,text:string)=>{const file=join(root,path);await mkdir(dirname(file),{recursive:true});await writeFile(file,text);};
  const mission=(name:string)=>`[Mission]\nPlayerTaskforce=Taskforce1\nEnemyTaskforce=Taskforce2\n[Language_en]\nName=${name}\n`;
  const supported='missions/Other/Ready.ini',wrong='missions/Other/Changed.ini',unlisted='missions/Other/Unlisted.ini',hidden='missions/Legacy/Unlisted.ini';
  const approved='Confidential opposing orders for this match.';
  const catalog=new ScenarioCatalog(game,{[supported]:[sha256(mission('Ready')),approved],
    [wrong]:[sha256(mission('Wrong build')),approved],[legacyOpponent]:[sha256(mission('Legacy fixture')),approved],[hidden]:[sha256(mission('Other legacy fixture')),approved]});
  await Promise.all([write(supported,mission('Ready')),write(wrong,mission('Changed')),write(unlisted,mission('Unlisted')),
    write(legacyOpponent,mission('Legacy fixture')),write(hidden,mission('Other legacy fixture')),write('missions/Legacy/_info.ini','[General]\nHidden=True\n')]);
  const stock=await catalog.list(),opponent=await catalog.list(true);
  assert.deepEqual(stock.map(x=>x.title).sort(),['Changed','Ready','Unlisted']);
  assert.deepEqual(opponent.map(x=>x.title).sort(),['Changed','Legacy fixture','Ready','Unlisted']);
  const ready=opponent.find(x=>x.title==='Ready')!,legacy=opponent.find(x=>x.title==='Legacy fixture')!,changed=stock.find(x=>x.title==='Changed')!;
  assert.equal(await catalog.get(legacy.id),undefined);assert.equal((await catalog.get(legacy.id,true))?.opposingOrders,approved);
  assert.equal((await catalog.get(changed.id,true))?.opposingOrders,undefined);
  assert.ok(!JSON.stringify(await catalog.brief(ready.id,true)).includes(approved),'the player-facing briefing does not return the opposing orders');
  await rm(join(root,legacyOpponent));assert.equal(await catalog.get(legacy.id,true),undefined);
  await write(supported,mission('Replacement'));
  const updated=await catalog.get(ready.id,true);
  assert.equal(updated?.title,'Replacement');assert.equal(updated.opposingOrders,undefined,'a changed mission cannot inherit its predecessor’s orders');
  assert.ok(await catalog.get(ready.id),'ordinary stock selection is unaffected');
});

test('launch hands Steam an opaque token, keeps the ticket private and waits for the matching live scenario', {skip:process.platform!=='linux'},async t=>{
  const game=await mkdtemp(join(tmpdir(),'scenario-launch-'));t.after(()=>rm(game,{recursive:true,force:true}));const root=dirname(join(game,bridgeMarker));
  await mkdir(root,{recursive:true,mode:0o700});await chmod(root,0o700);await writeFile(join(game,bridgeMarker),'companion discovery v1\n');
  const live=Object.assign(new EventEmitter(),{state:{} as Record<string,unknown>,snapshot:undefined});let token='';let ticket='';
  const launcher=new ScenarioLauncher(game,live as unknown as LiveSession,async(g,id)=>{
    assert.equal(g,game);assert.match(id!,/^[a-f0-9]{32}$/);token=id!;ticket=join(root,'scenario-'+token);
    const [expires,path,title,description]=(await readFile(ticket,'utf8')).split('\n').map(decodeURIComponent);assert.ok(+expires>Date.now());
    assert.equal(path,"missions/NATO/Commander’s choice.ini");assert.equal(title,'Selected scenario');assert.equal(description,'Opening only');return undefined;
  },async()=>false);t.after(()=>launcher.close());
  const s={relative:"missions/NATO/Commander’s choice.ini",title:'Selected scenario',description:'Opening only'};
  assert.equal(await launcher.start(s),undefined);assert.equal(launcher.state?.phase,'starting');assert.match((await launcher.start(s))!,/already pending/);
  live.state={scenarioToken:'different',session:'wrong'};live.emit('state');assert.equal(launcher.state?.phase,'starting');
  live.state={scenarioToken:token,scenarioStage:'loading'};live.emit('state');assert.equal(launcher.state?.phase,'loading');
  live.state={scenarioToken:token,scenarioStage:'started',session:'correct'};live.emit('state');assert.equal(launcher.state,undefined);assert.equal(launcher.active,false);
  assert.equal(await launcher.start(s),undefined);
  live.state={scenarioToken:token,scenarioStage:'briefing-ready'};live.emit('state');assert.equal(launcher.active,false,'a human can stay on the loaded briefing past the launch watchdog');
});

test('opponent launches arm the exact scenario before Steam and cancel the arm only on failure', {skip:process.platform!=='linux'},async t=>{
  const game=await mkdtemp(join(tmpdir(),'scenario-opponent-launch-'));t.after(()=>rm(game,{recursive:true,force:true}));
  const root=dirname(join(game,bridgeMarker));await mkdir(root,{recursive:true});await chmod(root,0o700);await writeFile(join(game,bridgeMarker),'companion discovery v1\n');
  const live=Object.assign(new EventEmitter(),{state:{} as Record<string,unknown>,snapshot:undefined});
  let token='',armed='',fail=false;const cancelled:string[]=[];
  const failure='Could not start Steam. Check that the steam command is available.' as const;
  const orders='Private opposing orders.',s={relative:'missions/NATO/Fixture.ini',title:'Fixture',description:'Public card'};
  const channel={armOpponentLaunch(id:string,brief:string){assert.equal(brief,orders);armed=id;return true;},cancelOpponentLaunch(id:string){cancelled.push(id);}};
  const launcher=new ScenarioLauncher(game,live as unknown as LiveSession,async(g,id)=>{
    assert.equal(g,game);assert.equal(id,armed);token=id!;
    const ticket=(await readFile(join(root,'scenario-'+token),'utf8')).split('\n').map(decodeURIComponent);
    assert.deepEqual(ticket.slice(1),[s.relative,s.title,s.description,'opponent']);return fail?failure:undefined;
  },async()=>false);t.after(()=>launcher.close());
  assert.equal(await launcher.start(s,{channel,orders}),undefined);
  live.state={scenarioToken:token,session:'fixture',scenarioStage:'started'};live.emit('state');
  assert.deepEqual(cancelled,[],'successful player attachment must not remove the opponent’s arm');
  fail=true;assert.equal(await launcher.start(s,{channel,orders}),failure);assert.deepEqual(cancelled,[token]);
});
