import type * as GeoJSON from 'geojson';
import type {Plot,Coord} from '../shared/replay.ts';

const rad=Math.PI/180;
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
    const line=(coords:Coord[],p:Plot)=>features.push({type:'Feature',properties:{color:p.color},geometry:{type:'LineString',coordinates:coords}});
    for(const p of rows){
      const pos=p.position;
      if(!pos){if(p.bearing){const coords=bearingOutline(p.bearing);line(coords,p);if(includeInFit)coords.forEach(includeInFit);}continue;}
      seen.add(p.id);includeInFit?.(pos);markers.set(p.id,place(p,pos,markers.get(p.id)));
      if(p.route?.length)line([pos,...p.route],p);
      if(p.ellipse){const e=p.ellipse,a=e.angle*rad;line(Array.from({length:41},(_,i)=>{const u=e.major*Math.cos(i*Math.PI/20),v=e.minor*Math.sin(i*Math.PI/20);return offset(pos,u*Math.sin(a)+v*Math.cos(a),u*Math.cos(a)-v*Math.sin(a));}),p);}
    }
    for(const [id,m] of markers)if(!seen.has(id)){m.remove();markers.delete(id);}
    return {type:'FeatureCollection',features};
  };
}
