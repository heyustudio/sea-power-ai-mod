import {copyFile,mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {defaults,findProfile,normalizeSavedSettings,sideName,sides,validLegacySettings,validSettings,type CommanderSide,type Library,type NamedProfile} from '../shared/settings.ts';

export class ProfileError extends Error{}
const customId=(id:unknown)=>typeof id==='string'&&/^(?:imported-(?:player|opponent|balanced|economy)|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(id);
function validProfileShape(p:NamedProfile,allowLegacy=false){
  return p&&Object.keys(p).length===3&&customId(p.id)&&typeof p.name==='string'&&p.name.trim()&&p.name.length<=80
    &&(validSettings(p.settings)||(allowLegacy&&validLegacySettings(p.settings)));
}
function emptyLibrary():Library{return {version:3,revision:0,profiles:[],assigned:{}};}
function readLibrary(raw:string):Library{
  const saved=JSON.parse(raw);
  if('version' in saved){
    if(saved.version===1){
      for(const side of sides){
        const old=saved.assigned[side];if(old!=='balanced'&&old!=='economy')continue;
        const id=`imported-${old}`;
        if(!findProfile(saved,id))saved.profiles.push({id,name:old==='balanced'?'Balanced':'Economy',settings:old==='balanced'?defaults:{
          theater:{...defaults.theater,model:'gpt-6.1-terra',reviewIntervalSeconds:600},
          fleet:{...defaults.fleet,model:'gpt-6-luna',effort:'low',reviewIntervalSeconds:300},
          strike:{inheritFleet:true,instructions:''},
          submarine:{inheritFleet:true,instructions:''}}});
        saved.assigned[side]=id;
      }
      saved.version=2;
    }
    const legacyVersion=saved.version===2;
    if((saved.version===2||saved.version===3)&&Number.isSafeInteger(saved.revision)&&Array.isArray(saved.profiles)&&saved.profiles.every((p:NamedProfile)=>validProfileShape(p,legacyVersion))&&sides.every(s=>findProfile(saved,saved.assigned?.[s])&&(saved.lite===undefined||typeof saved.lite?.[s]==='boolean'))){
      saved.version=3;
      for(const profile of saved.profiles)profile.settings=normalizeSavedSettings(profile.settings);
      return saved;
    }
    throw Error('Unrecognized commander profile library');
  }
  const library=emptyLibrary();
  for(const side of sides){
    const settings=normalizeSavedSettings('player' in saved?saved[side]:saved);
    if(!validSettings(settings))throw Error('Invalid legacy commander settings');
    const id=`imported-${side}`;library.profiles.push({id,name:`Imported ${sideName[side]}`,settings});library.assigned[side]=id;
  }
  return library;
}
export async function profileLibrary(directory:string){
  const path=join(directory,'profiles.json');
  let library=emptyLibrary(),warning:string|undefined,raw:string|undefined;
  try{raw=await readFile(path,'utf8');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  if(raw!==undefined){
    try{library=readLibrary(raw);}catch{warning='Could not read profiles.json. Set up a profile to continue; the original file will be backed up.';console.warn(warning);}
  }
  let writes=Promise.resolve();
  function change(input:{revision:number;profile?:NamedProfile;seedProfiles?:{profiles:NamedProfile[];assignedId:string};side?:CommanderSide;sides?:CommanderSide[];id?:string;deleteId?:string;lite?:boolean}){
    const operation=writes.then(async()=>{
      if(input.revision!==library.revision)throw new ProfileError('Profiles changed. Reload the library before saving.');
      const next=structuredClone(library);
      const targets=input.sides??(input.side===undefined?[]:[input.side]);
      if(!Array.isArray(targets)||targets.some(s=>!sides.includes(s))||new Set(targets).size!==targets.length||input.sides!==undefined&&input.side!==undefined)throw new ProfileError('Choose valid commander sides.');
      if(input.seedProfiles!==undefined){
        if(next.profiles.length||input.profile||input.deleteId||input.id||input.lite!==undefined||targets.length)throw new ProfileError('Starter profiles can only initialize an empty library.');
        if(!input.seedProfiles||typeof input.seedProfiles!=='object'||Array.isArray(input.seedProfiles))throw new ProfileError('Invalid starter profiles.');
        const {profiles:seeded,assignedId}=input.seedProfiles;
        if(!Array.isArray(seeded)||!seeded.length||!seeded.every(p=>validProfileShape(p)))throw new ProfileError('Invalid starter profiles.');
        const seenNames=new Set<string>(),seenIds=new Set<string>();
        for(const p of seeded){
          const key=p.name.trim().toLowerCase();
          if(seenNames.has(key)||seenIds.has(p.id))throw new ProfileError('Starter profiles must have distinct names and IDs.');
          seenNames.add(key);seenIds.add(p.id);
          next.profiles.push({...p,name:p.name.trim(),settings:normalizeSavedSettings(p.settings)});
        }
        if(!findProfile(next,assignedId))throw new ProfileError('Choose a starter profile to assign.');
        next.assigned={player:assignedId,opponent:assignedId};
      }else if(input.lite!==undefined){
        if(!next.profiles.length)throw new ProfileError('Connect a provider first.');
        if(typeof input.lite!=='boolean'||!targets.length||input.id!==undefined||input.profile!==undefined||input.deleteId!==undefined)throw new ProfileError('Choose the sides for Single Commander mode.');
        next.lite??={player:false,opponent:false};
        for(const side of targets)next.lite[side]=input.lite;
      }else if(input.deleteId!==undefined){
        if(input.profile||targets.length||input.id||!next.profiles.some(p=>p.id===input.deleteId))throw new ProfileError('Choose a saved custom profile to delete.');
        if(next.profiles.length===1)throw new ProfileError('Keep at least one profile.');
        next.profiles=next.profiles.filter(p=>p.id!==input.deleteId);
        for(const side of sides)if(next.assigned[side]===input.deleteId)next.assigned[side]=next.profiles[0].id;
      }else if(input.profile){
        const p=input.profile;if(!validProfileShape(p))throw new ProfileError('Invalid custom profile. Check its name, intervals and instructions.');
        const name=p.name.trim();if(next.profiles.some(other=>other.id!==p.id&&other.name.toLowerCase()===name.toLowerCase()))throw new ProfileError('Choose a distinct profile name.');
        if(!next.profiles.length)next.assigned={player:p.id,opponent:p.id};
        const index=next.profiles.findIndex(other=>other.id===p.id);
        const profile={...p,name,settings:normalizeSavedSettings(p.settings)};
        if(index<0)next.profiles.push(profile);else next.profiles[index]=profile;
      }else if(!targets.length)throw new ProfileError('Choose a profile and side.');
      if(targets.length&&input.lite===undefined){
        const id=input.profile?.id??input.id;if(!id||!findProfile(next,id))throw new ProfileError('Choose an existing commander profile.');
        for(const side of targets)next.assigned[side]=id;
      }
      next.revision++;
      await mkdir(directory,{recursive:true,mode:0o700});const tmp=path+'.'+crypto.randomUUID();
      if(warning)await copyFile(path,`${path}.${crypto.randomUUID()}.bak`);
      try{await writeFile(tmp,JSON.stringify(next),{mode:0o600,flag:'wx'});await rename(tmp,path);}finally{await rm(tmp,{force:true});}
      library=next;warning=undefined;
      return library;
    });writes=operation.then(()=>{},()=>{});return operation;
  }
  return {get value(){return library;},get warning(){return warning;},change,flushed:()=>writes};
}
