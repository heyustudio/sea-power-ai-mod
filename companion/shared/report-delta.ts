// Each Pi conversation owns one cursor. Scope changes and absent or
// unacknowledged cursors re-baseline instead of patching an unknown report.
type State=Record<string,unknown>;
type Previous={scope:string;sequence:number;state:State};
type Patch={set?:State;remove?:string[];patch?:Record<string,Patch>};
function object(v:unknown):v is State{return v!==null&&typeof v==='object'&&!Array.isArray(v);}
function compare(before:State,after:State):Patch{
  const delta:Patch={};
  for(const [k,v] of Object.entries(after)){
    if(!Object.hasOwn(before,k)){(delta.set??={})[k]=v;continue;}
    const old=before[k];if(object(v)&&object(old)){const child=compare(old,v);if(Object.keys(child).length)(delta.patch??={})[k]=child;}
    else if(JSON.stringify(old)!==JSON.stringify(v))(delta.set??={})[k]=v;
  }
  for(const k of Object.keys(before))if(!Object.hasOwn(after,k))(delta.remove??=[]).push(k);
  return delta;
}
export class ReportCursor {
  private previous?:Previous;
  get sequence(){return this.previous?.sequence;}
  fork(){const copy=new ReportCursor();copy.previous=this.previous;return copy;}
  next(scope:string,sequence:number,simulation_s:number,state:State,since?:number){
    // Exactly the same JSON representation that the recipient can reconstruct.
    const canonical=JSON.parse(JSON.stringify(state));const p=this.previous;
    const packet=p&&since===p.sequence&&scope===p.scope&&sequence>=p.sequence
      ? {battlefield_delta:{base_snapshot_sequence:p.sequence,snapshot_sequence:sequence,simulation_s,state_changes:compare(p.state,canonical)}}
      : {battlefield_baseline:{snapshot_sequence:sequence,simulation_s,state:canonical}};
    this.previous={scope,sequence,state:canonical};return packet;
  }
}
