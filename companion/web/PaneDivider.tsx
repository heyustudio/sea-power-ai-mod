import {createSignal,onCleanup,onMount} from 'solid-js';

export function PaneDivider(props:{onFeedWidth:(percent:number)=>void}){
  let handle!:HTMLDivElement;
  let drag:{id:number;x:number;mapWidth:number}|undefined;
  const [values,setValues]=createSignal({min:34,max:65,now:65}),[dragging,setDragging]=createSignal(false);
  const map=()=>handle.previousElementSibling as HTMLElement;
  const width=()=>handle.parentElement!.clientWidth;
  function resize(mapWidth:number){
    const total=width();if(!total)return;
    props.onFeedWidth(Math.max(272/total*100,Math.min(65,100*(total-handle.offsetWidth-mapWidth)/total)));
  }
  onMount(()=>{
    const observer=new ResizeObserver(()=>{
      const total=width();if(!handle.offsetWidth||!total)return;
      const pct=(px:number)=>Math.round(100*px/total);
      setValues({min:pct(total*.35-handle.offsetWidth),max:pct(total-272-handle.offsetWidth),now:pct(map().clientWidth)});
    });
    observer.observe(handle.parentElement!);observer.observe(map());onCleanup(()=>observer.disconnect());
  });
  return <div ref={handle} class="pane-divider" classList={{dragging:dragging()}} role="separator" tabIndex={0} aria-label="Map width"
    aria-orientation="vertical" aria-controls="mission-map" aria-valuemin={values().min} aria-valuemax={values().max} aria-valuenow={values().now}
    aria-valuetext={`${values().now}% map width`}
    onPointerDown={e=>{
      if(e.button!==0||drag)return;
      e.preventDefault();handle.focus({preventScroll:true});handle.setPointerCapture(e.pointerId);
      drag={id:e.pointerId,x:e.clientX,mapWidth:map().clientWidth};setDragging(true);
    }}
    onPointerMove={e=>{if(drag?.id===e.pointerId)resize(drag.mapWidth+e.clientX-drag.x);}}
    onLostPointerCapture={e=>{if(drag?.id===e.pointerId){drag=undefined;setDragging(false);}}}
    onKeyDown={e=>{
      const current=map().clientWidth,step=width()*(e.shiftKey ? .1 : .02);
      const next=e.key==='ArrowLeft'?current-step:e.key==='ArrowRight'?current+step:e.key==='Home'?0:e.key==='End'?width():undefined;
      if(next!==undefined){e.preventDefault();resize(next);}
    }}/>;
}
