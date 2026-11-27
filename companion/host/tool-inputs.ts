import {str,type Schema} from '@earendil-works/pi-schema';

export const reportedId=(description:string,maxLength=128)=>str({minLength:1,maxLength,pattern:'\\S',description});
export const actorId=reportedId('Unit id from the current side report.');
export const trackId=reportedId('Track id from the current side plot.');
export const unitArgs={actor_id:actorId,link_id:reportedId('link_id from the current battlefield report.')};

/** Keep object fields visible even on providers that omit top-level combinators. */
export function withInputChecks<T>(schema:Schema<T>,...checks:Schema[]):Schema<T>{
  return {...schema,allOf:checks};
}

export const withoutFields=(...fields:string[]):Schema=>({not:{anyOf:fields.map(field=>({required:[field]}))}});
