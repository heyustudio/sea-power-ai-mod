/** Monotonic wall seconds determine when work is due. There is no queue of missed intervals. */
export class ReviewClock {
  private next=new Map<number,number>();
  due(id:number,now:number){return now>=(this.next.get(id)??-Infinity);}
  reset(){this.next.clear();}
  schedule(id:number,now:number,interval:number){this.next.set(id,now+interval);}
  forget(id:number){this.next.delete(id);}
}
