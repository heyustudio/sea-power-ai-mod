import { spawn } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

export const bridgeMarker='BepInEx/config/SeaPowerCompanion/enabled';
export const defaultCompanionPort=34731,companionHealthPath='/api/health',companionAppId='sea-power-companion';
export const companionHealth=(bridgeInstalled:boolean)=>({app:companionAppId,bridgeInstalled});

// Test readiness once before Proton starts. The Steam option is self-contained
// and falls back to stock if the companion (or curl) is missing.
export function steamLaunchOptions(port=defaultCompanionPort){
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('Use a fixed COMPANION_PORT between 1 and 65535 for Steam launches.');
  const ready=JSON.stringify(JSON.stringify(companionHealth(true)));
  return `sh -c 'mode=b; if health=$(curl -q -fs --noproxy "*" --max-time 1 http://127.0.0.1:${port}${companionHealthPath} 2>/dev/null) && [ "$health" = ${ready} ]; then mode=n,b; fi; WINEDLLOVERRIDES="\${WINEDLLOVERRIDES:+$WINEDLLOVERRIDES;}winhttp=$mode" exec "$@"' -- %command%`;
}

export async function hasBridge(game:string){
  return (await stat(join(game,bridgeMarker)).catch(()=>undefined))?.isFile()??false;
}

export async function seaPowerRunning(){
  for(const pid of await readdir('/proc')){
    if(/^\d+$/.test(pid)&&await readFile(`/proc/${pid}/comm`,'utf8').then(n=>n.trim()==='Sea Power.exe',()=>false))return true;
  }
  return false;
}

// Steam may start a fresh client. Pass the desktop session, not the host's provider environment.
export function dispatchDesktop(command:string,args:string[]){
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(?:HOME|PATH|USER|LOGNAME|TMPDIR|DISPLAY|WAYLAND_DISPLAY|XAUTHORITY|DBUS_SESSION_BUS_ADDRESS|DESKTOP_SESSION|LANG|LANGUAGE|PULSE_SERVER|PIPEWIRE_REMOTE|LC_\w+|XDG_\w+)$/.test(key)));
  return new Promise<void>((resolve,reject)=>{
    const child=spawn(command,args,{detached:true,stdio:'ignore',env});
    child.once('error',reject);child.once('spawn',()=>{child.unref();resolve();});
  });
}

export async function launchSeaPower(game:string,scenarioToken?:string){
  if(process.platform!=='linux')return 'Launching Sea Power from the companion is supported on Linux with Steam.';
  if(!await hasBridge(game))return 'Install and enable the companion bridge before launching Sea Power.';
  if(await seaPowerRunning())return 'Sea Power is already running. If the bridge has not connected, check the Steam launch options and restart the game normally.';
  if(scenarioToken!==undefined&&!/^[a-f0-9]{32}$/.test(scenarioToken))return 'Invalid scenario launch ticket.';
  try{await dispatchDesktop('steam',['-applaunch','1286220',...(scenarioToken?['--spai-scenario='+scenarioToken]:[])]);}
  catch{return 'Could not start Steam. Check that the steam command is available.';}
}
