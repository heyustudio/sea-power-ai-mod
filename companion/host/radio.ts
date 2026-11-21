import type {Row} from '../shared/replay.ts';

export const radioBatchLimit=8;
export const canRadioIdentify=(unit:Row)=>unit.radio_identify?.availability===2;

// RadioIdentificationOutcome in the bridge contract. Only the receipt supplies these outcomes.
const outcomes=['unknown','unavailable','communication_failed','no_response','refused','reply_received','effects_unconfirmed','already_attempted'];
export function radioResult(receipt:Row){
  return {radio_results:receipt.radio_identifications?.map((r:Row)=>({track_id:r.track_id,outcome:outcomes[r.outcome]??'unknown'}))??null};
}
