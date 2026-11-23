// Base and heading codepoints from NTDS Icons d8ea3a1, assets/codepoints.json.
const base={aircraft:0xe000,helicopter:0xe004,surface:0xe008,submarine:0xe00c,land:0xe014,missile:0xe018,torpedo:0xe01c,unknown:0xe0a2};
const offset={friendly:0,hostile:1,unknown:2,neutral:3};
export type Domain=keyof typeof base;
export type Affiliation=keyof typeof offset;
export function ntdsGlyph(domain:Domain,affiliation:Affiliation,heading?:number,commandShip=false){
  const symbol=String.fromCodePoint((commandShip&&domain==='surface'?0xe010:base[domain])+offset[affiliation]);
  return Number.isFinite(heading)?symbol+String.fromCodePoint(0xe022+((Math.round(heading!/5)%72+72)%72)):symbol;
}
export function reportedDomain(value:unknown):Domain {
  return typeof value==='string' && Object.hasOwn(base,value)?value as Domain:'unknown';
}
export function recorderDomain(type:string|undefined):Domain {
  const tags=new Set((type??'').toLowerCase().split('+'));
  for(const [tag,domain] of [['torpedo','torpedo'],['missile','missile'],['rotorcraft','helicopter'],['submarine','submarine'],['air','aircraft'],['sea','surface'],['ground','land']] as const)
    if(tags.has(tag))return domain;
  return 'unknown';
}
