import {obj,oneOf,opt,str,union,type Static} from '@earendil-works/pi-schema';

const sections=['overview','armament','sensors_ew','air_wing','stealth','cost','performance','guidance','effects','service'] as const;
const section=opt(oneOf(sections));
const queryText=str({minLength:1,maxLength:128});
export const referenceQuery=union([
  obj({reference_id:queryText,section}),
  obj({name:queryText,kind:opt(oneOf(['platform','weapon'] as const)),section}),
]);
export type ReferenceQuery=Static<typeof referenceQuery>;
