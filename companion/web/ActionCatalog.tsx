import {createSignal,createResource,createMemo,For,Show} from 'solid-js';
import type {Catalog} from '../host/catalog.ts';

export function ActionCatalog(){
  const [book]=createResource(async():Promise<Catalog>=>{const r=await fetch('/api/catalog');if(!r.ok)throw Error('catalog unavailable');return r.json();});
  const [search,query]=createSignal(''),[family,setFamily]=createSignal(''),[callable,setCallable]=createSignal(false);
  const rows=createMemo(()=>(book.error?[]:book()?.actions??[]).filter(a=>(!family()||family()===a.family)&&(!callable()||a.callable_tool)&&
    (a.id+' '+a.effect+' '+a.platforms.join(' ')).toLowerCase().includes(search().toLowerCase().trim())));
  return <section><h2>Action catalog</h2><p>Browse native game evidence and tools exposed by the companion. A unit’s current state determines whether it can accept an order.</p>
    <Show when={book.error}><p role="alert">Catalog unavailable.</p></Show><Show when={!book.error&&book()}>{b=><>
      <small>Sea Power {b().version} · build {b().build}</small><label>Filter by action or platform <input type="search" value={search()} onInput={e=>query(e.currentTarget.value)}/></label>
      <div class="filters"><select aria-label="Action family" onChange={e=>setFamily(e.currentTarget.value)}><option value="">All families</option><For each={b().families}>{f=><option>{f}</option>}</For></select>
      <label><input type="checkbox" checked={callable()} onChange={e=>setCallable(e.currentTarget.checked)}/> Callable only</label></div>
      <p>{rows().length} of {b().actions.length} actions</p><For each={rows()}>{a=><details><summary>{a.id} · {a.callable_tool?'callable':'catalog only'}</summary><p>{a.effect}</p><small>{a.family} · {a.platforms.join(', ')||'side plot'}</small><p>Pi tool: {a.callable_tool??'unavailable'}<br/>Native evidence: {a.nativeEvidence}</p>
        <For each={Object.entries(a.bridge.evidence??{})}>{([domain,level])=><div>{domain}: {level}</div>}</For><p>{a.bridge.notes}</p><p>{a.lifecycle}</p></details>}</For>
    </>}</Show></section>;
}
