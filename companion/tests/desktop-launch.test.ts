import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rename,rm,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {test} from 'node:test';
import {bridgeMarker,isDevelopmentGame,launchSeaPower} from '../host/desktop-launch.ts';

test('only the registered private game can receive a development launch', {skip:process.platform!=='linux'},async t=>{
  const root=await mkdtemp(join(tmpdir(),'Commander dev '));
  const before=process.env.SPAI_DEV_ROOT;process.env.SPAI_DEV_ROOT=root;
  t.after(async()=>{if(before===undefined)delete process.env.SPAI_DEV_ROOT;else process.env.SPAI_DEV_ROOT=before;await rm(root,{recursive:true,force:true});});
  const game=join(root,'Sea Power'),marker=join(game,bridgeMarker);
  await mkdir(dirname(marker),{recursive:true});await writeFile(marker,'enabled');
  assert.equal(await isDevelopmentGame(game),false);
  await writeFile(join(root,'commander-development.json'),JSON.stringify({version:1,root}));
  assert.equal(await isDevelopmentGame(game),true);
  const production=join(root,'steamapps/common/Sea Power');
  assert.match((await launchSeaPower(production))!,/isolated/);
  await mkdir(dirname(production),{recursive:true});await rename(game,production);await symlink(production,game);
  assert.equal(await isDevelopmentGame(game),false,'a private game path redirected into Steam cannot launch');
});
