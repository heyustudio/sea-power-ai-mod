import {createSignal,createResource,createMemo,For,Show} from 'solid-js';
import type {Catalog} from '../host/catalog.ts';

export function ActionCatalog(){
  const [book]=createResource(async():Promise<Catalog>=>{const r=await fetch('/api/catalog');if(!r.ok)throw Error('catalog unavailable');return r.json();});
  const [view,setView]=createSignal('actions'),[contactSearch,searchContacts]=createSignal(''),[lane,setLane]=createSignal('');
  const [search,query]=createSignal(''),[family,setFamily]=createSignal(''),[callable,setCallable]=createSignal(false);
  const rows=createMemo(()=>(book.error?[]:book()?.actions??[]).filter(a=>(!family()||family()===a.family)&&(!callable()||a.callable_tool)&&
    (a.id+' '+a.effect+' '+a.platforms.join(' ')).toLowerCase().includes(search().toLowerCase().trim())));
  const fields=createMemo(()=>(book.error?[]:book()?.contactFields??[]).filter(f=>(!lane()||lane()===f.lane)&&
    [f.id,f.family,f.report,f.source,f.notes].join(' ').toLowerCase().includes(contactSearch().toLowerCase().trim())));
  return <section><h2>Native catalog</h2><label>Catalog <select value={view()} onChange={e=>setView(e.currentTarget.value)}>
    <option value="actions">Actions</option><option value="contacts">Contact information</option></select></label>
    <Show when={book.error}><p role="alert">Catalog unavailable.</p></Show><Show when={!book.error&&book()}>{b=><>
      <small>Sea Power {b().version} · build {b().build}</small><Show when={view()==='actions'} fallback={<>
        <p>Browse observed, derived, nominal and referee-only data. Referee entries are documentation, not commander inputs.</p>
        <label>Filter by contact field <input type="search" value={contactSearch()} onInput={e=>searchContacts(e.currentTarget.value)}/></label>
        <label>Information source <select value={lane()} onChange={e=>setLane(e.currentTarget.value)}><option value="">All sources</option>
          <For each={[...new Set(b().contactFields.map(f=>f.lane))]}>{l=><option>{l}</option>}</For></select></label>
        <p>{fields().length} of {b().contactFields.length} fields</p><For each={fields()}>{f=><details><summary>{f.id} · {f.lane}</summary>
          <small>{f.family} · {f.evidence}</small><p>Source: {f.source}<br/>Bridge: {f.bridge}<br/>Commander report: {f.report??'not exposed'}</p><p>{f.notes}</p></details>}</For>
      </>}>
      <p>Browse native game evidence and tools exposed by the companion. A unit’s current state determines whether it can accept an order.</p>
      <label>Filter by action or platform <input type="search" value={search()} onInput={e=>query(e.currentTarget.value)}/></label>
      <div class="filters"><select aria-label="Action family" onChange={e=>setFamily(e.currentTarget.value)}><option value="">All families</option><For each={b().families}>{f=><option>{f}</option>}</For></select>
      <label><input type="checkbox" checked={callable()} onChange={e=>setCallable(e.currentTarget.checked)}/> Callable only</label></div>
      <p>{rows().length} of {b().actions.length} actions</p><For each={rows()}>{a=><details><summary>{a.id} · {a.callable_tool?'callable':'catalog only'}</summary><p>{a.effect}</p><small>{a.family} · {a.platforms.join(', ')||'side plot'}</small><p>Pi tool: {a.callable_tool??'unavailable'}<br/>Native evidence: {a.nativeEvidence}</p>
        <For each={Object.entries(a.bridge.evidence??{})}>{([domain,level])=><div>{domain}: {level}</div>}</For><p>{a.bridge.notes}</p><p>{a.lifecycle}</p></details>}</For></Show>
    </>}</Show></section>;
}
