import maplibregl,{type GeoJSONSource} from 'maplibre-gl';
import type * as GeoJSON from 'geojson';
import 'maplibre-gl/dist/maplibre-gl.css';
import type {Plot,Coord} from '../shared/replay.ts';
import {ntdsGlyph} from '../shared/ntds.ts';

const empty=():GeoJSON.FeatureCollection=>({type:'FeatureCollection',features:[]});
const rad=Math.PI/180;
function offset(p:Coord,east:number,north:number):Coord {
  return [p[0]+east/(60*Math.max(.015,Math.cos(p[1]*rad))), Math.max(-89.9,Math.min(89.9,p[1]+north/60))];
}
export function chart(container:HTMLElement,select:(id:string)=>void) {
  const map=new maplibregl.Map({container,center:[135,15],zoom:3,attributionControl:false,style:{version:8,sources:{
    world:{type:'geojson',data:'/charts/world.geojson'},lines:{type:'geojson',data:empty()}},layers:[
    {id:'water',type:'background',paint:{'background-color':'#304c5d'}},
    ...([['slope','#29475b'],['deep','#1e384b'],['land','#666b58']] as const).map(([band,color])=>({id:band,type:'fill' as const,source:'world',filter:['==',['get','band'],band] as maplibregl.FilterSpecification,paint:{'fill-color':color}})),
    {id:'coast',type:'line',source:'world',filter:['==',['get','band'],'land'],paint:{'line-color':'#a2a283','line-width':.8}},
    {id:'routes',type:'line',source:'lines',paint:{'line-color':['get','color'],'line-width':1.2,'line-dasharray':[4,3]}}
  ]}});
  map.addControl(new maplibregl.NavigationControl({showCompass:false}),'bottom-left');map.addControl(new maplibregl.ScaleControl({unit:'nautical'}),'bottom-right');
  const markers=new Map<string,maplibregl.Marker>();let last:Plot[]=[];let needsFit=true;
  const observer=new ResizeObserver(()=>map.resize());observer.observe(container);
  function draw(rows:Plot[],focus=false){last=rows;if(!map.getSource('lines'))return;
    const seen=new Set<string>(),features:GeoJSON.Feature[]=[];const bounds=new maplibregl.LngLatBounds();
    const line=(coords:Coord[],color:string)=>{if(coords.length>1)features.push({type:'Feature',properties:{color},geometry:{type:'LineString',coordinates:coords}});};
    for(const p of rows){const pos=p.position;if(!pos){if(p.bearing){const {origin,degrees}=p.bearing;line([origin,offset(origin,20*Math.sin(degrees*rad),20*Math.cos(degrees*rad))],p.color);}continue;}
      seen.add(p.id);bounds.extend(pos);let marker=markers.get(p.id);
      if(!marker){const el=document.createElement('button');el.className='track';const icon=document.createElement('b'),label=document.createElement('span');el.append(icon,label);el.onclick=()=>select(p.id);
        marker=new maplibregl.Marker({element:el,anchor:'center'}).setLngLat(pos).addTo(map);markers.set(p.id,marker);}
      marker.setLngLat(pos);const el=marker.getElement();el.style.color=p.color;el.title=`${p.label} · ${p.affiliation} · ${p.domain}`;el.setAttribute('aria-label',el.title);
      el.firstElementChild!.textContent=ntdsGlyph(p.domain,p.affiliation,Number.isFinite(p.heading)?p.heading!-map.getBearing():undefined);el.lastElementChild!.textContent=p.label;
      if(p.route?.length)line([pos,...p.route],p.color);
      if(p.ellipse){const e=p.ellipse;const a=e.angle*rad;line(Array.from({length:41},(_,i)=>{const u=e.major*Math.cos(i*Math.PI/20),v=e.minor*Math.sin(i*Math.PI/20);return offset(pos,u*Math.sin(a)+v*Math.cos(a),u*Math.cos(a)-v*Math.sin(a));}),p.color);}
    }
    for(const [id,m] of markers)if(!seen.has(id)){m.remove();markers.delete(id);}
    (map.getSource('lines') as GeoJSONSource).setData({type:'FeatureCollection',features});
    if((focus||needsFit)&&!bounds.isEmpty()){map.fitBounds(bounds,{padding:62,maxZoom:8,duration:0});needsFit=false;}
  }
  map.on('load',()=>draw(last));map.on('rotateend',()=>draw(last));
  return {draw,reset:()=>{needsFit=true;},fit:()=>draw(last,true),destroy:()=>{observer.disconnect();map.remove();}};
}
