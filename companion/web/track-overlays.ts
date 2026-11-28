import type * as GeoJSON from 'geojson';
import type {Plot,Coord} from '../shared/replay.ts';
import {ntdsGlyph} from '../shared/ntds.ts';

const rad=Math.PI/180;

export function jammingBadge(p:Plot){
  const ew=p.electronicWarfare;
  if(ew?.jammed&&ew.jamming)return 'Jammed and Jamming';
  if(ew?.jammed)return 'Jammed';
  if(ew?.jamming)return 'Jamming';
}

export function trackMarker(p:Plot,mapBearing=0){
  if(p.marker==='dot')return {glyph:'',label:'',motionLabel:undefined};
  const course=p.kind==='Contact'&&p.position?p.details?.courseDeg:undefined;
  const recorded=p.id.startsWith('acmi:');
  const direction=course??p.heading??(recorded?p.details?.courseDeg:undefined);
  const speed=p.details?.estimatedSpeedKnots;
  const recordedMotion=recorded?[Number.isFinite(p.details?.speedKnots)?`${Math.round(p.details!.speedKnots!)} kt`:undefined,
    Number.isFinite(p.details?.courseDeg)?`${String(p.details!.courseDeg).padStart(3,'0')}° over ground`:undefined].filter(Boolean).join(' · '):undefined;
  return {glyph:ntdsGlyph(p.domain,p.affiliation,direction===undefined?undefined:direction-mapBearing,p.commandShip),
    label:p.kind==='Contact'?p.label.replace(/^track-(\d+)$/,'$1'):p.label,
    motionLabel:recordedMotion||(Number.isFinite(course)&&Number.isFinite(speed)?`Est. ${speed} kt · ${String(course).padStart(3,'0')}° over ground`:undefined)};
}
function offset(p:Coord,east:number,north:number):Coord {
  return [p[0]+east/(60*Math.max(.015,Math.cos(p[1]*rad))), Math.max(-89.9,Math.min(89.9,p[1]+north/60))];
}

// Radii are chart extents, never contact ranges. Use the same display default as a lone bearing ray.
function bearingOutline({origin,degrees,halfWidthDeg,displayRangeNmi=20}:NonNullable<Plot['bearing']>):Coord[]{
  const lat=origin[1]*rad,arc=(displayRangeNmi/60)*rad;
  function edge(angle:number):Coord{
    const heading=angle*rad,sinLat=Math.sin(lat)*Math.cos(arc)+Math.cos(lat)*Math.sin(arc)*Math.cos(heading);
    const dest=Math.asin(Math.max(-1,Math.min(1,sinLat)));
    return [origin[0]+Math.atan2(Math.sin(heading)*Math.sin(arc)*Math.cos(lat),Math.cos(arc)-Math.sin(lat)*Math.sin(dest))/rad,dest/rad];
  }
  if(halfWidthDeg===undefined)return [origin,edge(degrees)];
  const steps=2*Math.ceil(halfWidthDeg/10);
  return [origin,...Array.from({length:steps+1},(_,i)=>edge(degrees-halfWidthDeg+2*halfWidthDeg*i/steps)),origin];
}

/** Reconcile the chart's position markers and replace its line geometry on each draw (including backward seeks). */
export function trackOverlays<M extends {remove():void}>(place:(p:Plot,pos:Coord,existing?:M)=>M){
  const markers=new Map<string,M>();
  return (rows:Plot[],includeInFit?:(p:Coord)=>void):GeoJSON.FeatureCollection<GeoJSON.LineString>=>{
    const seen=new Set<string>(),features:GeoJSON.Feature<GeoJSON.LineString>[]=[];
    const line=(coords:Coord[],p:Plot,kind:'route'|'bearing'|'uncertainty')=>features.push({type:'Feature',properties:{color:p.color,opacity:p.dimmed?.25:1,kind},geometry:{type:'LineString',coordinates:coords}});
    for(const p of rows){
      if(!p.position&&p.bearing){
        const coords=bearingOutline(p.bearing);line(coords,p,'bearing');if(includeInFit)coords.forEach(includeInFit);
        if(jammingBadge(p)){seen.add(p.id);markers.set(p.id,place(p,p.bearing.origin,markers.get(p.id)));}
      }
      const pos=p.position;if(!pos)continue;
      seen.add(p.id);includeInFit?.(pos);markers.set(p.id,place(p,pos,markers.get(p.id)));
      if(p.route?.length)line([pos,...p.route],p,'route');
      if(p.ellipse){const e=p.ellipse,a=e.angle*rad;line(Array.from({length:41},(_,i)=>{const u=e.major*Math.cos(i*Math.PI/20),v=e.minor*Math.sin(i*Math.PI/20);return offset(pos,u*Math.sin(a)+v*Math.cos(a),u*Math.cos(a)-v*Math.sin(a));}),p,'uncertainty');}
    }
    for(const [id,m] of markers)if(!seen.has(id)){m.remove();markers.delete(id);}
    return {type:'FeatureCollection',features};
  };
}
