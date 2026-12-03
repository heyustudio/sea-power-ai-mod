import {str} from '@earendil-works/pi-schema';

export const reportedId=(description:string,maxLength=128)=>str({minLength:1,maxLength,pattern:'\\S',description});
export const actorId=reportedId('Unit id from the current side report.');
export const trackId=reportedId('Track id from the current side plot.');
export const unitArgs={actor_id:actorId,link_id:reportedId('link_id from the current battlefield report.')};
