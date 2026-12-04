import {constants,openSync,fstatSync,readSync,closeSync} from 'node:fs';import {open,readdir,realpath} from 'node:fs/promises';import {basename,dirname,join,relative,resolve,sep} from 'node:path';import {createHash} from 'node:crypto';
import type {Scenario,ScenarioBriefing} from '../shared/scenarios.ts';

// The only intentionally listed hidden mission; it stays out of normal play's picker.
export const legacyOpponent='missions/Legacy/All Your Guam Belong to Us (Blue Side).ini';

const stockRoot=(game:string)=>join(game,'Sea Power_Data/StreamingAssets/original');
const briefingLimit=131072;
async function boundedBytes(root:string,path:string,limit:number){
  try{const actual=await realpath(path);if(actual!==path||!actual.startsWith(root+sep))return;
    const fd=await open(actual,'r');try{const info=await fd.stat();if(!info.isFile()||info.size>limit)return;
      const b=Buffer.alloc(info.size);const {bytesRead}=await fd.read(b,0,b.length,0);return b.subarray(0,bytesRead);}finally{await fd.close();}
  }catch{return;}
}
const bounded=async(root:string,path:string,limit:number)=>(await boundedBytes(root,path,limit))?.toString('utf8')??'';
const missionLimit=4*1024*1024;
const entities=(s:string)=>s.replace(/&(?:amp|lt|gt|quot|apos|#10|#xA);/g,x=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&#10;':'\n','&#xA;':'\n'})[x]!);
export function parseBriefingXml(xml:string){
  if(!xml)return '';
  return [...xml.matchAll(/<TextBlock\b([^>]*?)(?:\/>|>([\s\S]*?)<\/TextBlock>)/g)].map(m=>entities((m[1].match(/\bText="([^"]*)"/)?.[1]??m[2]??'')
    .replace(/<Run\b[^>]*?\bText="([^"]*)"[^>]*\/>/g,'$1').replace(/<LineBreak\s*\/>/g,'\n').replace(/<[^>]*>/g,'').trim())).filter(Boolean).join('\n\n').replace(/\r\n?/g,'\n').replace(/\n(?:[\t ]*\n){2,}/g,'\n\n').slice(0,12000);
}
export async function readStagedBriefing(dir:string){
  try{
    const fd=await open(join(dir,'briefing.xml'),constants.O_RDONLY|(constants.O_NONBLOCK??0)|(constants.O_NOFOLLOW??0));
    try{const info=await fd.stat();if(!info.isFile()||info.size>briefingLimit)return '';
      const b=Buffer.alloc(info.size);const {bytesRead}=await fd.read(b,0,b.length,0);
      return parseBriefingXml(b.subarray(0,bytesRead).toString('utf8'));
    }finally{await fd.close();}
  }catch{return '';}
}
export function readStagedBriefingSync(dir:string){
  try{
    const fd=openSync(join(dir,'briefing.xml'),constants.O_RDONLY|(constants.O_NONBLOCK??0)|(constants.O_NOFOLLOW??0));
    try{const info=fstatSync(fd);if(!info.isFile()||info.size>briefingLimit)return '';
      const b=Buffer.alloc(info.size);const bytesRead=readSync(fd,b,0,b.length,0);
      return parseBriefingXml(b.subarray(0,bytesRead).toString('utf8'));
    }finally{closeSync(fd);}
  }catch{return '';}
}
export async function briefingPane(game:string,raw:string){
  const rel=raw.replaceAll('\\','/').replace(/^.*\/StreamingAssets\/original\//i,'');
  if(!/^(?:missions|campaigns)\/.+\.ini$/i.test(rel))return '';
  try{const root=await realpath(stockRoot(game));const xml=await bounded(root,resolve(root,rel.slice(0,-4)+'_briefing','BriefingText_en.xml'),briefingLimit);
    return parseBriefingXml(xml);
  }catch{return '';}
}
function sections(text:string){
  const out=new Map<string,Map<string,string>>();let name='';for(const line of text.split(/\r?\n/)){const section=/^\s*\[([^\]]+)\]/.exec(line);if(section){name=section[1].toLowerCase();continue;}
    if(!['general','language_en','mission'].includes(name))continue;
    const pair=/^\s*(\w+)\s*=\s*(.+?)\s*$/.exec(line);if(!pair)continue;let values=out.get(name);if(!values)out.set(name,values=new Map());const key=pair[1].toLowerCase();if(!values.has(key))values.set(key,pair[2]);}return out;
}
const lines=(s:string)=>s.replace(/\\n/g,'\n');
type Entry=Scenario & {relative:string;opening:string;stockVisible:boolean};
export class ScenarioCatalog{
  private cache?:{until:number;entries:Promise<Map<string,Entry>>};
  private readonly game:string;
  constructor(game:string){this.game=game;}
  private entries(){if(!this.cache||this.cache.until<Date.now())this.cache={until:Date.now()+15000,entries:this.scan()};return this.cache.entries;}
  private async scan(){
    const found=new Map<string,Entry>();let root;try{root=await realpath(stockRoot(this.game));}catch{return found;}
    const top=join(root,'missions');if(await realpath(top).catch(()=>null)!==top)return found;
    const walk=async(dir:string,depth:number,group:string)=>{
      if(depth>4||found.size>=250)return;
      const meta=sections(await bounded(root,join(dir,'_info.ini'),65536)),hidden=meta.get('general')?.get('hidden')?.toLowerCase()==='true';
      if(hidden&&dir!==dirname(resolve(root,legacyOpponent)))return;
      const category=meta.get('language_en')?.get('name')??basename(dir);
      const entries=await readdir(dir,{withFileTypes:true}).catch(()=>[]);entries.sort((a,b)=>a.name.localeCompare(b.name));
      for(const d of entries){if(found.size>=250)break;if(d.name.startsWith('_')||d.name.startsWith('.')||/[\x00-\x1f\\:]/.test(d.name))continue;const path=join(dir,d.name);
        if(d.isDirectory()&&!hidden&&!/_(?:briefing|data)$/i.test(d.name)){await walk(path,depth+1,depth===0?'':group||category);continue;}
        if(!d.isFile()||!/\.ini$/i.test(d.name))continue;
        const rel=relative(root,path).split(sep).join('/');if(hidden&&rel!==legacyOpponent)continue;
        const bytes=await boundedBytes(root,path,missionLimit);
        const doc=sections(bytes?.toString('utf8')??''),lang=doc.get('language_en'),mission=doc.get('mission'),general=doc.get('general');
        if(!mission||general?.get('hidden')?.toLowerCase()==='true'||relVideo(root,path))continue;
        const id=createHash('sha256').update(rel).digest('hex').slice(0,24),side=mission.get('playertaskforce');
        // Never expose another side's start message, future events, or raw mission data.
        const start=side&&/^Taskforce\d+$/i.test(side)?lang?.get(`${side.toLowerCase()}startmessage`):undefined;
        found.set(id,{id,relative:rel,title:(lang?.get('name')??basename(path,'.ini')).slice(0,180),group:group||category,
           description:lines(lang?.get('description')??'').slice(0,2400),opening:lines(start?.split('|')[1]??'').slice(0,12000),
           stockVisible:!hidden});
      }
    };await walk(top,0,'');return found;
  }
  async list(opponent=false):Promise<Scenario[]>{return [...(await this.entries()).values()].filter(s=>s.stockVisible||opponent)
    .map(({id,title,group,description})=>({id,title,group,description}));}
  async get(id:string,opponent=false){
    if(!/^[a-f0-9]{24}$/.test(id))return;
    const entry=(await this.entries()).get(id);if(!entry)return;
    if(entry.stockVisible)return entry;
    if(!opponent)return;
    // Recheck the hidden exception at launch; the file can be replaced while listed.
    this.cache=undefined;
    return (await this.entries()).get(id);
  }
  async brief(id:string,opponent=false):Promise<ScenarioBriefing|undefined>{const s=await this.get(id,opponent);if(!s)return;return {id,title:s.title,group:s.group,description:s.description,briefing:await briefingPane(this.game,s.relative)||s.opening};}
}
const relVideo=(root:string,path:string)=>relative(root,path).split(sep)[1]?.toLowerCase()==='video tutorials';
