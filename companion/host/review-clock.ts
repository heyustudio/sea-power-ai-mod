export const defaultRoutineGapCapSeconds=20;
export const defaultRoutineMinSimSeconds=30;

type Entry={nextWall:number;lastSim?:number};

/** Monotonic wall-time scheduler with staggered slots and a simulated-time progress floor. */
export class ReviewClock {
  private entries=new Map<number,Entry>();
  private nextSlotWall=-Infinity;
  private freshReset=true;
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
    if(now<this.nextSlotWall)return false;
    const entry=this.entries.get(id);
    if(!entry)return true;
    if(now<entry.nextWall)return false;
    if(entry.lastSim===undefined)return true;
    return simS<entry.lastSim||simS-entry.lastSim>=this.minSimAdvance(interval);
  }

  overdueAt(id:number){
    return this.entries.get(id)?.nextWall??-Infinity;
  }

  /**
   * Schedule the next routine review for `id`, staggering it away from other scheduled reviews.
   * When `consumeSlot` is true (a routine review was just dispatched), also advances the side's
   * pacing slot so another routine review waits at least `gap` seconds.
   */
  schedule(id:number,now:number,interval:number,simS:number,baseInterval=interval,activeCount=1,consumeSlot=false){
    const count=Math.max(activeCount,this.entries.size+(this.entries.has(id)?0:1));
    const spacing=this.gap(baseInterval,count);
    const isNew=!this.entries.has(id);
    let candidate=now+interval+(isNew?spacing*this.phaseFraction:0);
    const others=[...this.entries.entries()]
      .filter(([otherId])=>otherId!==id)
      .map(([,e])=>e.nextWall)
      .sort((a,b)=>a-b);
    for(const wall of others){
      if(candidate>=wall-spacing&&candidate<wall+spacing)candidate=wall+spacing;
    }
    this.entries.set(id,{nextWall:candidate,lastSim:simS});
    if(consumeSlot){
      const slotStep=this.freshReset&&this.phaseFraction>0?spacing*(1-this.phaseFraction):spacing;
      this.freshReset=false;
      this.nextSlotWall=Math.max(this.nextSlotWall,now+slotStep);
    }
    return candidate;
  }

  reset(){
    this.entries.clear();
    this.nextSlotWall=-Infinity;
    this.freshReset=true;
  }

  forget(id:number){
    this.entries.delete(id);
  }
}
