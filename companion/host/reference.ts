import {obj,oneOf,opt,str,union,type Static} from '@earendil-works/pi-schema';

const sections=['overview','armament','sensors_ew','air_wing','stealth','cost','performance','guidance','effects','service'] as const;
const section=opt(oneOf(sections));
const queryText=(description:string)=>str({minLength:1,maxLength:128,pattern:'\\S',description});
const referenceQuery=union([
  obj({reference_id:queryText('Reference ID returned by lookup_reference.'),section}),
  obj({name:queryText('Exact name from a game report or the encyclopedia.'),kind:opt(oneOf(['platform','weapon'] as const)),section}),
]);
export type ReferenceQuery=Static<typeof referenceQuery>;
export const referenceToolArgs=obj({query:referenceQuery});
