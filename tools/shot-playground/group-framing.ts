import {Vector3} from 'three';

// Matches CinemaGroupFraming.cs. Here north is -Z (Three.js); all distances are metres.
export type Hull={centre:Vector3;heading:number;length:number;air?:boolean;beam?:number};
type Style='ships'|'line'|'flight';
type Box={l:number;r:number;b:number;t:number};
export type GroupStation={eye:Vector3;aim:Vector3;count:number};
const up=new Vector3(0,1,0),rad=Math.PI/180;
const bearing=(a:number)=>new Vector3(Math.sin(a*rad),0,-Math.cos(a*rad));
const size=({l,r,b,t}:Box)=>Math.max(r-l,t-b)*.5;
const area=({l,r,b,t}:Box)=>(r-l)*(t-b);
const overlap=(a:Box,b:Box)=>Math.max(0,Math.min(a.r,b.r)-Math.max(a.l,b.l))*Math.max(0,Math.min(a.t,b.t)-Math.max(a.b,b.b));
function corners(h:Hull){const bow=bearing(h.heading).multiplyScalar(h.length*.53),beam=bearing(h.heading+90).multiplyScalar(h.beam&&h.beam>0?h.beam*.53:h.length*(h.air?.40:.13));
  return Array.from({length:8},(_,i)=>h.centre.clone().addScaledVector(bow,i&1?-1:1).addScaledVector(beam,i&2?-1:1).addScaledVector(up,h.length*(h.air?(i&4?.18:-.16):(i&4?.23:-.02))));}
function project(points:Vector3[],eye:Vector3,right:Vector3,vertical:Vector3,forward:Vector3,tan:number,aspect:number):Box|undefined{
  let l=Infinity,r=-Infinity,b=Infinity,t=-Infinity;
  const ex=eye.dot(right),ey=eye.dot(vertical),ez=eye.dot(forward);
  for(const p of points){const z=p.dot(forward)-ez;if(!(z>1))return;
    const x=(p.dot(right)-ex)/(z*tan*aspect),y=(p.dot(vertical)-ey)/(z*tan);
    l=Math.min(l,x);r=Math.max(r,x);b=Math.min(b,y);t=Math.max(t,y);}
  return {l,r,b,t};
}
function frame(hulls:Hull[],style:Style,fov:number,aspect:number,side:number,take:number,minEyeY=-Infinity,maxLeaderRange=Infinity):GroupStation|undefined{
  const air=style==='flight',line=style==='line';
  const delta=hulls[1].centre.clone().sub(hulls[0].centre),axis=Math.atan2(-delta.x,delta.z)/rad;
  const largest=Math.max(...hulls.map(h=>h.length)),centre=hulls.reduce((v,h)=>v.add(h.centre),new Vector3()).divideScalar(hulls.length);
  if(!air)centre.y+=largest*.085;
  const points=hulls.map(corners),tan=Math.tan(fov*rad*.5);let best:GroupStation|undefined,high=-Infinity;
  for(let a=0;a<(air?12:line?8:24);a++)for(let h=0;h<(air?7:line?2:4);h++){
    const angle=air?axis+side*(1+a*1.35):line?axis+side*(1+a*.62):axis+side*(a<12?5+a*7.5:185+(a-12)*7.5);
    const pitch=air?Math.atan2(-delta.y,Math.hypot(delta.x,delta.z))+(-5+h*2.5)*rad:(line?1.15+h*.85:5+5*h)*rad;
    const offset=bearing(angle).multiplyScalar(Math.cos(pitch)).addScaledVector(up,Math.sin(pitch));
    const maxRange=air?Math.max(2200,largest*95):line?7000:5100;
    for(let range=Math.max(air?65:90,largest*.9);range<=maxRange;range*=1.13){
      const eye=centre.clone().addScaledVector(offset,range);if(!air&&eye.y<(line?8:22)||eye.y<minEyeY||eye.distanceTo(hulls[0].centre)>maxLeaderRange)continue;
      const aim=centre.clone();let boxes:Box[]|undefined;
      for(let pass=0;pass<3;pass++){
        const forward=aim.clone().sub(eye).normalize(),right=new Vector3().crossVectors(forward,up).normalize(),vertical=new Vector3().crossVectors(right,forward);
        const projected=points.map(h=>project(h,eye,right,vertical,forward,tan,aspect));
        if(!projected.every(b=>b!==undefined)){boxes=undefined;break;}
        boxes=projected;
        if(pass<2){const l=Math.min(...boxes.map(b=>b.l)),r=Math.max(...boxes.map(b=>b.r)),b=Math.min(...boxes.map(b=>b.b)),t=Math.max(...boxes.map(b=>b.t));
          const depth=aim.distanceTo(eye);aim.addScaledVector(right,(l+r)*.5*aspect*tan*depth).addScaledVector(vertical,(t+b+.06)*.5*tan*depth);}}
      if(!boxes||size(boxes[0])<(air?.145:line?.18:.10)||!boxes.every((b,i)=>b.l>-.87&&b.r<.87&&b.b>-.84&&b.t<.86&&size(b)>=(air?.052:line?.075:.065)&&
        boxes!.slice(0,i).every(p=>overlap(b,p)<=(air?.12:line?.30:.18)*Math.min(area(b),area(p)))))continue;
      const sizes=boxes.map(size),prefer=air?Math.abs(h-(take+1))*.018+Math.abs(bearing(hulls[0].heading).dot(bearing(angle)))*.14:
        line?Math.abs(a-(take+2))*.005+Math.abs(h-(take&1))*.012:Math.abs(h-take)*.016+(Math.floor(a/12)===(take>>1)?0:.012);
      const span=line?Math.max(boxes[0].r,boxes[1].r)-Math.min(boxes[0].l,boxes[1].l):0;
      const score=Math.min(...sizes)*1.6+sizes.reduce((a,b)=>a+b)*.27+sizes[0]*.22-prefer-span*.18;
      if(score>high){high=score;best={eye,aim,count:hulls.length};}
      break;
    }}
  return best;
}

export function groupStation(hulls:Hull[],style:Style,fov:number,aspect:number,side:number,take:number,minEyeY=-Infinity,maxLeaderRange=Infinity){
  if(!(aspect>=.5&&aspect<=4))return;
  const place=(group:Hull[])=>{
    for(const direction of [side,-side]){const result=frame(group,style,fov,aspect,direction,take,minEyeY,maxLeaderRange);if(result&&result.eye.y>=minEyeY)return result;}
  };
  for(let n=Math.min(hulls.length,style==='line'?2:3);n>=2;n--){const group=hulls.slice(0,n);
    const result=place(group);if(result)return result;}
  if(style==='flight'&&hulls.length>=3)return place([hulls[0],hulls[2]]);
}
