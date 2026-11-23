import assert from 'node:assert/strict';
import {test} from 'node:test';
import {layoutTrackLabels,type Box,type LabelPoint} from '../web/track-labels.ts';

const point=(id:string,text:string,x:number,y:number,family='owned/aircraft/friendly'):LabelPoint=>({id,text,x,y,family,rx:8,ry:8,priority:1});
const measure=(text:string)=>text.length*6;
const plan=(points:LabelPoint[],selected='')=>layoutTrackLabels(points,500,360,14,measure,selected);

test('local counts keep exact names or strip only the numbered flight member; distant tracks stay separate',()=>{
  const missiles=Array.from({length:8},(_,i)=>point(`w${i}`,'RGM-109B',80+i,70,'weapon'));
  const flight=Array.from({length:4},(_,i)=>point(`f${i}`,`Gunfighter 1-${i+1}`,200+i,170));
  const far=point('far','Gunfighter 1-5',420,250),other=point('other','Gunfighter 2-1',195,175);
  const points=[...missiles,...flight,far,other,point('off','Gunfighter 1-6',520,250)];
  assert.deepEqual([...plan(points).values()].map(l=>l.text).sort(),['Gunfighter 1 (4)','Gunfighter 1-5','Gunfighter 2-1','RGM-109B (8)']);
  assert.deepEqual(plan(points.toReversed()),plan(points));
  const selected=plan(points,'f2');assert.equal(selected.get('f2')?.text,'Gunfighter 1-3');
  assert.ok([...selected.values()].some(l=>l.text==='Gunfighter 1 (3)'));
  const spread=flight.map((p,i)=>({...p,x:70+i*110}));assert.equal(plan(spread).size,4);
});

test('different names, affiliations and focused rosters keep separate labels around shared positions',()=>{
  const points=[point('a','Merchant',200,160,'neutral'),point('b','Merchant',202,161,'hostile'),
    point('c','Merchant',200,161,'neutral/dimmed'),point('d','Guardfish',205,160),point('dot','',12,12)];
  const obstacle={left:216,top:149,right:293,bottom:172};
  const placed=layoutTrackLabels(points,400,300,14,measure,'a',[obstacle]);assert.equal(placed.size,4);
  const occupied:Box[]=[obstacle,...points.map(p=>({left:p.x-p.rx,top:p.y-p.ry,right:p.x+p.rx,bottom:p.y+p.ry}))];
  for(const [id,l] of placed){const p=points.find(p=>p.id===id)!;assert.equal(l.text,p.text);
    const left=p.x+l.dx,top=p.y+l.dy,right=left+measure(l.text),bottom=top+14;
    assert.ok(occupied.every(r=>right<=r.left||left>=r.right||bottom<=r.top||top>=r.bottom));
    occupied.push({left,top,right,bottom});
  }
  const packed=Array.from({length:20},(_,i)=>point(String(i),`Track ${i}`,75,35));
  const sparse=layoutTrackLabels(packed,150,70,14,measure,'19');assert.ok(sparse.has('19')&&sparse.size<packed.length);
});

test('interior captions and group counts translate without changing slots across fractional pans',()=>{
  // Two close but nonoverlapping captions can share a grid cell.
  const points=[point('a','Survey',120,110),point('b','Patrol',120,127),
    point('f1','Flight 1-1',230,140),point('f2','Flight 1-2',235,141)];
  const initial=plan(points);assert.equal(initial.size,3);assert.equal(initial.get('f1')?.text,'Flight 1 (2)');
  let previous=initial;
  for(const shift of [.75,2.5,15.25,34.5,-23.25,0]){
    const moved=points.map(p=>({...p,x:p.x+shift,y:p.y-shift}));
    previous=layoutTrackLabels(moved,500,360,14,measure,'',[],previous);
    assert.deepEqual(previous,initial);
  }
});

test('edge reflow and incoming tracks do not dislodge a valid interior label',()=>{
  const points=[point('center','Survey',200,100),point('edge','Patrol',440,100)];
  const before=plan(points),moved=points.map(p=>({...p,x:p.x+45}));
  moved.push({...point('new','Escort',245,100),priority:2});
  const after=layoutTrackLabels(moved,500,360,14,measure,'',[],before);
  assert.deepEqual(after.get('center'),before.get('center'));
  assert.ok(before.get('edge')!.dx>0&&after.get('edge')!.dx<0);
  assert.ok(after.has('new'));
});
