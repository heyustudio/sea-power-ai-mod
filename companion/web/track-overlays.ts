import type * as GeoJSON from 'geojson';
import type {Plot,PlotWaypoint,Coord} from '../shared/replay.ts';
import {ntdsGlyph} from '../shared/ntds.ts';

const rad=Math.PI/180;
export const engagementColor='#f0b857';
export type OverlayLineKind='route'|'rtb'|'bearing'|'uncertainty'|'engage-current'|'engage-planned';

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

export function waypointBadge(wp:PlotWaypoint){
  return wp.kind==='rtb'?'RTB':String(wp.index+1);
}

export function waypointDescription(p:Plot,wp:PlotWaypoint){
  const total=p.waypoints?.length??1;
  if(wp.kind==='rtb')return `${p.label} · ${wp.rtbReason??'Return to base'}${wp.baseLabel?` → ${wp.baseLabel}`:''}${wp.baseEstimated?' (estimated)':''}`;
  const parts=[p.label,`Waypoint ${wp.index+1}/${total}`];
  if(wp.attack){
    const target=wp.attack.targetLabel??'point';
    const weapon=wp.attack.weaponLabel?` (${wp.attack.weaponLabel}${wp.attack.rounds?` ×${wp.attack.rounds}`:''})`:'';
    parts.push(`Attack ${target}${weapon}`);
  }else if(wp.relative){
    parts.push(`Relative to ${wp.relative.referenceLabel??wp.relative.referenceActorId}`);
  }
  if(wp.finish==='return_to_base')parts.push('Then RTB');
  else if(wp.finish==='return_to_station')parts.push('Then return to station');
  else if(wp.finish==='refuel')parts.push(`Then refuel${wp.tankerLabel?` (${wp.tankerLabel})`:''}`);
  return parts.join(' · ');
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

/** Reconcile the chart's position & waypoint markers and replace its line geometry on each draw (including backward seeks). */
export function trackOverlays<M extends {remove():void},W extends {remove():void}=M>(
  place:(p:Plot,pos:Coord,existing?:M)=>M,
  placeWaypoint?:(p:Plot,wp:PlotWaypoint,prevPos:Coord,activeRoute:boolean,existing?:W)=>W,
){
  const markers=new Map<string,M>();
  const waypointMarkers=new Map<string,W>();
  return (rows:Plot[],includeInFit?:(p:Coord)=>void,selected=''):GeoJSON.FeatureCollection<GeoJSON.LineString>=>{
    const seen=new Set<string>(),seenWaypoints=new Set<string>(),features:GeoJSON.Feature<GeoJSON.LineString>[]=[];
    const line=(coords:Coord[],color:string,opacity:number,kind:OverlayLineKind,isSelected=false)=>
      features.push({type:'Feature',properties:{color,opacity,kind,selected:isSelected?1:0},geometry:{type:'LineString',coordinates:coords}});
    for(const p of rows){
      const activeUnit=!!selected&&(selected===p.id||(p.waypoints?.some(w=>w.id===selected)??false));
      const routeDim=!!(p.dimmed||p.routeDimmed);
      if(!p.position&&p.bearing){
        const coords=bearingOutline(p.bearing);line(coords,p.color,p.dimmed?.25:1,'bearing',activeUnit);if(includeInFit)coords.forEach(includeInFit);
        if(jammingBadge(p)){seen.add(p.id);markers.set(p.id,place(p,p.bearing.origin,markers.get(p.id)));}
      }
      const pos=p.position;if(!pos)continue;
      seen.add(p.id);includeInFit?.(pos);markers.set(p.id,place(p,pos,markers.get(p.id)));
      if(p.waypoints?.length){
        const mission=p.waypoints.filter(w=>w.kind!=='rtb');
        const rtb=p.waypoints.find(w=>w.kind==='rtb');
        if(mission.length){
          const coords:Coord[]=[pos,...mission.map(w=>w.position)];
          if(p.routeLoop&&mission.length>=2)coords.push(mission[0].position);
          line(coords,p.color,routeDim?.22:activeUnit?1:.85,'route',activeUnit);
        }
        if(rtb){
          const origin=rtb.started?pos:mission.at(-1)?.position??pos;
          line([origin,rtb.position],p.color,routeDim?.22:activeUnit?1:.88,'rtb',activeUnit);
        }
        if(placeWaypoint){
          for(let i=0;i<p.waypoints.length;i++){
            const wp=p.waypoints[i],prevPos=i===0||wp.kind==='rtb'&&wp.started?pos:p.waypoints[i-1].position;
            seenWaypoints.add(wp.id);
            waypointMarkers.set(wp.id,placeWaypoint(p,wp,prevPos,activeUnit,waypointMarkers.get(wp.id)));
          }
        }
      }else if(p.route?.length){
        line([pos,...p.route],p.color,routeDim?.25:activeUnit?1:.85,'route',activeUnit);
      }
      if(p.engagements?.length){
        for(const eng of p.engagements){
          if(p.kind==='Owned weapon'&&selected!==p.id)continue;
          const engSelected=activeUnit||(!!selected&&(eng.waypointId===selected||eng.trackId===selected));
          line([eng.from,eng.to],engagementColor,routeDim?.22:engSelected?1:.88,eng.kind==='current'?'engage-current':'engage-planned',engSelected);
        }
      }
      if(p.ellipse){
        const e=p.ellipse,a=e.angle*rad;
        line(Array.from({length:41},(_,i)=>{const u=e.major*Math.cos(i*Math.PI/20),v=e.minor*Math.sin(i*Math.PI/20);return offset(pos,u*Math.sin(a)+v*Math.cos(a),u*Math.cos(a)-v*Math.sin(a));}),
          p.color,p.dimmed?.25:1,'uncertainty',activeUnit);
      }
    }
    for(const [id,m] of markers)if(!seen.has(id)){m.remove();markers.delete(id);}
    for(const [id,m] of waypointMarkers)if(!seenWaypoints.has(id)){m.remove();waypointMarkers.delete(id);}
    return {type:'FeatureCollection',features};
  };
}
