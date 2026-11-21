// Explicit local installation for the Linux/Proton development host. No Steam settings edits.
import {readFile,writeFile,mkdir,readdir,stat,lstat,realpath,rm,copyFile,access} from 'node:fs/promises';import {constants} from 'node:fs';
import {join,resolve,dirname,sep} from 'node:path';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';import {spawn} from 'node:child_process';
import {gamePath,stockHash} from './live.ts';
const args=process.argv.slice(2),op=args[0],root=fileURLToPath(new URL('../..',import.meta.url));
if(!args.includes('--live')||!['install','remove','launch'].includes(op)||process.platform!=='linux')throw Error('Use bridge install|remove|launch --live on Linux/Proton.');
const game=await realpath(gamePath()),loader=resolve(process.env.COMPANION_BEPINEX||join(root,'.tools/bepinex-5.4.23.6')),bundle=join(root,'adapter/SeaPowerAi.PlayerBridge/bin/Release/net472');
const data=resolve(process.env.COMPANION_DATA_DIR||'.companion'),manifest=join(data,'install.json'),dir=join(game,'BepInEx/config/SeaPowerCompanion'),marker='BepInEx/config/SeaPowerCompanion/enabled';
const hash=async(p:string)=>createHash('sha256').update(await readFile(p)).digest('hex');
for(const p of await readdir('/proc'))if(/^\d+$/.test(p)&&await readFile(`/proc/${p}/comm`,'utf8').then(n=>n.trim()==='Sea Power.exe',()=>false))throw Error('Sea Power is already running.');
async function target(rel:string){const out=resolve(game,rel);if(!out.startsWith(game+sep))throw Error('Invalid install path');
  for(let p=out;p!==game;p=dirname(p))if((await lstat(p).catch(()=>undefined))?.isSymbolicLink())throw Error('Install symlink collision: '+rel);return out;}
if(op==='install'){
  if(await hash(join(game,'Sea Power_Data/Managed/Seapower-Scripts.dll'))!==stockHash)throw Error('Unsupported game build');
  const sources=new Map<string,string>(['winhttp.dll','doorstop_config.ini'].map(name=>[name,join(loader,name)]));
  for(const entry of await readdir(join(loader,'BepInEx/core'),{withFileTypes:true}))if(entry.isFile())sources.set('BepInEx/core/'+entry.name,join(loader,'BepInEx/core',entry.name));
  for(const name of ['PlayerBridge','Adapter.Core','Contracts','Transport']){const file=`SeaPowerAi.${name}.dll`;sources.set('BepInEx/plugins/SeaPowerAi.PlayerBridge/'+file,join(bundle,file));}
  const files=[];for(const [rel,src] of sources){const out=await target(rel);if(await stat(out).catch(()=>undefined))throw Error('Install collision: '+rel);files.push({rel,sha:await hash(src)});}
  // Removal intentionally preserves old session directories. A private config directory
  // can be reused; the opt-in marker and every deployed file must still be new.
  await target(marker);
  const config=await lstat(dir).catch(e=>{if(e.code!=='ENOENT')throw e;});
  if(config&&(!config.isDirectory()||config.uid!==process.getuid!()||(config.mode&0o077)!==0))throw Error('Companion config must be a private owned directory.');
  if(await lstat(join(game,marker)).catch(e=>{if(e.code!=='ENOENT')throw e;}))throw Error('Companion is already enabled.');
  const content='companion discovery v1\n';files.push({rel:marker,sha:createHash('sha256').update(content).digest('hex')});
  await mkdir(data,{recursive:true,mode:0o700});await writeFile(manifest,JSON.stringify({game,files}),{flag:'wx',mode:0o600});
  for(const [rel,src] of sources){const out=await target(rel);await mkdir(dirname(out),{recursive:true});await copyFile(src,out,constants.COPYFILE_EXCL);}
  await mkdir(dir,{recursive:true,mode:0o700});await writeFile(join(game,marker),content,{flag:'wx',mode:0o600});console.log(`Installed ${files.length} verified loader/bridge files including opt-in marker; manifest: ${manifest}`);
}else if(op==='remove'){
  const plan=JSON.parse(await readFile(manifest,'utf8'));if(plan.game!==game)throw Error('Installation mismatch');const files=[];
  for(const f of plan.files){if(!(f.rel===marker||['winhttp.dll','doorstop_config.ini'].includes(f.rel)||/^BepInEx\/(core|plugins\/SeaPowerAi.PlayerBridge)\/[\w.\-]+$/.test(f.rel)))throw Error('Unexpected manifest path');const out=await target(f.rel);if(await lstat(out).catch(()=>undefined)){if(await hash(out)!==f.sha)throw Error('Preserving changed file: '+f.rel);files.push(out);}}
  for(const out of files)await rm(out);await rm(manifest);console.log(`Removed ${files.length} exact matching files; game logs, saves and other files preserved.`);
}else{
  await access(join(game,marker));const steam=resolve(game,'../../..');const runtime=join(steam,'steamapps/common/SteamLinuxRuntime_4/_v2-entry-point'),proton=join(steam,'steamapps/common/Proton - Experimental/proton');
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^SPAI_|AZURE|OPENAI|API_KEY|TOKEN|PASSWORD|SECRET/i.test(k)));
  Object.assign(env,{STEAM_COMPAT_CLIENT_INSTALL_PATH:steam,STEAM_COMPAT_DATA_PATH:join(steam,'steamapps/compatdata/1286220'),STEAM_COMPAT_INSTALL_PATH:game,SteamAppId:'1286220',SteamGameId:'1286220',STEAM_COMPAT_APP_ID:'1286220',WINEDLLOVERRIDES:'winhttp=n,b',WINEDEBUG:'-all'});
  const child=spawn(runtime,['--verb=waitforexitandrun','--',proton,'waitforexitandrun',join(game,'Sea Power.exe')],{cwd:game,env,detached:true,stdio:'ignore'});child.on('error',()=>{console.error('Game launcher unavailable');process.exitCode=1;});child.once('spawn',()=>console.log('Launched bridge-enabled Sea Power.'));child.unref();
}
