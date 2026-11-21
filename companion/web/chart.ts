import maplibregl,{type GeoJSONSource} from 'maplibre-gl';
import type * as GeoJSON from 'geojson';
import 'maplibre-gl/dist/maplibre-gl.css';
import type {Plot} from '../shared/replay.ts';
import {ntdsGlyph} from '../shared/ntds.ts';
import {trackOverlays} from './track-overlays.ts';

const empty=():GeoJSON.FeatureCollection=>({type:'FeatureCollection',features:[]});
export function chart(container:HTMLElement,select:(id:string)=>void) {
  const map=new maplibregl.Map({container,center:[135,15],zoom:3,trackResize:false,attributionControl:false,style:{version:8,sources:{
    world:{type:'geojson',data:'/charts/world.geojson'},lines:{type:'geojson',data:empty()}},layers:[
    {id:'water',type:'background',paint:{'background-color':'#304c5d'}},
    ...([['slope','#29475b'],['deep','#1e384b'],['land','#666b58']] as const).map(([band,color])=>({id:band,type:'fill' as const,source:'world',filter:['==',['get','band'],band] as maplibregl.FilterSpecification,paint:{'fill-color':color}})),
    {id:'coast',type:'line',source:'world',filter:['==',['get','band'],'land'],paint:{'line-color':'#a2a283','line-width':.8}},
    {id:'routes',type:'line',source:'lines',paint:{'line-color':['get','color'],'line-width':1.2,'line-dasharray':[4,3]}}
  ]}});
  map.addControl(new maplibregl.NavigationControl({showCompass:false}),'bottom-left');map.addControl(new maplibregl.ScaleControl({unit:'nautical'}),'bottom-right');
  let last:Plot[]=[];let needsFit=true;
  const observer=new ResizeObserver(([entry])=>{if(entry.contentRect.width&&entry.contentRect.height)map.resize();});observer.observe(container);
  const overlays=trackOverlays<maplibregl.Marker>((p,pos,marker)=>{
    if(!marker){const el=document.createElement('button');el.className='track';const icon=document.createElement('b'),label=document.createElement('span');el.append(icon,label);el.onclick=()=>select(p.id);
      marker=new maplibregl.Marker({element:el,anchor:'center'}).setLngLat(pos).addTo(map);}
    marker.setLngLat(pos);const el=marker.getElement();el.style.color=p.color;el.title=`${p.label} · ${p.affiliation} · ${p.domain}`;el.setAttribute('aria-label',el.title);
    el.firstElementChild!.textContent=ntdsGlyph(p.domain,p.affiliation,Number.isFinite(p.heading)?p.heading!-map.getBearing():undefined);el.lastElementChild!.textContent=p.label;
    return marker;
  });
  function draw(rows:Plot[],focus=false){last=rows;const source=map.getSource<GeoJSONSource>('lines');if(!source)return;
    const bounds=new maplibregl.LngLatBounds();source.setData(overlays(rows,focus||needsFit?pos=>bounds.extend(pos):undefined));
    if(!bounds.isEmpty()){map.fitBounds(bounds,{padding:62,maxZoom:8,duration:0});needsFit=false;}
  }
  map.on('load',()=>draw(last));map.on('rotateend',()=>draw(last));
  return {draw,reset:()=>{needsFit=true;},fit:()=>draw(last,true),destroy:()=>{observer.disconnect();map.remove();}};
}
