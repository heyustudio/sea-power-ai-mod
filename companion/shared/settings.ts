export const roles=['theater','subagents'] as const;
export const sides=['player','opponent'] as const;
export type Role=typeof roles[number];
export type CommanderSide=typeof sides[number];
export const roleName={theater:'Theater',subagents:'Task'};
export const sideName={player:'Player',opponent:'Opponent'};
export type Profile={provider:string;model:string;effort:string;context:'long'|'standard';reviewIntervalSeconds:number;instructions:string};
export type Settings=Record<Role,Profile>;
export type MatchSettings=Settings & {lite?:boolean};
export type NamedProfile={id:string;name:string;settings:Settings};
export type Library={version:1;revision:number;profiles:NamedProfile[];assigned:Record<CommanderSide,string>;lite?:Record<CommanderSide,boolean>};
export type Choice={id:string;name:string;efforts:string[]};
export type AuthMethod='api_key'|'oauth';
export type EndpointConfig={url:string;contextWindow:number;reasoning:'server'|'openai'|'qwen'};
export type ProviderChoice={id:string;name:string;configured:boolean;methods:{type:AuthMethod;label:string}[];models:Choice[];dynamic:boolean;endpoint?:EndpointConfig};
export const defaults:Settings={
  theater:{provider:'github-copilot',model:'gpt-6.2-sol',effort:'medium',context:'long',reviewIntervalSeconds:300,instructions:''},
  subagents:{provider:'github-copilot',model:'gpt-6.1-terra',effort:'medium',context:'long',reviewIntervalSeconds:120,instructions:''},
};
export const presets:NamedProfile[]=[{id:'balanced',name:'Balanced',settings:defaults},{id:'economy',name:'Economy',settings:{
  theater:{...defaults.theater,model:'gpt-6.1-terra',reviewIntervalSeconds:600},
  subagents:{...defaults.subagents,model:'gpt-6-luna',effort:'low',context:'standard',reviewIntervalSeconds:300},
}}];
export function findProfile(library:Library,id:string){return presets.find(p=>p.id===id)??library.profiles.find(p=>p.id===id);}
export function assignedProfile(library:Library,side:CommanderSide){return findProfile(library,library.assigned[side])!;}
export function nextMatchSettings(library:Library,side:CommanderSide):MatchSettings{
  const {settings}=assignedProfile(library,side);
  return library.lite?.[side]?{...settings,lite:true}:settings;
}
export const activeRoles=(settings:MatchSettings):readonly Role[]=>settings.lite?['theater']:roles;
export function sameSettings(a:Settings,b:Settings){
  return roles.every(role=>(Object.keys(defaults[role]) as (keyof Profile)[]).every(key=>a[role][key]===b[role][key]));
}

type LegacyRole=Pick<Profile,'model'|'effort'|'context'>&Partial<Profile>;
/** Read both older frozen matches and old installation settings without changing recordings. */
export function withReviewDefaults(saved:Record<Role,LegacyRole>):Settings{
  const migrate=(role:Role):Profile=>{
    const p=saved[role];return {provider:p.provider??'github-copilot',model:p.model,effort:p.effort,context:p.context,
      reviewIntervalSeconds:p.reviewIntervalSeconds??defaults[role].reviewIntervalSeconds,instructions:p.instructions??''};
  };
  return {theater:migrate('theater'),subagents:migrate('subagents')};
}
/** Validate the file shape independently of today's catalog or credentials. */
export function validSettings(value:unknown):value is Settings{
  if(!value||typeof value!=='object'||Object.keys(value).length!==2)return false;
  return roles.every(role=>{
    const p=(value as Settings)[role];
    return p&&Object.keys(p).length===6&&[p.provider,p.model,p.effort].every(s=>typeof s==='string'&&s.trim()&&s.length<=256)
      &&['standard','long'].includes(p.context)&&Number.isSafeInteger(p.reviewIntervalSeconds)&&p.reviewIntervalSeconds>0
      &&typeof p.instructions==='string'&&p.instructions.length<=4000;
  });
}
