import {obj,oneOf,opt,str,type Static} from '@earendil-works/pi-schema';

const sections=['overview','armament','sensors_ew','air_wing','stealth','cost','performance','guidance','effects','service'] as const;
const section=opt(oneOf(sections));
const queryText=(description:string)=>str({minLength:1,maxLength:128,pattern:'\\S',description});
const referenceQuery=obj({
  reference_id:opt(queryText('Reference ID returned by lookup_reference. Omit name and kind when using reference_id.')),
  name:opt(queryText('Exact name from a game report or the encyclopedia. Omit reference_id when using name.')),
  kind:opt(oneOf(['platform','weapon'] as const,{description:'Optional filter when querying by name.'})),
  section,
});
export type ReferenceQuery=Static<typeof referenceQuery>;
export const referenceToolArgs=obj({query:referenceQuery});
export function validateReferenceInput(a:Static<typeof referenceToolArgs>){
  const q=a.query;
  if((q.reference_id!==undefined)===(q.name!==undefined))
    throw Error('Provide either reference_id or name in query, not both');
  if(q.reference_id!==undefined&&q.kind!==undefined)
    throw Error('kind is only used with name, not reference_id');
}
