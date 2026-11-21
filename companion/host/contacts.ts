import type {Row} from '../shared/replay.ts';

export const knownAffiliations=['friendly','neutral','hostile'] as const;
export type MarkAffiliation=typeof knownAffiliations[number];
const affiliation=['unknown',...knownAffiliations] as const;
export const reportedAffiliation=(contact:Row)=>affiliation[contact.affiliation]??'unknown';
const identification=['unknown','detected','classified','identified'] as const;
export const reportedIdentification=(contact:Row)=>identification[contact.details?.identification]??'unknown';
// NativePlatformControls projects this block only for an actor it can route platform orders through.
export const canMarkContact=(unit:Row)=>unit.platform_controls!=null;
export const canVisualIdentify=(unit:Row)=>unit.platform_controls?.can_visual_identify===true;
// Aggregate bridge hint. The native writer checks the requested action's ownership at apply time.
export const canCancelAction=(unit:Row)=>unit.platform_controls?.can_cancel_action===true;
const classificationBasis=['unknown','controlled_side_plot','released_intelligence','operator_designation'];
const affiliationBasis=['unknown','sensor_assessment','released_intelligence','operator_designation','controlled_side_plot'];
export const reportedAffiliationBasis=(c:Row)=>affiliationBasis[c.affiliation_basis]??'unknown';
const point=(p?:Row)=>p&&{latitude_deg:p.latitude_deg,longitude_deg:p.longitude_deg};

export function reportedContactPoint(c:Row|undefined){
  const p=c?.location_kind===1?c.position_estimate:undefined;
  if(p&&Number.isFinite(p.latitude_deg)&&Math.abs(p.latitude_deg)<=90&&Number.isFinite(p.longitude_deg)&&Math.abs(p.longitude_deg)<=180)return point(p);
}

function geometry(c:Row){
  const estimate=reportedContactPoint(c);
  if(estimate){
    const e=c.uncertainty_ellipse;
    return {location_kind:'position_estimate',position_estimate:estimate,uncertainty_radius_nmi:c.uncertainty_radius_nmi,
      uncertainty_ellipse:e&&{semi_major_nmi:e.semi_major_nmi,semi_minor_nmi:e.semi_minor_nmi,major_axis_true_deg:e.major_axis_true_deg,confidence_probability:e.confidence_probability}};
  }
  // The stock player bridge can report a bearing fan even when location_kind is Unknown.
  // Its origin is the vertex of the fan. Its display extent is not a measured range.
  const s=c.bearing_sector;
  if(c.location_kind===2||s)return {location_kind:'bearing_only',
    ...(c.location_kind===2?{bearing_from_actor_id:c.bearing_from_actor_id,bearing_deg:c.bearing_deg}:{}),
    ...(s?{bearing_sector:{origin_estimate:point(s.origin_estimate),bearing_true_deg:s.bearing_true_deg,half_width_deg:s.half_width_deg,display_range_nmi:s.display_range_nmi}}:{})};
  return {location_kind:'unknown'};
}

/** Use the controlled side's published plot handles and estimates, without resolving game objects. */
export function contactsByTrack(contacts:Row[]){
  return Object.fromEntries(contacts.map(c=>{
    const d=c.details,k=c.classification,m=c.reported_motion;
    return [c.track_id,{...geometry(c),affiliation:reportedAffiliation(c),affiliation_basis:reportedAffiliationBasis(c),
      age_sim_s:c.age_sim_s??null,track_state:['unknown','tracking','dormant','lost'][d?.track_state]??'unknown',
      identification:reportedIdentification(c),reported_type:d?.reported_type,hail_attempted:d?.hail_attempted,
      classification:k&&{label:k.label,detail_label:k.detail_label,basis:classificationBasis[k.basis]??'unknown'},
      reported_height_ft:d?.reported_height_ft,reported_motion:m&&{speed_knots:m.speed_knots,state_age_sim_s:m.state_age_sim_s}}];
  }));
}
