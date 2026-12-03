export const defaultRoutineGapCapSeconds=20;
export const defaultRoutineMinSimSeconds=30;

type Entry={nextWall:number;lastSim?:number};

/** Monotonic wall-time scheduler with staggered slots and a simulated-time progress floor. */
export class ReviewClock {
  private entries=new Map<number,Entry>();
  private nextSlotWall?:number;
  private resetCount=0;
  private readonly phaseFraction:number;

  constructor(phaseFraction=0){
    this.phaseFraction=phaseFraction;
  }

  /** Spacing between routine reviews so groups created or reset together do not burst simultaneously. */
  gap(baseInterval:number,activeCount:number){
    return Math.min(defaultRoutineGapCapSeconds,baseInterval/Math.max(2,activeCount));
  }

  /** Minimum simulated time before another routine review fires (prevents spam when sim stalls). */
  minSimAdvance(interval:number){
    return Math.min(defaultRoutineMinSimSeconds,interval/2);
  }

  due(id:number,now:number,simS:number,interval:number){
    if(this.nextSlotWall!==undefined&&now<this.nextSlotWall)return false;
    const entry=this.entries.get(id);
    if(!entry)return true;
    if(now<entry.nextWall)return false;
    if(entry.lastSim===undefined)return true;
    return simS<entry.lastSim||simS-entry.lastSim>=this.minSimAdvance(interval);
  }

  overdueAt(id:number){
    return this.entries.get(id)?.nextWall??-Infinity;
  }

  get generation(){return this.resetCount;}

  /** Start the phase when there is eligible routine work, not while the opening or pause blocks it. */
  slotReady(now:number,baseInterval:number,activeCount:number){
    this.nextSlotWall??=now+this.gap(baseInterval,activeCount)*this.phaseFraction;
    return now>=this.nextSlotWall;
  }

  consumeSlot(now:number,baseInterval:number,activeCount:number){
    this.nextSlotWall=now+this.gap(baseInterval,activeCount);
  }

  /** Schedule the next routine review after the conversation receives a battlefield report. */
  schedule(id:number,now:number,interval:number,simS:number,baseInterval=interval,activeCount=1){
    const count=Math.max(activeCount,this.entries.size+(this.entries.has(id)?0:1));
    const spacing=this.gap(baseInterval,count);
    let candidate=now+interval;
    const others=[...this.entries.entries()]
      .filter(([otherId])=>otherId!==id)
      .map(([,e])=>e.nextWall)
      .sort((a,b)=>a-b);
    for(const wall of others){
      if(candidate>wall-spacing&&candidate<wall+spacing)candidate=wall+spacing;
    }
    this.entries.set(id,{nextWall:candidate,lastSim:simS});
    return candidate;
  }

  reset(){
    this.entries.clear();
    this.nextSlotWall=undefined;
    this.resetCount++;
  }

  forget(id:number){
    this.entries.delete(id);
  }
}
