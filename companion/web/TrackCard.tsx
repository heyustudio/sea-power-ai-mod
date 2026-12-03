import {createMemo,For,Show} from 'solid-js';
import {HugeiconsIcon} from '@hugeicons/solid-js';
import {Cancel01Icon} from '@hugeicons/core-free-icons';
import {ntdsGlyph,symbolLabel} from '../shared/ntds.ts';
import type {Plot} from '../shared/replay.ts';
import type {TrackInspection} from '../shared/track-inspection.ts';
import type {UnitInventory} from '../shared/unit-inventory.ts';
import {IconButton} from './IconButton.tsx';
import {jammingBadge,waypointBadge} from './track-overlays.ts';

const formatNumber=new Intl.NumberFormat(undefined,{maximumFractionDigits:0});
const measure=(value:number|undefined,unit:string)=>Number.isFinite(value)?`${formatNumber.format(value!)} ${unit}`:undefined;
const humanize=(value:string|undefined)=>value?.replaceAll('_',' ').replace(/^./,first=>first.toUpperCase());
const humanizeActivity=(value:string|undefined)=>{
  if(!value)return;
  const known:Record<string,string>={
    ReturnToBase:'Return to base',ReturningToBase:'Returning to base',BingoFuel:'Bingo fuel',
    PerformingAirOps:'Performing air ops',MovingInFormation:'Moving in formation',
    AdvancedMissileEvasion:'Missile evasion',Default:'Default',Loitering:'Loitering',Aligning:'Aligning',
  };
  if(known[value])return known[value];
  return value.replaceAll('_',' ').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/^./,c=>c.toUpperCase());
};
const coordinate=(value:number,positive:string,negative:string)=>`${Math.abs(value).toFixed(3)}° ${value<0?negative:positive}`;
const domains={aircraft:'Aircraft',helicopter:'Helicopter',surface:'Surface ship',submarine:'Submarine',land:'Land unit',missile:'Missile',torpedo:'Torpedo',unknown:'Type unknown'};
const phaseLabels:Record<string,string>={queued:'Queued',mount:'Firing',in_flight:'In flight',aligning:'Aligning'};
const angleDiff=(a:number,b:number)=>{const d=Math.abs(((a-b)%360+540)%360-180);return d;};

type FactRow={label:string;text?:string;link?:{id:string;text:string};prefix?:string;suffix?:string};

function InventoryDetails(props:{inventory:UnitInventory}){
  return <details class="track-inventory"><summary>Weapons &amp; flight deck</summary>
    <Show when={props.inventory.weapons}>{weapons=><section>
      <h3>Reported weapons</h3>
      <Show when={weapons().length} fallback={<small>No supported weapons reported.</small>}><ul><For each={weapons()}>{w=><li>{w.label}<span>{[w.rounds==null?'Count unknown':`${w.rounds} rounds`,w.rangeNmi!=null?`${formatNumber.format(w.rangeNmi)} nmi`:undefined].filter(Boolean).join(' · ')}</span></li>}</For></ul></Show>
    </section>}</Show>
    <Show when={props.inventory.aircraft}>{aircraft=><section>
      <h3>Aircraft inventory</h3>
      <Show when={aircraft().length} fallback={<small>No aircraft reported.</small>}><ul><For each={aircraft()}>{a=><li><div>{a.name}<Show when={a.loadouts.length}><small>{a.loadouts.join(', ')}</small></Show></div><span>×{a.count}</span></li>}</For></ul></Show>
    </section>}</Show>
    <Show when={props.inventory.deck}>{deck=><section>
      <h3>Flight deck</h3><small>{deck().pending} pending · {deck().launchTasks} launch tasks{deck().recovering?' · Recovery in progress':''}</small>
      <ul><For each={deck().groups}>{g=><li><div>{g.name}<small>{[g.loadout,humanize(g.phase)].filter(Boolean).join(' · ')}</small></div><span>×{g.count}</span></li>}</For></ul>
    </section>}</Show>
  </details>;
}

export function TrackCard(props:{
  track:Plot;
  inspection?:TrackInspection;
  inventory?:UnitInventory;
  commander?:string;
  timeLabel?:string;
  truth:boolean;
  onSelect:(id:string)=>void;
  onClose:()=>void;
}){
  const t=()=>props.track;
  const unitInfo=()=>props.inspection?.kind==='unit'?props.inspection:undefined;
  const contactInfo=()=>props.inspection?.kind==='contact'?props.inspection:undefined;
  const weaponInfo=()=>props.inspection?.kind==='weapon'?props.inspection:undefined;

  const subtitle=createMemo(()=>{
    const p=t();
    const classLabel=p.details?.classLabel&&p.details.classLabel.trim().toLowerCase()!==p.label.trim().toLowerCase()?p.details.classLabel:undefined;
    return [p.commandShip?'Surface formation leader':domains[p.domain],classLabel,symbolLabel(p.affiliation,props.truth)].filter(Boolean).join(' · ');
  });

  const alerts=createMemo(()=>{
    const list:string[]=[];
    for(const eff of t().details?.effects??[]){const text=humanize(eff);if(text)list.push(text);}
    const u=unitInfo();
    if(u?.landAheadNmi!==undefined)list.push(`Land ahead in ${u.landAheadNmi.toFixed(1)} nmi`);
    if(u?.airDefenseBusy)list.push('Air defense active');
    return list;
  });

  const facts=createMemo(():FactRow[]=>{
    const {kind,domain,heading,position,bearing,details:d,electronicWarfare:ew}=t();
    const fix=position?`${coordinate(position[1],'N','S')}, ${coordinate(position[0],'E','W')}`:undefined;
    if(t().destroyedAt!==undefined){
      const rows:FactRow[]=[{label:'Condition',text:'Destroyed'}];
      if(props.timeLabel)rows.push({label:'Confirmed',text:props.timeLabel});
      if(fix)rows.push({label:'Last reported position',text:fix});
      return rows;
    }

    const rows:FactRow[]=[];
    const add=(label:string,text?:string)=>{if(text)rows.push({label,text});};
    const height=d?.heightFt,depth=domain==='submarine',airborne=domain==='aircraft'||domain==='helicopter'||domain==='missile';
    const stationaryLand=domain==='land'&&!(d?.speedKnots&&d.speedKnots>0);
    const fmtHeading=Number.isFinite(heading)?`${String(Math.round((heading!%360+360)%360)%360).padStart(3,'0')}°`:undefined;

    if(kind==='Owned'){
      const u=unitInfo();
      add('Commander',props.commander);
      const actText=humanizeActivity(d?.activity);
      if(u?.activityTarget){
        const reason=u.activityTarget.reason?` (${u.activityTarget.reason.replaceAll('_',' ')})`:'';
        rows.push({label:'Activity',prefix:actText?`${actText} → `:'',link:{id:u.activityTarget.trackId,text:u.activityTarget.label},suffix:reason});
      }else if(actText){
        const ownerSuffix=u?.movementOwner&&actText.toLowerCase()!==u.movementOwner.toLowerCase()?` · ${u.movementOwner}`:'';
        add('Activity',`${actText}${ownerSuffix}`);
      }else if(u?.movementOwner){
        add('Control',u.movementOwner);
      }
      if(d?.damage&&d.damage!=='unknown')add('Condition',humanize(d.damage));
      if(u?.formation){
        const f=u.formation;
        if(f.role==='leader')add('Formation','Leader');
        else if(f.leaderId&&f.leaderLabel)rows.push({label:'Formation',prefix:'Leader ',link:{id:f.leaderId,text:f.leaderLabel}});
        else add('Formation','Follower');
      }
      if(!stationaryLand||u?.commandSpeedKnots!=null){
        const actual=measure(d?.speedKnots,'kt');
        const ordered=u?.commandSpeedKnots!=null&&(!Number.isFinite(d?.speedKnots)||Math.abs(u.commandSpeedKnots-d!.speedKnots!)>=1)
          ?`ordered ${formatNumber.format(u.commandSpeedKnots)} kt`:undefined;
        add('Speed',actual&&ordered?`${actual} (${ordered})`:actual??(ordered?humanize(ordered):undefined));
      }
      if(!stationaryLand)add('Heading',fmtHeading);
      if(depth)add('Depth',measure(height==null?undefined:Math.abs(height),'ft'));
      else if(airborne)add('Altitude',measure(height,'ft'));
      if(u?.fuel){
        const f=u.fuel;
        if(f.basis==='unlimited')add('Fuel',f.canTanker?'Unlimited · Tanker':'Unlimited');
        else{
          const parts=[
            f.pct!=null?`${Math.round(f.pct)}%`:undefined,
            f.rangeNmi!=null?`${formatNumber.format(f.rangeNmi)} nmi${f.basis==='recovery_margin'?' margin':' range'}`:undefined,
            f.canTanker?'Tanker':undefined,
          ].filter(Boolean);
          add('Fuel',parts.join(' · '));
        }
      }
      if(u?.homeBase)rows.push({label:u.homeBase.estimated?'Recorded launch deck':'Home / recovery base',link:{id:u.homeBase.actorId,text:u.homeBase.label}});
      add('Posture',u?.posture);
      add('EMCON',humanize(u?.emcon));
      add('Radars',u?.radars);
      add('Sonar',u?.sonar);
      if(u?.silentRunning!==undefined)add('Silent running',u.silentRunning?'On':'Off');
      add('Snorkel',humanize(u?.snorkel));
      add('Sonobuoys',humanize(u?.sonobuoyMode));
      add('Position',fix);
      add('Electronic warfare',jammingBadge(t()));
      add('Jammer bearings',ew?.jam_bearings_true_deg?.map(b=>`${b}° true`).join(', '));
      return rows;
    }

    if(kind==='Contact'){
      const c=contactInfo();
      const status=[humanize(c?.trackState),humanize(c?.identification)].filter(Boolean).join(' · ');
      add('Track status',status);
      add(d?.speedSource?`${d.speedSource} speed`:'Reported speed',measure(d?.speedKnots,'kt'));
      if(d?.courseDeg!=null){
        const basis=d.courseSource?` (${d.courseSource.toLowerCase()})`:'';
        add('Est. course',`${String(d.courseDeg).padStart(3,'0')}°${basis}`);
      }
      if(depth)add('Depth',measure(height==null?undefined:Math.abs(height),'ft'));
      else if(airborne)add('Reported altitude',measure(height,'ft'));
      add('Estimated position',fix);
      if(bearing)add('Bearing',bearing.halfWidthDeg!=null?`${String(Math.round(bearing.degrees)).padStart(3,'0')}° ± ${Math.round(bearing.halfWidthDeg)}°`:`${String(Math.round(bearing.degrees)).padStart(3,'0')}°`);
      if(c?.uncertainty)add('Uncertainty',`±${c.uncertainty.majorNmi.toFixed(1)} × ${c.uncertainty.minorNmi.toFixed(1)} nmi`);
      if(c?.radarEchoSize&&c.identification!=='identified')add('Radar echo',humanize(c.radarEchoSize));
      if(c?.hailAttempted)add('Radio hail','Attempted');
      add('Report age',measure(d?.ageS,'s'));
      add('Electronic warfare',jammingBadge(t()));
      add(ew?.jam_bearing_basis==='estimated_from_own_emitter'?'Est. jammer bearings':'Jammer bearings',ew?.jam_bearings_true_deg?.map(b=>`${b}° true`).join(', '));
      if(c?.signatures?.length)add('Signatures',c.signatures.map(s=>s.label).join(', '));
      if(c?.weaponRanges?.length)add('Possible reach',c.weaponRanges.map(w=>`${w.weaponName} (${formatNumber.format(w.rangeNmi)} nmi)`).join(' · '));
      return rows;
    }

    if(kind==='Owned weapon'){
      const w=weaponInfo();
      add('Type',w?.weaponType);
      if(w?.launcherId)rows.push({label:'Launcher',link:{id:w.launcherId,text:w.launcherLabel??w.launcherId}});
      if(w?.targetTrackId)rows.push({label:'Target',link:{id:w.targetTrackId,text:w.targetLabel??w.targetTrackId}});
      add('Speed',measure(d?.speedKnots,'kt'));
      add('Heading',fmtHeading);
      add(domain==='torpedo'?'Depth':'Altitude',measure(height==null?undefined:domain==='torpedo'?Math.abs(height):height,'ft'));
      add('Position',fix);
      return rows;
    }

    // Tacview / recorded truth tracks
    if(!stationaryLand)add('Speed',measure(d?.speedKnots,'kt'));
    if(!stationaryLand)add('Heading',fmtHeading);
    if(d?.courseDeg!=null&&(!Number.isFinite(heading)||angleDiff(heading!,d.courseDeg)>2))
      add('Course over ground',`${String(d.courseDeg).padStart(3,'0')}°`);
    if(depth)add('Depth',measure(height==null?undefined:Math.abs(height),'ft'));
    else if(airborne)add('Altitude',measure(height,'ft'));
    add('Position',fix);
    return rows;
  });

  const routeWaypoints=()=>t().waypoints??[];
  const engagements=()=>unitInfo()?.engagements??[];
  const detections=()=>contactInfo()?.detections??[];

  return <section class="object track-card" aria-label="Selected track">
    <header><i class="track-card-glyph" aria-hidden="true" style={{color:t().color}}>{ntdsGlyph(t().domain,t().affiliation,undefined,t().commandShip)}</i>
      <div><h2>{t().label}</h2><small>{subtitle()}</small></div>
      <IconButton label="Dismiss track details" onClick={props.onClose}><HugeiconsIcon icon={Cancel01Icon} aria-hidden="true"/></IconButton>
    </header>
    <Show when={alerts().length}><p class="track-effects">{alerts().join(' · ')}</p></Show>
    <Show when={facts().length}><dl class="fact-list"><For each={facts()}>{row=><div><dt>{row.label}</dt><dd>
      <Show when={row.link} fallback={row.text}>{link=><>{row.prefix??''}<button type="button" class="fact-link" onClick={()=>props.onSelect(link().id)}>{link().text}</button>{row.suffix??''}</>}</Show>
    </dd></div>}</For></dl></Show>
    <Show when={engagements().length}><section class="track-section" aria-label="Active engagements">
      <h3>Active engagements</h3>
      <ul class="track-compact-list"><For each={engagements()}>{e=><li>
        <button type="button" class="fact-link" onClick={()=>props.onSelect(e.trackId)}>{e.label}</button>
        <span>{e.phases.map(p=>phaseLabels[p]??humanize(p)).join(' · ')}</span>
      </li>}</For></ul>
    </section></Show>
    <Show when={routeWaypoints().length}><section class="track-section" aria-label="Unit route">
      <h3>{routeWaypoints().every(w=>w.kind==='rtb')?'Return to base':`Route · ${routeWaypoints().length} ${routeWaypoints().length===1?'waypoint':'waypoints'}${t().routeLoop?' (loop)':''}`}</h3>
      <div class="route-steps"><For each={routeWaypoints()}>{wp=><button type="button" class="route-step"
        classList={{'is-attack':wp.kind==='attack','is-rtb':wp.kind==='rtb'}}
        title={wp.kind==='rtb'?`${wp.rtbReason??'Return to base'}${wp.baseLabel?` → ${wp.baseLabel}`:''}`:`Inspect waypoint ${wp.index+1}${wp.started?' · Active':''}${wp.attack?' · Attack':''}`}
        onClick={()=>props.onSelect(wp.id)}>{waypointBadge(wp)}</button>}</For></div>
    </section></Show>
    <Show when={detections().length}><section class="track-section" aria-label="Contact detections">
      <h3>Detected by</h3>
      <ul class="track-compact-list"><For each={detections()}>{d=><li>
        <Show when={d.observerActorId} fallback={<span>{d.observerLabel??'Own force'}</span>}>
          <button type="button" class="fact-link" onClick={()=>props.onSelect(d.observerActorId!)}>{d.observerLabel??d.observerActorId}</button>
        </Show>
        <span>{d.sensorLabel}</span>
      </li>}</For></ul>
    </section></Show>
    <Show when={props.inventory}>{inventory=><InventoryDetails inventory={inventory()}/>}</Show>
  </section>;
}
