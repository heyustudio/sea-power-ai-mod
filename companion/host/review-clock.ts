/** Simulation time determines when work is due. There is no queue of missed intervals. */
export class ReviewClock {
  private next=new Map<number,number>();
  due(id:number,now:number,interval:number){
    const deadline=this.next.get(id);if(deadline!==undefined&&now<deadline)return false;
    this.next.set(id,now+interval);return true;
  }
  reset(){this.next.clear();}
  schedule(id:number,now:number,interval:number){this.next.set(id,now+interval);}
  forget(id:number){this.next.delete(id);}
}
