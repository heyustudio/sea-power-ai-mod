export type Role='theater'|'subagents';
export type Profile={model:string;effort:string;context:'long'|'standard'};
export type Settings=Record<Role,Profile>;
export type Choice={id:string;name:string;efforts:string[];contextWindow:number};
export const defaults: Settings={theater:{model:'gpt-6.2-sol',effort:'medium',context:'long'},subagents:{model:'gpt-6.1-terra',effort:'medium',context:'standard'}};
export function validSettings(s:unknown,models:Choice[]): s is Settings {
  return !!s && typeof s==='object' && (['theater','subagents'] as const).every(k=>{const p=(s as Settings)[k],m=models.find(x=>x.id===p?.model);
    return !!m && m.efforts.includes(p.effort) && ['long','standard'].includes(p.context);});
}
