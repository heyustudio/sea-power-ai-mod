import {wrap} from './recording.ts';

export type PanLimits={yaw:number;pitch:number;acceleration:number;response:number;aimResponse:number;aimLag:number};
export type Angles={yaw:number;pitch:number};
type Head=Angles&{vy:number;vp:number;aimYaw:number;aimPitch:number};
// Same tripod head as CinemaFraming.FlybyPan. Limits are exported by the production curves build.
export function advance(head:Head,aim:Angles,dt:number,k:PanLimits):Head{
  if(!(dt>0))return head;
  const decay=Math.exp(-dt/k.aimResponse),lag=(delta:number)=>Math.max(-k.aimLag,Math.min(k.aimLag,delta*decay));
  const aimYaw=wrap(aim.yaw-lag(wrap(aim.yaw-head.aimYaw))),aimPitch=aim.pitch-lag(aim.pitch-head.aimPitch);
  const dy=wrap(aimYaw-head.yaw),dp=aimPitch-head.pitch,d=Math.hypot(dy,dp);
  // Reserve room to brake to rest: v²/(2a) + v*dt/2 <= remaining angle.
  const speed=Math.min(k.yaw,2*d/(Math.sqrt(dt*dt/4+2*d/k.acceleration)+dt/2),d*(-Math.expm1(-dt/k.response))/dt);
  const y=d?speed*dy/d:0,p=d?Math.max(-k.pitch,Math.min(k.pitch,speed*dp/d)):0;
  const change=Math.hypot(y-head.vy,p-head.vp),mix=change?Math.min(1,k.acceleration*dt/change):1;
  const vy=head.vy+(y-head.vy)*mix,vp=head.vp+(p-head.vp)*mix;
  return {yaw:wrap(head.yaw+vy*dt),pitch:head.pitch+vp*dt,vy,vp,aimYaw,aimPitch};
}

/** Integrate on the spectator timeline, not browser FPS. Cache only the current take;
 * a paused redraw, loop, seek or A/B recall samples the same pan at the same time. */
export class FlybyTrack{
  private steps:Head[];
  private aim:(t:number)=>Angles|undefined;private limits:PanLimits;
  constructor(aim:(t:number)=>Angles|undefined,limits:PanLimits){this.aim=aim;this.limits=limits;const initial=aim(0);if(!initial)throw Error('Missing initial flyby bearing');this.steps=[{...initial,vy:0,vp:0,aimYaw:initial.yaw,aimPitch:initial.pitch}];}
  at(t:number):Angles{const frame=Math.max(0,t)*60,i=Math.floor(frame);
    while(this.steps.length<=Math.ceil(frame)){const n=this.steps.length,previous=this.steps[n-1],aim=this.aim(n/60);
      this.steps.push(aim?advance(previous,aim,1/60,this.limits):{...previous,vy:0,vp:0});}
    const a=this.steps[i],b=this.steps[Math.ceil(frame)],f=frame-i;return {yaw:a.yaw+wrap(b.yaw-a.yaw)*f,pitch:a.pitch+(b.pitch-a.pitch)*f};
  }
}
