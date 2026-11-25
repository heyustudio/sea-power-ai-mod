import type {SideSettings} from '../shared/settings.ts';

export type SaveStatus='saved'|'saving'|'error';

/** Save both sides together. Keep one write in flight and send only the latest pending edit. */
export function profileAutoSave(write:(settings:SideSettings)=>Promise<void>,status:(status:SaveStatus)=>void){
  let pending:SideSettings|undefined,running=false;
  async function flush(){
    if(running||!pending)return;
    running=true;status('saving');
    try{
      while(pending){
        const settings=pending;pending=undefined;
        try{await write(settings);}catch{pending??=settings;status('error');return;}
      }
      status('saved');
    }finally{running=false;}
  }
  return {update(settings:SideSettings){pending=settings;return flush();},retry:flush};
}
