import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { githubCopilotProvider } from '@earendil-works/pi-ai/providers/github-copilot';
import type {Credential, CredentialStore} from '@earendil-works/pi-ai';

export const provider='github-copilot';
// Dedicated local credential, never loaded into the renderer or exposed in /api/settings.
export function copilotModels(directory=join(process.env.XDG_CONFIG_HOME || join(homedir(),'.config'),'sea-power-companion')) {
  const file=join(directory,'copilot.json');let tail=Promise.resolve();
  async function read(id:string):Promise<Credential|undefined> {
    if(id!==provider)return undefined;
    try{return JSON.parse(await readFile(file,'utf8'));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw Error('Copilot credential store unavailable');}
  }
  async function serial<T>(fn:()=>Promise<T>){const op=tail.then(fn);tail=op.then(()=>{},()=>{});return op;}
  const credentials:CredentialStore={read,async list(){const c=await read(provider);return c?[{providerId:provider,type:c.type}]:[];},
    modify:(id,fn)=>serial(async()=>{if(id!==provider)throw Error('Unknown provider');const before=await read(id),after=await fn(before);if(!after)return before;
      await mkdir(directory,{recursive:true,mode:0o700});const tmp=join(directory,randomUUID()+'.tmp');const h=await open(tmp,'wx',0o600);
      try{await h.writeFile(JSON.stringify(after));await h.sync();}finally{await h.close();}await rename(tmp,file);return after;}),
    delete:async(id)=>{if(id===provider)await serial(()=>rm(file,{force:true}));}};
  const models=createModels({credentials});models.setProvider(githubCopilotProvider());return models;
}
