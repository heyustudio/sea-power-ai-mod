import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if(process.platform!=='linux')throw Error('Desktop launcher installation is supported on Linux.');
const root=resolve(fileURLToPath(new URL('../..',import.meta.url)));
if(!(await stat(join(root,'dist/companion/index.html')).catch(()=>undefined))?.isFile())throw Error('Run npm run build before installing the desktop launcher.');

// Desktop strings and Exec argument quoting are two separate escaping layers.
const desktopValue=(value:string)=>value.replaceAll('\\','\\\\').replaceAll('\n','\\n').replaceAll('\r','\\r').replaceAll('\t','\\t');
const execNode=`"${process.execPath.replace(/["\\$`]/g,char=>'\\'+char).replaceAll('%','%%')}"`;
const icon=`Icon=${desktopValue(join(root,'companion/web/icons/commander.svg'))}`;
const entry=`[Desktop Entry]
Type=Application
Name=Sea Power Commander
Comment=Open the Sea Power AI companion
Exec=${desktopValue(execNode)} --experimental-strip-types companion/host/server.ts --open
Path=${desktopValue(root)}
${icon}
Terminal=false
Categories=Game;
`;
const dir=join(process.env.XDG_DATA_HOME||join(homedir(),'.local/share'),'applications');
const file=join(dir,'sea-power-commander.desktop');
await mkdir(dir,{recursive:true});
try{await writeFile(file,entry,{flag:'wx'});}
catch(e){
  if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;
  const existing=await readFile(file,'utf8');
  if(existing===entry.replace(`\n${icon}\n`,'\nIcon=applications-games\n'))await writeFile(file,entry);
  else if(existing!==entry)throw Error(`Not replacing existing launcher: ${file}`);
}
console.log(`Sea Power Commander is available in the app list: ${file}`);
