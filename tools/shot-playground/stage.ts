import * as T from 'three';
import {OBJLoader} from 'three/addons/loaders/OBJLoader.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {wrap,type Actor,type Scene,sample} from './recording.ts';
import {elevationFits,type Profile} from '../../companion/host/cinematic-framing.ts';
import type {Domain} from '../../companion/shared/ntds.ts';
import type {CinemaShot,MotionKeys} from '../../companion/shared/cinematic.ts';

export type Move=CinemaShot['move']|'aftermath';
type Pass={placement:Record<string,number[]>;lenses:number[][]};
type Detail={Ahead:number;Across:number;Height:number;LookHeight:number;aim:number[]};
export type Curves={step:number;poses:Partial<Record<Move,number[][][]>>;pans:Partial<Record<Move,number[][][][]>>;departure:number[];holdBearing:Move[];cantLimit:Record<Move,number>;motionLead:number;motionPeriod:number;pairReach:number;pairStandoff:number;lenses:Record<Move,number[]>;passes:Partial<Record<Move,Pass>>;details:Partial<Record<Move,Detail>>;shakeGain:number[];platforms:Move[];detailTravel:number;detailClearance:number};
export type Tuning={side:number;distance:number;zoom:number;elevation:number;shake:boolean};
const size:Record<Domain,number>={surface:126,aircraft:15,helicopter:20,submarine:74,land:68,missile:4.5,torpedo:5,unknown:8};
const meshes:Partial<Record<Domain,string>>={surface:'Watercraft.Frigate',aircraft:'FixedWing.A-7',helicopter:'Rotorcraft.UH-60',submarine:'Watercraft.Project 877',missile:'Core.Missile',torpedo:'Core.Torpedo'};
const profiles:Partial<Record<Domain,Profile>>={surface:'surface',aircraft:'air',submarine:'sub',helicopter:'helo',land:'fixed'};
const rad=Math.PI/180,NM=1852;
const local=(a:Actor,b:Actor)=>new T.Vector3(wrap(a.lon-b.lon)*111195*Math.cos(b.lat*rad),a.height??0,-(a.lat-b.lat)*111195);
const forward=(degrees:number)=>new T.Vector3(Math.sin(degrees*rad),0,-Math.cos(degrees*rad));
function fallback(d:Domain){const len=size[d];
  if(d==='land')return new T.BoxGeometry(len,.16*len,.6*len).translate(0,.08*len,0);
  if(d==='unknown')return new T.OctahedronGeometry(len/2);
  const body=new T.SphereGeometry(1,10,6).scale(len*(d==='surface'?.09:.11),len*.09,len*.5);
  if(d==='aircraft'||d==='helicopter')return mergeGeometries([body.toNonIndexed(),new T.BoxGeometry(.95*len,.025*len,.14*len).toNonIndexed()])!;
  if(d==='surface')return mergeGeometries([body.toNonIndexed(),new T.BoxGeometry(.13*len,.11*len,.3*len).translate(0,.1*len,0).toNonIndexed()])!;
  return body;
}
export class Stage{
  private renderer:T.WebGLRenderer;private world=new T.Scene();private camera=new T.PerspectiveCamera(50,1,.1,200000);
  private sea:T.Mesh;private paths:T.LineSegments;private curve:Curves;private fleet=new Map<string,T.Mesh>();
  private geo=new Map<Domain,T.BufferGeometry>();private loaded=new Set<Domain>();private actors=new T.MeshStandardMaterial({color:0xaebdc4,roughness:.75});private estimate=new T.MeshStandardMaterial({color:0xdba572});
  constructor(canvas:HTMLCanvasElement,curves:Curves,private redraw:()=>void){this.curve=curves;this.renderer=new T.WebGLRenderer({canvas,antialias:true});this.renderer.setPixelRatio(Math.min(2,devicePixelRatio));
    this.world.background=new T.Color(0x99b9ce);this.world.fog=new T.FogExp2(0xa7c4cd,.000038);
    this.world.add(new T.HemisphereLight(0xf2f6fc,0x507076,2));const sun=new T.DirectionalLight(0xffe7c3,2.2);sun.position.set(-2,3,-1);this.world.add(sun);
    this.sea=new T.Mesh(new T.PlaneGeometry(300000,300000),new T.ShaderMaterial({side:T.DoubleSide,transparent:true,uniforms:{phase:{value:new T.Vector2()},time:{value:0}},
      vertexShader:`varying vec3 p;void main(){vec4 w=modelMatrix*vec4(position,1.);p=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`,
      fragmentShader:`varying vec3 p;uniform vec2 phase;uniform float time;void main(){vec2 v=p.xz+phase;float dist=length(p-cameraPosition);float ripple=sin(v.x*.19+v.y*.23+time)*.5+sin(v.x*.13-v.y*.07+time*.6)*.5;
        if(cameraPosition.y<0.){float up=clamp(-cameraPosition.y/max(dist,.01),0.,1.);gl_FragColor=vec4(mix(vec3(.14,.25,.30),vec3(.42,.65,.68),up*up)+ripple*.018*exp(-dist*.001),1.);return;}
        float fade=exp(-dist*.0007);vec3 c=mix(vec3(.55,.68,.74),vec3(.10,.30,.37)+ripple*.027*exp(-dist*.002),fade);gl_FragColor=vec4(c,1.);}`}));this.sea.rotation.x=-Math.PI/2;this.world.add(this.sea);
    const history=new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(new Float32Array(40*6),3).setUsage(T.DynamicDrawUsage));history.setDrawRange(0,0);
    this.paths=new T.LineSegments(history,new T.LineBasicMaterial({color:0xd0e9e8,transparent:true,opacity:.65}));this.paths.frustumCulled=false;this.world.add(this.paths);
    for(const d of Object.keys(size) as Domain[])this.geo.set(d,fallback(d));
    for(const [d,name] of Object.entries(meshes) as [Domain,string][])void this.loadMesh(d,name);
    new ResizeObserver(()=>{const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;this.renderer.setSize(w,h,false);this.camera.aspect=w/h;this.camera.updateProjectionMatrix();}).observe(canvas);
  }
  private async loadMesh(d:Domain,name:string){try{const res=await fetch(`/models/${encodeURIComponent(name)}.obj`);if(!res.ok)return;
    // The A-7 has an object named a literal backslash. OBJLoader interprets it as a line
    // continuation and consumes the first vertex; normalize that name on read only.
    const obj=new OBJLoader().parse((await res.text()).replace(/^o[ \t]+\\[ \t]*\r?$/gm,'o body')),parts:T.BufferGeometry[]=[];
    obj.traverse(o=>{if(o instanceof T.Mesh){const g=o.geometry.clone();for(const k of Object.keys(g.attributes))if(k!=='position')g.deleteAttribute(k);parts.push(g);}});
    const g=mergeGeometries(parts);if(!g)return;g.computeBoundingBox();const box=g.boundingBox!;const k=size[d]/(box.max.z-box.min.z);if(!Number.isFinite(k))return;
    g.translate(-(box.min.x+box.max.x)/2,0,-(box.max.z+box.min.z)/2);g.scale(k,k,k);g.computeVertexNormals();this.geo.set(d,g);this.loaded.add(d);for(const p of parts)p.dispose();this.redraw();
  }catch{/* The procedural proxy remains available offline. */}}
  clear(){for(const mesh of this.fleet.values())this.world.remove(mesh);this.fleet.clear();this.paths.visible=false;this.renderer.render(this.world,this.camera);}
  draw(scene:Scene,frame:ReturnType<typeof sample>,target:Actor,anchor:Actor,move:Move,side:number,t:number,rate:number,startKnots:number,partner:Actor|undefined,partnerAtCut:Actor|undefined,knobs:Tuning,keys:MotionKeys){
    const seen=new Set<string>();for(const a of frame.actors){const p=local(a,target);if(p.length()>90000)continue;seen.add(a.id);let mesh=this.fleet.get(a.id);
      if(!mesh){mesh=new T.Mesh();this.world.add(mesh);this.fleet.set(a.id,mesh);}mesh.geometry=this.geo.get(a.domain)!;mesh.material=a.estimated?this.estimate:this.actors;mesh.position.copy(p);mesh.rotation.set((a.climb??0)*rad,-(a.heading??0)*rad,0,'YXZ');}
    for(const [id,mesh] of this.fleet)if(!seen.has(id)){this.world.remove(mesh);this.fleet.delete(id);}
    const len=size[target.domain],base=len*1.28,pivot=target.domain==='surface'?len*.05:target.domain==='land'?len*.09:0;
    if(move==='landing-deck'&&partner?.domain!=='surface')move='approach-left';
    const focus=new T.Vector3(0,(target.height??0)+pivot,0);const sign=(move==='approach-left'?1:move==='departure-right'?-1:side)*knobs.side;
    const sampleCurve=(values:number[])=>{const at=T.MathUtils.clamp(t/this.curve.step,0,values.length-1),i=Math.floor(at);return T.MathUtils.lerp(values[i],values[Math.min(i+1,values.length-1)],at-i);};
    const motionT=t*keys.pace,take=keys.path;
    const poseAt=(m:Move)=>{const takes=this.curve.poses[m];if(!takes)return;const rows=takes[take],{motionLead,motionPeriod,step}=this.curve;
      const x=(motionT<motionLead?motionT:motionLead+(motionT-motionLead)%motionPeriod)/step,i=Math.floor(x),p=rows[i].map((v,k)=>T.MathUtils.lerp(v,rows[Math.min(rows.length-1,i+1)][k],x-i));p[1]+=keys.lift;p[2]*=keys.range;return p;};
    if((move==='bow-escort'&&target.domain!=='surface')||(move==='wingman'&&(target.domain!=='aircraft'||!(target.height!=null&&target.height>0))))
      move=target.domain==='aircraft'?'tracking':target.domain==='surface'?'bow':'orbit';
    if(move==='overhead'||move==='underside'){
      const pose=poseAt(move)!;const eye=focus.y+base*pose[2]*knobs.distance*Math.sin(pose[1]*rad)+knobs.elevation;
      if(!elevationFits(move,profiles[target.domain],target.height)||(move==='underside'&&(eye>=focus.y||(target.domain==='aircraft'&&eye<5))))
        move=target.domain==='aircraft'?'tracking':target.domain==='surface'?'bow':'orbit';
    }
    let pass=this.curve.passes[move],placement=pass?.placement[Math.round(Math.abs(startKnots)*rate)];
    if(pass&&!placement){move=move==='fly-by'?'trail':'wide';pass=undefined;}
    const head=target.heading??0;let detail=this.curve.details[move];
    if(detail){const h=anchor.heading??head;
      this.camera.position.copy(local(anchor,target)).addScaledVector(forward(h),len*detail.Ahead).addScaledVector(forward(h+90),len*detail.Across*sign*knobs.distance);
      if(target.domain!=='surface'||Math.abs(startKnots)*rate*.514444>len*this.curve.detailTravel||Math.hypot(this.camera.position.x,this.camera.position.z)<len*this.curve.detailClearance){move='bow';detail=undefined;}
    }
    const fixedBearing=this.curve.holdBearing.includes(move),bearing=fixedBearing?(anchor.heading??0):head;
    let fov=sampleCurve(this.curve.lenses[move]);
    if(move==='landing-deck'&&partner){const h=partner.heading??0;
      this.camera.position.copy(local(partner,target)).addScaledVector(forward(h),.10*size.surface).addScaledVector(forward(h+90),.10*size.surface);
      this.camera.position.y+=.11*size.surface+knobs.elevation;
    }else if(move==='departure-right'){const [aft,right,up]=this.curve.departure,h=anchor.heading??head;
      const eye=forward(h).multiplyScalar(-aft*len*knobs.distance).addScaledVector(forward(h+90),-sign*right*len);eye.y=up*len+knobs.elevation;
      if(partner&&partnerAtCut){const rel=local(anchor,partnerAtCut);rel.y-=(partnerAtCut.height??0);
        if(partner.domain==='surface'){const hull=size.surface;eye.copy(forward(h)).multiplyScalar(Math.min(-.12*hull,rel.dot(forward(h))-2*len)*knobs.distance).addScaledVector(forward(h+90),-sign*.12*hull);eye.y=.11*hull+knobs.elevation;}
        else eye.add(rel);eye.applyAxisAngle(new T.Vector3(0,1,0),-wrap((partner.heading??0)-(partnerAtCut.heading??0))*rad).add(local(partner,target));}
      else eye.add(local(anchor,target));this.camera.position.copy(eye);this.camera.position.y=Math.max(6,eye.y);
    }else if(detail){this.camera.position.y=Math.max(4,(anchor.height??0)+len*detail.Height+knobs.elevation);
      focus.y=(target.height??0)+len*detail.LookHeight;focus.addScaledVector(forward(head),len*sampleCurve(detail.aim));
    }else if(pass&&placement){const [ahead,across,lead]=placement,h=anchor.heading??head;
      this.camera.position.copy(local(anchor,target)).addScaledVector(forward(h),ahead*NM).addScaledVector(forward(h+90),-sign*across*NM*knobs.distance);
      this.camera.position.y=Math.max(move==='fly-by'?45.7:8.5,(anchor.height??0)+(move==='fly-by'?-19.8:8.2))+knobs.elevation;
      focus.addScaledVector(forward(head),lead*NM);
      const crossing=T.MathUtils.clamp(2*ahead*3600/Math.max(1,Math.abs(startKnots)*rate),0,40),i=Math.floor(crossing);
      fov=T.MathUtils.lerp(sampleCurve(pass.lenses[i]),sampleCurve(pass.lenses[Math.min(40,i+1)]),crossing-i);
    }else{
      let yaw=head+sign*62,pitch=9,distance=base*1.25;const pose=poseAt(move);
      if(pose){yaw=bearing+sign*pose[0];pitch=pose[1];distance=(this.curve.platforms.includes(move)?len:base)*pose[2];
        if(move==='weapon-pass'||move==='weapon-chase')pitch=T.MathUtils.clamp(pitch-(target.climb??0),-70,70);
        if(move==='pair'&&partner){const delta=local(partner,target);delta.y-=target.height??0;const span=delta.length();if(span<base*this.curve.pairReach)distance=Math.max(distance,this.curve.pairStandoff*span);}}
      else if(move==='wide'||move==='aftermath'||move==='pass'){pitch=move==='pass'?5:17;yaw=(anchor.heading??0)+sign*105;distance=base*(move==='pass'?5:2.8);}
      distance*=knobs.distance;const planted=['wide','pass','aftermath'].includes(move);
      const origin=planted?local(anchor,target).add(new T.Vector3(0,pivot,0)):focus;
      this.camera.position.copy(origin).addScaledVector(forward(yaw),-distance*Math.cos(pitch*rad));this.camera.position.y+=distance*Math.sin(pitch*rad)+knobs.elevation;
      if(target.domain!=='submarine'&&target.domain!=='torpedo')this.camera.position.y=Math.max(1,this.camera.position.y);
    }
    this.camera.fov=T.MathUtils.clamp(fov+knobs.zoom,10,105);this.camera.updateProjectionMatrix();this.camera.lookAt(focus);
    const panTakes=this.curve.pans[move];if(panTakes){const rows=panTakes[take][sign<0?1:0],x=Math.min(rows.length-1,motionT/this.curve.step),i=Math.floor(x);
      let [sx,sy,along,cant]=rows[i].map((n,j)=>T.MathUtils.lerp(n,rows[Math.min(i+1,rows.length-1)][j],x-i));
      sx*=sx<0?keys.left:keys.right;along*=along<0?keys.left:keys.right;sy*=keys.headroom;cant=T.MathUtils.clamp(cant*keys.cant,-this.curve.cantLimit[move],this.curve.cantLimit[move]);
      if(knobs.shake&&(move==='weapon-pass'||move==='weapon-chase')){const w=T.MathUtils.smoothstep(t,0,.45)*(move==='weapon-pass'?.0035*Math.exp(-(((t-3.7)/1.35)**2)):.0016);sx+=w*Math.sin(15*t);sy+=w*(.7*Math.sin(19*t)+.3*Math.sin(26*t));}
      const tan=Math.tan(this.camera.fov*rad/2),aspect=this.camera.aspect;
      const axis=forward(bearing).applyQuaternion(this.camera.quaternion.clone().invert()).multiplyScalar(len*along/Math.max(.01,focus.distanceTo(this.camera.position))),z=Math.max(.1,1-axis.z);
      const ray=new T.Vector3(T.MathUtils.clamp(axis.x/z-2*sx*aspect*tan,-.48*aspect*tan,.48*aspect*tan),T.MathUtils.clamp(axis.y/z-2*sy*tan,-.34*tan,.34*tan),-1);
      if(fixedBearing){const rotation=new T.Matrix4().lookAt(new T.Vector3(),ray,this.camera.up);this.camera.quaternion.multiply(new T.Quaternion().setFromRotationMatrix(rotation));}
      else this.camera.lookAt(this.camera.position.clone().add(ray.applyQuaternion(this.camera.quaternion)));
      this.camera.rotateZ(-cant*rad);}
    if(knobs.shake&&move==='fly-by'&&t>0&&t<10){const ease=(x:number)=>T.MathUtils.smoothstep(x,0,1),angle=this.camera.fov;
      const gain=T.MathUtils.lerp(this.curve.shakeGain[Math.floor(angle)],this.curve.shakeGain[Math.ceil(angle)],angle%1);
      const weight=gain*ease((.45-this.camera.position.distanceTo(focus)/NM)/.29)*ease((startKnots-100)/300)*ease(t/.45)*ease((10-t)/1.5);
      this.camera.rotateX(rad*weight*(.26*Math.sin(21*t)+.12*Math.sin(33*t)));this.camera.rotateY(rad*weight*(.2*Math.sin(16*t)+.08*Math.sin(30*t)));}
    const sub=this.camera.position.y<0;const material=this.sea.material as T.ShaderMaterial;material.uniforms.time.value=frame.sim%1000;
    material.uniforms.phase.value.set(target.lon*111195*Math.cos(target.lat*rad),-target.lat*111195);
    (this.world.background as T.Color).setHex(sub?0x24424f:0x99b9ce);
    // Trail is a plot of past fixes, not a generated wake or a predicted path.
    const vertices=this.paths.geometry.getAttribute('position');let count=0,prev:Actor|undefined=target;
    for(let j=frame.index;j>=0&&frame.index-j<40;j--){const f=scene.frames[j];const x=f.actors.find(a=>a.id===target.id);if(!x||!prev||frame.sim-f.sim>180)break;
      const p=local(prev,target),q=local(x,target);vertices.setXYZ(count++,p.x,p.y+.6,p.z);vertices.setXYZ(count++,q.x,q.y+.6,q.z);prev=x;}
    this.paths.visible=count>0;vertices.needsUpdate=true;this.paths.geometry.setDrawRange(0,count);
    this.renderer.render(this.world,this.camera);return {move,fov:this.camera.fov,model:this.loaded.has(target.domain)?meshes[target.domain]!:'geometric proxy'};
  }
}
