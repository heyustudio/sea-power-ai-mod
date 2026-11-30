import {defaults,type Choice,type NamedProfile,type ProviderChoice} from '../shared/settings.ts';

/** Rank versions only within a known family. Unknown multi-model endpoints need a choice. */
export function suggestModel(models:Choice[]){
  const stable=models.filter(m=>!/(?:preview|beta|experimental|\bexp\b|alpha|nightly|flash-lite)/i.test(m.id));
  for(const family of [/sonnet/i,/\bterra\b/i,/gemini.*flash/i,/mistral.*medium/i]){
    const candidates=stable.filter(m=>family.test(m.id));
    const version=(m:Choice)=>(m.id.match(/\d+/g)??[]).map(Number);
    candidates.sort((a,b)=>{
      const x=version(a),y=version(b);
      for(let i=0;i<Math.max(x.length,y.length);i++){const delta=(y[i]??0)-(x[i]??0);if(delta)return delta;}
      return a.id.localeCompare(b.id);
    });
    if(candidates.length)return candidates[0];
  }
  return models.length===1?models[0]:undefined;
}
export function defaultProfile(provider:ProviderChoice,model:Choice):NamedProfile{
  const choice={provider:provider.id,model:model.id,effort:model.efforts.includes('medium')?'medium':'default',context:'long' as const};
  return {id:crypto.randomUUID(),name:'Default',settings:{theater:{...defaults.theater,...choice},subagents:{...defaults.subagents,...choice}}};
}
