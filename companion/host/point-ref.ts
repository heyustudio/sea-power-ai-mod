import {lit,num,obj,opt,str,union,type Static} from '@earendil-works/pi-schema';
import type {Row} from '../shared/replay.ts';
import {reportedContactPoint} from './contacts.ts';

const coordinates={latitude_deg:num({minimum:-90,maximum:90}),longitude_deg:num({minimum:-180,maximum:180})};
export const point=obj(coordinates);
export const areaCenter=obj({kind:lit('area_center'),area_id:str()},{description:'Center of a mission area, not a specific contact.'});
export const contactEstimate=obj({kind:lit('contact_estimate'),track_id:str()},{description:'Current plot position of a track.'});
export const pointRef=union([obj({kind:opt(lit('coordinates')),...coordinates}),areaCenter,contactEstimate]);
export type Point=Static<typeof point>;
export type PointRef=Static<typeof pointRef>;
export function validPoint(p:Point){return Number.isFinite(p?.latitude_deg)&&Math.abs(p.latitude_deg)<=90&&Number.isFinite(p?.longitude_deg)&&Math.abs(p.longitude_deg)<=180;}
export function distanceNmi(p:Point,d:Point){if(!validPoint(p)||!validPoint(d))return Infinity;
  const rad=Math.PI/180,a=Math.sin((d.latitude_deg-p.latitude_deg)*rad/2)**2+Math.cos(p.latitude_deg*rad)*Math.cos(d.latitude_deg*rad)*Math.sin((d.longitude_deg-p.longitude_deg)*rad/2)**2;
  return 2*3440.065*Math.asin(Math.sqrt(Math.max(0,Math.min(1,a))));}
export function within(p:Point,d:Point,r:number){return distanceNmi(p,d)<=r;}

/** Resolve a fixed geographic point using only the current player-side snapshot. */
export function resolvePoint(s:Row,ref:PointRef):Point|undefined{
  if(ref.kind==='contact_estimate')return reportedContactPoint(s.contacts.find((c:Row)=>c.track_id===ref.track_id));
  const p=ref.kind==='area_center'?(s.mission_areas?.known===true?s.mission_areas.entries.find((a:Row)=>a.area_id===ref.area_id)?.center:undefined):ref;
  if(validPoint(p))return {latitude_deg:p.latitude_deg,longitude_deg:p.longitude_deg};
}
