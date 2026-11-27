import type {Row} from '../shared/replay.ts';
import type {Ownership} from '../shared/ownership.ts';
import type {MissionEvent} from './mission-events.ts';
import {freshFix} from './contact-wakes.ts';
import {distanceNmi,type Point} from './point-ref.ts';

type AirNotice={key:string;point:Point;distance:number;direction:number;count:number};
type Heard=AirNotice & {turn:number;at:number};
const comparable=(a:AirNotice,b:AirNotice)=>a.key===b.key&&Math.abs((a.direction-b.direction+540)%360-180)<=45&&distanceNmi(a.point,b.point)<=15;

/** Global plot notifications only. Remember pictures actually delivered on distinct Theater turns. */
export class TheaterContactDigest {
  private facts=new WeakMap<MissionEvent,AirNotice>();
  private history:Heard[]=[];
  private turn=0;
  clear(){this.history=[];this.facts=new WeakMap();}

  capture(e:MissionEvent,c:Row,s:Row,owners:Ownership){
    const type=c.details?.reported_type;
    if(type!=='aircraft'&&type!=='helicopter')return;
    const point=freshFix(c),error=c.uncertainty_ellipse?.semi_major_nmi??c.uncertainty_radius_nmi;
    if(!point||!Number.isFinite(error)||error<0||error>10)return;
    let nearest:Row|undefined,distance=Infinity;
    // Prefer a Theater-held unit. If all live units are delegated, the side's
    // nearest assigned unit is still a valid anchor for Theater's global feed.
    for(const assigned of [false,true]){
      for(const u of s.own_units){
        if(Boolean(owners[u.actor_id])!==assigned||u.tactical_state?.damage_state==='destroyed')continue;
        const gap=distanceNmi(u.position,point);
        if(gap<distance){nearest=u;distance=gap;}
      }
      if(nearest)break;
    }
    if(!nearest||distance<=20)return;
    const height=c.details.reported_height_ft;
    const band=!Number.isFinite(height)?null:height<1000?'low':height<10000?'middle':'high';
    let count=0;
    for(const other of s.contacts){if(other.affiliation===1||other.affiliation===2||other.details?.reported_type!==type)continue;
      const p=freshFix(other);if(p&&distanceNmi(point,p)<=15)count++;}
    const origin=nearest.position,rad=Math.PI/180,lon=((point.longitude_deg-origin.longitude_deg+540)%360)-180;
    const direction=Math.atan2(lon*Math.cos((point.latitude_deg+origin.latitude_deg)*rad/2),point.latitude_deg-origin.latitude_deg)/rad;
    this.facts.set(e,{key:JSON.stringify([nearest.actor_id,type,c.affiliation,c.details.identification,c.classification?.label,band]),point,distance,direction,count});
  }
  private repeat(f:AirNotice,at:number){
    let last:Heard|undefined;
    for(let i=this.history.length-1;i>=0;i--){const h=this.history[i];if(at-h.at>=60)break;
      if(!comparable(f,h))continue;
      if(!last){if(f.count>h.count||f.distance<h.distance-10)return false;last=h;}
      else if(last.turn!==h.turn)return true;
    }
    return false;
  }
  shouldWake(events:MissionEvent[]){
    if(!events.length)return false;
    let first=Infinity,last=-Infinity;
    for(const e of events){const f=this.facts.get(e);if(!f||!this.repeat(f,e.simulation_s))return true;
      first=Math.min(first,e.simulation_s);last=Math.max(last,e.simulation_s);}
    // Continued activity can open a turn. A clock tick alone never releases a digest.
    return last-first>=15;
  }
  delivered(events:MissionEvent[],at:number){
    this.history=this.history.filter(h=>at-h.at<60);this.turn++;
    for(const e of events){const f=this.facts.get(e);if(f&&!this.repeat(f,at))this.history.push({...f,at,turn:this.turn});}
    if(this.history.length>256)this.history.splice(0,this.history.length-256);
  }
}
