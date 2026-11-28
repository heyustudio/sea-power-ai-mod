import {createMemo,For,Show} from 'solid-js';
import {HugeiconsIcon} from '@hugeicons/solid-js';
import {Cancel01Icon} from '@hugeicons/core-free-icons';
import {ntdsGlyph,symbolLabel} from '../shared/ntds.ts';
import type {Plot} from '../shared/replay.ts';
import type {CommanderSide} from '../shared/settings.ts';
import type {UnitInventory} from '../shared/unit-inventory.ts';
import {IconButton} from './IconButton.tsx';
import {jammingBadge} from './track-overlays.ts';

const formatNumber=new Intl.NumberFormat(undefined,{maximumFractionDigits:0});
const measure=(value:number|undefined,unit:string)=>Number.isFinite(value)?`${formatNumber.format(value!)} ${unit}`:undefined;
const humanize=(value:string|undefined)=>value?.replaceAll('_',' ').replace(/^./,first=>first.toUpperCase());
const coordinate=(value:number,positive:string,negative:string)=>`${Math.abs(value).toFixed(3)}° ${value<0?negative:positive}`;
const domains={aircraft:'Aircraft',helicopter:'Helicopter',surface:'Surface ship',submarine:'Submarine',land:'Land unit',missile:'Missile',torpedo:'Torpedo',unknown:'Type unknown'};

function InventoryDetails(props:{inventory:UnitInventory}){
  return <details class="track-inventory"><summary>Weapons &amp; flight deck</summary>
    <Show when={props.inventory.weapons}>{weapons=><section>
      <h3>Reported weapons</h3>
      <Show when={weapons().length} fallback={<small>No supported weapons reported.</small>}><ul><For each={weapons()}>{w=><li>{w.label}<span>{w.rounds==null?'Count unknown':`${w.rounds} rounds`}</span></li>}</For></ul></Show>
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

export function TrackCard(props:{track:Plot;inventory?:UnitInventory;commander?:string;timeLabel?:string;side:CommanderSide;truth:boolean;onClose:()=>void}){
  const t=()=>props.track;
  const facts=createMemo(()=>{
    const {kind,domain,heading,position,bearing,details:d,electronicWarfare:ew}=t();
    const fix=position?`${coordinate(position[1],'N','S')}, ${coordinate(position[0],'E','W')}`:undefined;
    if(t().destroyedAt!==undefined)return ([
      ['Condition','Destroyed'],['Confirmed',props.timeLabel],['Last reported position',fix],
    ] as const).filter(([,value])=>value!=null);
    const height=d?.heightFt,depth=domain==='submarine',airborne=domain==='aircraft'||domain==='helicopter'||domain==='missile';
    const guess=kind==='Contact'?'Reported ':'';
    return ([
      ['Commander',props.commander],['Activity',humanize(d?.activity)],['Condition',humanize(d?.damage)],
      [d?.speedSource?`${d.speedSource} speed`:`${guess}Speed`,measure(d?.speedKnots,'kt')],
      [props.truth?'Course over ground':'Est. course over ground',d?.courseDeg!=null?`${String(d.courseDeg).padStart(3,'0')}°`:undefined],
      ['Heading',Number.isFinite(heading)?`${Math.round((heading!%360+360)%360)%360}°`:undefined],
      [depth?'Depth':`${guess}Altitude`,depth?measure(height==null?undefined:Math.abs(height),'ft'):airborne?measure(height,'ft'):undefined],
      [kind==='Contact'?'Estimated position':'Position',fix],
      ['Bearing',bearing?`${Math.round(bearing.degrees)}°` : undefined],['Report age',measure(d?.ageS,'s')],
      ['Electronic warfare',jammingBadge(t())],
      [ew?.jam_bearing_basis==='estimated_from_own_emitter'?'Est. jammer bearings':'Jammer bearings',ew?.jam_bearings_true_deg?.map(b=>`${b}° true`).join(', ')],
    ] as const).filter(([,value])=>value!=null);
  });
  return <section class="object track-card" aria-label="Selected track">
    <header><i class="track-card-glyph" aria-hidden="true" style={{color:t().color}}>{ntdsGlyph(t().domain,t().affiliation,undefined,t().commandShip)}</i>
      <div><h2>{t().label}</h2><small>{[t().commandShip?'Surface formation leader':domains[t().domain],t().details?.classLabel,symbolLabel(t().affiliation,props.truth)].filter(Boolean).join(' · ')}</small></div>
      <IconButton label="Dismiss track details" onClick={props.onClose}><HugeiconsIcon icon={Cancel01Icon} aria-hidden="true"/></IconButton>
    </header>
    <Show when={facts().length}><dl class="fact-list"><For each={facts()}>{([label,value])=><div><dt>{label}</dt><dd>{value}</dd></div>}</For></dl></Show>
    <Show when={t().details?.effects?.length}><p class="track-effects">{t().details!.effects!.map(humanize).join(' · ')}</p></Show>
    <Show when={props.inventory}>{inventory=><InventoryDetails inventory={inventory()}/>}</Show>
    <footer class="track-source">{props.truth?'Tacview recording':props.side==='opponent'?'Opponent snapshot':'Player snapshot'}<Show when={props.timeLabel&&t().destroyedAt===undefined}> · <time>{props.timeLabel}</time></Show>{t().details?.courseSource?` · ${t().details!.courseSource}`:''}</footer>
  </section>;
}
