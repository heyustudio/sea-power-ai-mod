const playerTaskColors=['#96bcff','#b9a0ed','#98dbea','#a6a7ff','#bacddd','#78b5de'];
export const theaterColor='#e2e3e5';

/** Use the name so filtering, truncated history, and reconnects cannot recolor a group. */
export function taskFeedColor(name:string){
  if(!name||name==='Theater'||name==='Unknown recipient')return;
  let hash=2166136261;
  for(let i=0;i<name.length;i++)hash=Math.imul(hash^name.charCodeAt(i),16777619);
  return playerTaskColors[(hash>>>0)%playerTaskColors.length];
}
