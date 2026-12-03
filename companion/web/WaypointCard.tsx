import {createMemo,For,Show} from 'solid-js';
import {HugeiconsIcon} from '@hugeicons/solid-js';
import {ArrowLeft01Icon,ArrowRight01Icon,Cancel01Icon} from '@hugeicons/core-free-icons';
import {ntdsGlyph} from '../shared/ntds.ts';
import type {Coord,Plot,PlotWaypoint} from '../shared/replay.ts';
import {coordDisplacement} from '../shared/ground-motion.ts';
import {IconButton} from './IconButton.tsx';
import {waypointBadge} from './track-overlays.ts';

const formatNumber=new Intl.NumberFormat(undefined,{maximumFractionDigits:0});
const coordinate=(value:number,positive:string,negative:string)=>`${Math.abs(value).toFixed(3)}° ${value<0?negative:positive}`;
const formatPoint=(p:Coord)=>`${coordinate(p[1],'N','S')}, ${coordinate(p[0],'E','W')}`;
const humanize=(value:string|undefined)=>value?.replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
const formatNmi=(value:number)=>`${value>=10?value.toFixed(1):value.toFixed(2)} nmi`;
const sourceLabels:Record<PlotWaypoint['source'],string>={
  commander:'Commander plan',scenario:'Scenario route',native:'Native route',rtb:'Recovery',
};

type FactRow={label:string;text:string;selectId?:string;suffix?:string};

export function WaypointCard(props:{
  plot:Plot;
  waypoint:PlotWaypoint;
  commander?:string;
  targetPositions:ReadonlyMap<string,Coord>;
  onSelect:(id:string)=>void;
  onClose:()=>void;
}){
  const wps=()=>props.plot.waypoints??[];
  const wp=()=>props.waypoint;
  const total=()=>wps().length;
  const hasPrev=()=>props.plot.routeLoop?total()>1:wp().index>0;
  const hasNext=()=>props.plot.routeLoop?total()>1:wp().index<total()-1;
  function step(delta:number){
    const list=wps();if(!list.length)return;
    const next=props.plot.routeLoop?(wp().index+delta+list.length)%list.length:Math.max(0,Math.min(list.length-1,wp().index+delta));
    if(list[next])props.onSelect(list[next].id);
  }

  const subtitle=createMemo(()=>{
    const w=wp();
    if(w.kind==='rtb')return [w.rtbReason??'Return to base',`Leg ${w.index+1} of ${total()}`].join(' · ');
    return [`Waypoint ${w.index+1} of ${total()}`,sourceLabels[w.source],props.plot.routeLoop?'Patrol loop':undefined].filter(Boolean).join(' · ');
  });

  const facts=createMemo(():FactRow[]=>{
    const w=wp(),list=wps(),rows:FactRow[]=[];
    const add=(label:string,text?:string,selectId?:string,suffix?:string)=>{if(text)rows.push({label,text,selectId,suffix});};
    add('Commander',props.commander);
    add('Status',w.started?(w.relative?.holdStation?'Active · Holding station':'Active · En route'):'Queued');
    const fromUnit=w.index===0||w.kind==='rtb'&&w.started;
    const prev=fromUnit?props.plot.position:list[w.index-1]?.position;
    if(prev){
      const {distance,course}=coordDisplacement(prev,w.position);
      add(fromUnit?'From unit':`From WP ${w.index}`,`${String(course).padStart(3,'0')}° · ${formatNmi(distance)}`);
    }
    if(w.kind==='rtb'){
      add(w.baseEstimated?'Estimated base (launch deck)':'Recovery base',w.baseLabel??w.baseActorId,w.baseActorId);
      add('Reason',w.rtbReason??'Return to base');
      add('Base position',formatPoint(w.position));
      return rows;
    }
    if(w.relative){
      const r=w.relative;
      add('Reference unit',r.referenceLabel??r.referenceActorId,r.referenceActorId);
      add('Relative offset',`${String(Math.round(r.bearingDeg)).padStart(3,'0')}° ${r.rotateWithReference?'relative':'true'} · ${formatNmi(r.distanceNmi)}`);
      if(r.holdStation)add('Station','Hold indefinitely');
      add('Resolved position',formatPoint(w.position));
    }else{
      add('Position',formatPoint(w.position));
    }
    if(w.attack){
      const a=w.attack;
      if(a.trackId)add('Attack target',a.targetLabel??a.trackId,a.trackId);
      else if(a.point)add('Attack point',formatPoint(a.point));
      add('Weapon',a.weaponLabel??'Auto');
      if(a.rounds!=null){
        const salvoText=a.salvo?` (${a.salvo.replaceAll('_',' ')})`:'';
        add('Salvo',`${a.rounds} ${a.rounds===1?'round':'rounds'}${salvoText}`);
      }
      if(a.radiusNmi!=null)add('Area radius',formatNmi(a.radiusNmi));
      const targetCoord=a.trackId?props.targetPositions.get(a.trackId):a.point;
      if(targetCoord){
        const {distance,course}=coordDisplacement(w.position,targetCoord);
        if(distance>.05)add('Launch vector',`${String(course).padStart(3,'0')}° · ${formatNmi(distance)}`);
      }
    }
    add('Speed',humanize(w.speed));
    if(w.altitudeFt!=null)add('Altitude',`${formatNumber.format(w.altitudeFt)} ft`);
    if(w.depthFt!=null)add('Depth',`${formatNumber.format(w.depthFt)} ft`);
    else if(w.vertical)add(props.plot.domain==='submarine'?'Depth band':'Altitude band',humanize(w.vertical));
    if(w.posture)add('Posture',`Weapons ${w.posture}`);
    if(w.emcon!==undefined)add('EMCON',w.emcon?'On':'Off');
    const sensors=[
      w.airRadar!==undefined?`Air radar ${w.airRadar?'on':'off'}`:undefined,
      w.surfaceRadar!==undefined?`Surface radar ${w.surfaceRadar?'on':'off'}`:undefined,
      w.activeSonar!==undefined?`Active sonar ${w.activeSonar?'on':'off'}`:undefined,
      w.towedSonar!==undefined?`Towed sonar ${w.towedSonar?'deploy':'retract'}${w.towedSonar&&w.towedDurationS?` (${formatNumber.format(w.towedDurationS)} s)`:''}`:undefined,
    ].filter(Boolean);
    if(sensors.length)add('Sensors',sensors.join(' · '));
    if(w.visualTrackId)add('Visual ID',w.visualTargetLabel??w.visualTrackId,w.visualTrackId);
    if(w.finish==='return_to_base')add('On arrival','Return to base');
    else if(w.finish==='return_to_station')add('On arrival','Return to station');
    else if(w.finish==='refuel')add('On arrival',w.tankerLabel??w.tankerId??'Refuel',w.tankerId,w.tankerLabel||w.tankerId?' (refuel)':undefined);
    return rows;
  });

  return <section class="object track-card waypoint-card" aria-label="Selected waypoint">
    <header>
      <i class="track-card-glyph" aria-hidden="true" style={{color:props.plot.color}}>{ntdsGlyph(props.plot.domain,props.plot.affiliation,undefined,props.plot.commandShip)}</i>
      <div>
        <h2><button type="button" class="card-unit-link" title={`Inspect ${props.plot.label}`} onClick={()=>props.onSelect(props.plot.id)}>{props.plot.label}</button></h2>
        <small>{subtitle()}</small>
      </div>
      <IconButton label="Dismiss waypoint details" onClick={props.onClose}><HugeiconsIcon icon={Cancel01Icon} aria-hidden="true"/></IconButton>
    </header>
    <div class="route-switcher" role="navigation" aria-label="Route waypoints">
      <IconButton class="route-nav" label="Previous waypoint" disabled={!hasPrev()} onClick={()=>step(-1)}><HugeiconsIcon icon={ArrowLeft01Icon} aria-hidden="true"/></IconButton>
      <div class="route-steps">
        <For each={wps()}>{item=><button type="button" class="route-step"
          classList={{'is-attack':item.kind==='attack','is-rtb':item.kind==='rtb'}}
          aria-pressed={item.id===wp().id}
          title={item.kind==='rtb'?`${item.rtbReason??'Return to base'}${item.baseLabel?` → ${item.baseLabel}`:''}`:`Waypoint ${item.index+1}${item.started?' · Active':''}${item.attack?' · Attack':''}`}
          onClick={()=>props.onSelect(item.id)}>{waypointBadge(item)}</button>}</For>
      </div>
      <IconButton class="route-nav" label="Next waypoint" disabled={!hasNext()} onClick={()=>step(1)}><HugeiconsIcon icon={ArrowRight01Icon} aria-hidden="true"/></IconButton>
    </div>
    <Show when={facts().length}><dl class="fact-list"><For each={facts()}>{row=><div><dt>{row.label}</dt><dd>
      <Show when={row.selectId} fallback={row.text}><button type="button" class="fact-link" onClick={()=>props.onSelect(row.selectId!)}>{row.text}</button>{row.suffix??''}</Show>
    </dd></div>}</For></dl></Show>
  </section>;
}
