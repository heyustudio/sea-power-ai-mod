import {defaults,type Choice,type Settings,type ProviderChoice} from './settings.ts';

/** Local /models lists can include services that don't accept chat completions. */
export function suggestModel(models:Choice[]){
  const chat=models.filter(m=>!/(?:^|[\s/:._-])(?:embed(?:ding)?s?|rerank(?:er)?|moderation|whisper|tts|transcribe|dall-e|imagen|gpt-image|stable-diffusion)(?=$|[\s/:._-])/i.test(`${m.id} ${m.name}`));
  const stable=chat.filter(m=>!/(?:preview|beta|experimental|\bexp\b|alpha|nightly)/i.test(`${m.id} ${m.name}`));
  for(const family of [/sonnet/i,/\bterra\b/i,/gemini.*flash/i,/mistral.*medium/i]){
    const candidates=stable.filter(m=>family.test(m.id)&&!/flash-lite/i.test(m.id));
    const version=(m:Choice)=>(m.id.match(/\d+/g)??[]).map(Number);
    candidates.sort((a,b)=>{
      const x=version(a),y=version(b);
      for(let i=0;i<Math.max(x.length,y.length);i++){const delta=(y[i]??0)-(x[i]??0);if(delta)return delta;}
      return a.id.localeCompare(b.id);
    });
    if(candidates.length)return candidates[0];
  }
  const available=stable.length?stable:chat;
  const assistants=available.filter(m=>/\b(?:chat|instruct|assistant|tool-use)\b/i.test(`${m.id} ${m.name}`));
  const fallback=assistants.length?assistants:available;
  return fallback.find(m=>m.efforts.includes('medium'))??fallback[0];
}
export function defaultProfileSettings(providers:ProviderChoice[],modelId?:string):Settings|undefined{
  for(const provider of providers){
    if(!provider.configured)continue;
    const model=modelId?provider.models.find(m=>m.id===modelId):suggestModel(provider.models);
    if(!model)continue;
    const choice={provider:provider.id,model:model.id,effort:model.efforts.includes('medium')?'medium':'default'};
    return {theater:{...defaults.theater,...choice},fleet:{...defaults.fleet,...choice},strike:{...defaults.strike},submarine:{...defaults.submarine}};
  }
}
