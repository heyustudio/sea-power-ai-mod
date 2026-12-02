export const roles=['theater','subagents'] as const;
export const sides=['player','opponent'] as const;
export type Role=typeof roles[number];
export type CommanderSide=typeof sides[number];
export const roleName={theater:'Theater',subagents:'Task'};
export const sideName={player:'Player',opponent:'Opponent'};
export const minTurnOutputTokens=16;
export type ToolSchemaMode='original'|'typed';
export type Profile={provider:string;model:string;effort:string;reviewIntervalSeconds:number;instructions:string;maxOutputTokens?:number;toolSchema?:ToolSchemaMode};
export type Settings=Record<Role,Profile>;
export type MatchSettings=Settings & {lite?:boolean};
export type NamedProfile={id:string;name:string;settings:Settings};
export type Library={version:2;revision:number;profiles:NamedProfile[];assigned:Partial<Record<CommanderSide,string>>;lite?:Record<CommanderSide,boolean>};
export type Choice={id:string;name:string;efforts:string[];maxOutputTokens?:number;toolSchema?:ToolSchemaMode};
export type AuthMethod='api_key'|'oauth';
export type EndpointConfig={url:string;contextWindow?:number;reasoning:'server'|'openai'|'qwen'};
export type ProviderChoice={id:string;name:string;configured:boolean;saved?:boolean;methods:{type:AuthMethod;label:string}[];models:Choice[];dynamic:boolean;endpoint?:EndpointConfig};
export type AzureConfig={url:string;deploymentMap:string;apiVersion:string;hasKey:boolean;hasEnvironmentEndpoint:boolean};
export const defaults:Settings={
  theater:{provider:'github-copilot',model:'gpt-6.2-sol',effort:'medium',reviewIntervalSeconds:300,instructions:''},
  subagents:{provider:'github-copilot',model:'gpt-6.1-terra',effort:'medium',reviewIntervalSeconds:120,instructions:''},
};
export function findProfile(library:Library,id:string|undefined){return library.profiles.find(p=>p.id===id);}
export function assignedProfile(library:Library,side:CommanderSide){return findProfile(library,library.assigned[side]);}
export function nextMatchSettings(library:Library,side:CommanderSide):MatchSettings|undefined{
  const settings=assignedProfile(library,side)?.settings;if(!settings)return;
  return library.lite?.[side]?{...settings,lite:true}:settings;
}
export const activeRoles=(settings:MatchSettings):readonly Role[]=>settings.lite?['theater']:roles;
export function readiness(team:MatchSettings|undefined,catalog:ProviderChoice[]){
  if(!team)return 'profile';
  for(const role of activeRoles(team)){
    const p=team[role],provider=catalog.find(c=>c.id===p.provider);
    if(!provider?.configured)return 'provider';
    const model=provider.models.find(m=>m.id===p.model);
    if(!model||!model.efforts.includes(p.effort))return 'model';
  }
  return 'ready';
}
const profileFields=['provider','model','effort','reviewIntervalSeconds','instructions','maxOutputTokens','toolSchema'] as const;
export function sameSettings(a:Settings,b:Settings){
  return roles.every(role=>profileFields.every(key=>a[role][key]===b[role][key]));
}

type LegacyRole=Pick<Profile,'model'|'effort'>&Partial<Profile>;
/** Read both older frozen matches and old installation settings without changing recordings. */
export function normalizeSavedSettings(saved:Record<Role,LegacyRole>):Settings{
  const migrate=(role:Role):Profile=>{
    const p=saved[role];return {provider:p.provider??'github-copilot',model:p.model,effort:p.effort,
      reviewIntervalSeconds:p.reviewIntervalSeconds??defaults[role].reviewIntervalSeconds,instructions:p.instructions??'',
      ...(p.maxOutputTokens===undefined?{}:{maxOutputTokens:p.maxOutputTokens}),...(p.toolSchema===undefined?{}:{toolSchema:p.toolSchema})};
  };
  return {theater:migrate('theater'),subagents:migrate('subagents')};
}
/** Validate the file shape independently of today's catalog or credentials. */
export function validSettings(value:unknown):value is Settings{
  if(!value||typeof value!=='object'||Object.keys(value).length!==2)return false;
  return roles.every(role=>{
    const p=(value as Settings)[role];
    // Older profiles may still include the retired context preference.
    return p&&Object.keys(p).every(key=>key==='context'||profileFields.some(field=>field===key))&&[p.provider,p.model,p.effort].every(s=>typeof s==='string'&&s.trim()&&s.length<=256)
      &&Number.isSafeInteger(p.reviewIntervalSeconds)&&p.reviewIntervalSeconds>0
      &&typeof p.instructions==='string'&&p.instructions.length<=4000
      &&(p.maxOutputTokens===undefined||Number.isSafeInteger(p.maxOutputTokens)&&p.maxOutputTokens>=minTurnOutputTokens)
      &&(p.toolSchema===undefined||p.toolSchema==='original'||p.toolSchema==='typed');
  });
}
