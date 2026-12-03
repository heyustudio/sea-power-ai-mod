import type {Row} from '../shared/replay.ts';
import type {Ownership} from '../shared/ownership.ts';
import type {MissionEvent} from './mission-events.ts';
import {reportedContactPoint} from './contacts.ts';
import {distanceNmi,type Point} from './point-ref.ts';

type Notice={
  nearestId:string;type:string;affiliation:number;identification:number;label:string|null;band:string|null;
  tight:boolean;timed:boolean;error:number;point:Point;distance:number;direction:number;count:number;
};
type Heard=Notice & {turn:number;at:number};

const trackedTypes=new Set(['aircraft','helicopter','surface','missile']);
const retentionSimS=300;
const reopenSimS=180;
const freshAge=(v:unknown):boolean=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=10;

/** An undated retained ellipse can match an earlier notice, but cannot establish fresh evidence. */
function digestFix(c:Row){
  const state=c.details?.track_state;
  if(c.bearing_sector||state===3)return;
  const point=reportedContactPoint(c);
  if(!point)return;
  const freshPosition=state===1&&freshAge(c.age_sim_s);
  const timed=freshPosition||c.details?.detections_known===true&&Array.isArray(c.details.detections)&&
    c.details.detections.some((d:Row)=>d.source==='local'&&freshAge(d.age_sim_s));
  const extent=c.uncertainty_ellipse?.semi_major_nmi;
  if(timed||c.age_sim_s==null&&(state===0||state===2)&&Number.isFinite(extent)&&extent>0)return {point,timed,freshPosition};
}

function sameSector(a:Notice,b:Notice){
  if(a.nearestId!==b.nearestId||a.type!==b.type)return false;
  if(Math.abs((a.direction-b.direction+540)%360-180)>45)return false;
  const radius=a.tight&&b.tight?15:Math.min(60,Math.max(30,a.error,b.error));
  return distanceNmi(a.point,b.point)<=radius;
}

/** True when a previously delivered notice already conveyed at least as much plot information. */
function coversInfo(heard:Notice,next:Notice){
  if(!sameSector(heard,next))return false;
  if(next.band!==null&&heard.band!==next.band)return false;
  if(next.affiliation===3&&heard.affiliation!==3)return false;
  if(heard.identification<next.identification)return false;
  if(next.identification>=2&&next.label&&heard.label!==next.label)return false;
  if(next.tight&&!heard.tight)return false;
  return true;
}

/** Global plot notifications only. Remember pictures actually delivered on distinct Theater turns. */
export class TheaterContactDigest {
  private facts=new WeakMap<MissionEvent,Notice>();
  private history:Heard[]=[];
  private turn=0;
  clear(){this.history=[];this.facts=new WeakMap();}

  capture(e:MissionEvent,c:Row,s:Row,owners:Ownership){
    const type=c.details?.reported_type;
    if(!trackedTypes.has(type))return;
    const fix=digestFix(c);
    if(!fix)return;
    const {point,timed}=fix;
    const rawError=c.uncertainty_ellipse?.semi_major_nmi??c.uncertainty_radius_nmi;
    const tight=fix.freshPosition&&Number.isFinite(rawError)&&rawError>=0&&rawError<=10;
    const error=Number.isFinite(rawError)&&rawError>=0?rawError:30;
    let nearest:Row|undefined,distance=Infinity,ownedByTheater=false;
    // Prefer a Theater-held unit. If all live units are delegated, the side's
    // nearest assigned unit is still a valid anchor for Theater's global feed.
    for(const assigned of [false,true]){
      for(const u of s.own_units){
        if(Boolean(owners[u.actor_id])!==assigned||u.tactical_state?.damage_state==='destroyed')continue;
        if((u.kind===3||u.kind===4)&&u.tactical_state?.activity==='NoMotionController')continue;
        const gap=distanceNmi(u.position,point);
        if(gap<distance){nearest=u;distance=gap;ownedByTheater=!assigned;}
      }
      if(nearest)break;
    }
    if(!nearest)return;
    if(distance<=20&&(type!=='missile'||ownedByTheater))return;
    const height=c.details?.reported_height_ft;
    const band=(type==='aircraft'||type==='helicopter')&&Number.isFinite(height)?(height<1000?'low':height<10000?'middle':'high'):null;
    const radius=tight?15:Math.min(60,Math.max(30,error));
    let count=0;
    for(const other of s.contacts){
      if(other.affiliation===1||other.affiliation===2||other.details?.reported_type!==type||other.details?.track_state===2)continue;
      const otherFix=digestFix(other);
      if(otherFix?.timed&&distanceNmi(point,otherFix.point)<=radius)count++;
    }
    const origin=nearest.position,rad=Math.PI/180,lon=((point.longitude_deg-origin.longitude_deg+540)%360)-180;
    const direction=Math.atan2(lon*Math.cos((point.latitude_deg+origin.latitude_deg)*rad/2),point.latitude_deg-origin.latitude_deg)/rad;
    const identification=c.details?.identification??0;
    const label=identification>=2&&typeof c.classification?.label==='string'?c.classification.label:null;
    const anchor=ownedByTheater?nearest.actor_id:`group:${owners[nearest.actor_id]}`;
    this.facts.set(e,{nearestId:anchor,type,affiliation:c.affiliation??0,identification,label,band,tight,timed,error,point,distance,direction,count});
  }
  private repeat(f:Notice,at:number){
    const requiredTurns=f.type==='missile'?1:2;
    const turns=new Set<number>();
    let maxCount=0,minDistance=Infinity;
    for(let i=this.history.length-1;i>=0;i--){
      const h=this.history[i];
      if(at-h.at>=retentionSimS)break;
      if(!coversInfo(h,f))continue;
      turns.add(h.turn);
      if(h.count>maxCount)maxCount=h.count;
      if(h.distance<minDistance)minDistance=h.distance;
    }
    if(turns.size<requiredTurns)return false;
    return f.count<=maxCount&&f.distance>=minDistance-10;
  }
  shouldWake(events:MissionEvent[]){
    if(!events.length)return false;
    let first=Infinity,last=-Infinity;
    for(const e of events){
      const f=this.facts.get(e);
      if(!f||!this.repeat(f,e.simulation_s))return true;
      first=Math.min(first,e.simulation_s);last=Math.max(last,e.simulation_s);
    }
    // Continued activity can open a turn. A clock tick alone never releases a digest.
    return last-first>=reopenSimS;
  }
  delivered(events:MissionEvent[],at:number){
    this.history=this.history.filter(h=>at-h.at<retentionSimS);this.turn++;
    for(const e of events){
      const f=this.facts.get(e);
      if(f?.timed)this.history.push({...f,at,turn:this.turn});
    }
    if(this.history.length>256)this.history.splice(0,this.history.length-256);
  }
}
