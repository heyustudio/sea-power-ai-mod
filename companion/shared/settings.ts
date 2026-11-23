export type Role='theater'|'subagents';
export type Profile={model:string;effort:string;context:'long'|'standard';reviewIntervalSeconds:number};
export type Settings=Record<Role,Profile>;
export type Choice={id:string;name:string;efforts:string[];contextWindow:number};
export const defaults: Settings={theater:{model:'gpt-6.2-sol',effort:'medium',context:'long',reviewIntervalSeconds:300},subagents:{model:'gpt-6.1-terra',effort:'medium',context:'standard',reviewIntervalSeconds:120}};
type SavedProfile=Omit<Profile,'reviewIntervalSeconds'>&{reviewIntervalSeconds?:number};
/** Existing profiles predate the interval. Keep their other settings. */
export function withReviewDefaults(saved:Record<Role,SavedProfile>):Settings {
  return {
    theater:{reviewIntervalSeconds:defaults.theater.reviewIntervalSeconds,...saved.theater},
    subagents:{reviewIntervalSeconds:defaults.subagents.reviewIntervalSeconds,...saved.subagents},
  };
}
export function validSettings(s:unknown,models:Choice[]): s is Settings {
  return !!s && typeof s==='object' && (['theater','subagents'] as const).every(k=>{const p=(s as Settings)[k],m=models.find(x=>x.id===p?.model);
    return !!m && m.efforts.includes(p.effort) && ['long','standard'].includes(p.context) && Number.isSafeInteger(p.reviewIntervalSeconds) && p.reviewIntervalSeconds>0;});
}
