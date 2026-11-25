export type Role='theater'|'subagents';
export type Profile={model:string;effort:string;context:'long'|'standard';reviewIntervalSeconds:number};
export type Settings=Record<Role,Profile>;
export type CommanderSide='player'|'opponent';
export type SideSettings=Record<CommanderSide,Settings>;
export type Choice={id:string;name:string;efforts:string[];contextWindow:number};
export const defaults: Settings={theater:{model:'gpt-6.2-sol',effort:'medium',context:'long',reviewIntervalSeconds:300},subagents:{model:'gpt-6.1-terra',effort:'medium',context:'long',reviewIntervalSeconds:120}};
type SavedProfile=Omit<Profile,'reviewIntervalSeconds'>&{reviewIntervalSeconds?:number};
type SavedSettings=Record<Role,SavedProfile>;
/** Existing profiles predate the interval. Keep their other settings. */
export function withReviewDefaults(saved:SavedSettings):Settings {
  return {
    theater:{reviewIntervalSeconds:defaults.theater.reviewIntervalSeconds,...saved.theater},
    subagents:{reviewIntervalSeconds:defaults.subagents.reviewIntervalSeconds,...saved.subagents},
  };
}
/** Old installations used one profile for both sides. Copy it to both settings rows. */
export function withSideDefaults(saved:SavedSettings|Record<CommanderSide,SavedSettings>):SideSettings{
  return 'player' in saved
    ?{player:withReviewDefaults(saved.player),opponent:withReviewDefaults(saved.opponent)}
    :{player:withReviewDefaults(saved),opponent:withReviewDefaults(saved)};
}
export function validSettings(s:unknown,models:Choice[]): s is Settings {
  return !!s && typeof s==='object' && (['theater','subagents'] as const).every(k=>{const p=(s as Settings)[k],m=models.find(x=>x.id===p?.model);
    return !!m && m.efforts.includes(p.effort) && ['long','standard'].includes(p.context) && Number.isSafeInteger(p.reviewIntervalSeconds) && p.reviewIntervalSeconds>0;});
}
export function validSideSettings(s:unknown,models:Choice[]): s is SideSettings{
  return !!s&&typeof s==='object'&&validSettings((s as SideSettings).player,models)&&validSettings((s as SideSettings).opponent,models);
}
