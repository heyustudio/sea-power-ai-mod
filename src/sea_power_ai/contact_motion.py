"""Apparent movement of admitted side plots, never native/true target velocity.

Sparse bounded history supports commander reasoning without treating plot corrections,
extrapolation or unknown positional uncertainty as precise sensor-measured kinematics.
"""
from collections import deque

from .commander import distance_nmi
from .program_surface import bearing_true_deg

HISTORY_FRAMES=8
SAMPLE_INTERVAL_SIM_S=10
WINDOW_SIM_S=60
MAX_PLOT_AGE_SIM_S=10


def unavailable_reason(contact):
    if contact['location_kind']!=1 or contact.get('position_estimate') is None:return 'position_unavailable'
    if contact.get('details',{}).get('track_state') in (2,3):return 'dormant_or_lost_plot'
    age=contact['age_sim_s']
    if age is None:return 'freshness_unknown'
    if age>MAX_PLOT_AGE_SIM_S:return 'stale_plot'
    return None


def error_extent(contact):
    ellipse=contact.get('uncertainty_ellipse')
    return None if ellipse is None else ellipse['semi_major_nmi']


def shared_sample(contact):
    report=contact.get('shared_position_report')
    return report if report and report['age_sim_s']<=MAX_PLOT_AGE_SIM_S and contact.get('details',{}).get('track_state') not in (2,3) else None


class ContactMotionHistory:
    """One external-host owner, at most eight frames of admitted contacts; no tracking AI."""
    def __init__(self):self.samples=deque(maxlen=HISTORY_FRAMES);self.present=set()

    def clear(self):self.samples.clear();self.present.clear()

    def observe(self,snapshot):
        usable={}
        for contact in snapshot['contacts']:
            track=contact['track_id']
            if unavailable_reason(contact) is None:usable[(track,'plot')]=contact
            shared=shared_sample(contact)
            if shared is not None:usable[(track,'shared')]=shared
        # A missing/stale/bearing-only/dormant plot breaks continuity even between sparse
        # samples. Ordinary plot points and shared reports keep separate continuity.
        removed=self.present-usable.keys()
        if removed:
            for _,points in self.samples:
                for track in removed:points.pop(track,None)
        self.present=set(usable)
        now=snapshot['simulation_s']
        if self.samples and now-self.samples[-1][0]<SAMPLE_INTERVAL_SIM_S:return
        self.samples.append((now,{key:{'position':dict(c['position_estimate']),'age_sim_s':c['age_sim_s'],
            'error_extent_nmi':error_extent(c),'position_std_dev_native':tuple(c['position_std_dev_native']) if 'position_std_dev_native' in c else None} for key,c in usable.items()}))

    def shared_motion(self,track,report,now):
        key=(track,'shared');end=now-report['age_sim_s']
        for sim,points in self.samples:
            old=points.get(key)
            if old is None:continue
            duration=end-(sim-old['age_sim_s'])
            # Compare report epochs, not capture times. A cached report is not a new sample.
            if not SAMPLE_INTERVAL_SIM_S<=duration<=WINDOW_SIM_S:continue
            displacement=distance_nmi(old['position'],report['position_estimate'])
            return {'report_interval_sim_s':duration,'apparent_speed_knots':displacement/duration*3600,
                'course_over_ground_estimate_true_deg':bearing_true_deg(old['position'],report['position_estimate']),
                'start_report_age_sim_s':old['age_sim_s'],'end_report_age_sim_s':report['age_sim_s'],
                'start_position_std_dev_native':old['position_std_dev_native'],'end_position_std_dev_native':report.get('position_std_dev_native')}
        return None

    def facts(self,snapshot):
        facts=[];now=snapshot['simulation_s']
        for contact in snapshot['contacts']:
            track=contact['track_id'];reason=unavailable_reason(contact)
            key=(track,'plot')
            previous=None if reason else next(((sim,points[key]) for sim,points in self.samples
                if SAMPLE_INTERVAL_SIM_S<=now-sim<=WINDOW_SIM_S and key in points),None)
            start,old=previous if previous is not None else (None,None)
            distance=None if old is None else distance_nmi(old['position'],contact['position_estimate'])
            facts.append({'track_id':track,'status':reason or ('insufficient_history' if old is None else 'apparent_plot_motion'),
                'sample_start_sim_s':start,'sample_end_sim_s':now,'sample_duration_sim_s':None if start is None else now-start,
                'displacement_nmi':distance,'apparent_speed_knots':None if distance is None else distance/(now-start)*3600,
                'course_over_ground_estimate_true_deg':None if old is None else bearing_true_deg(old['position'],contact['position_estimate']),
                'start_plot_age_sim_s':None if old is None else old['age_sim_s'],'end_plot_age_sim_s':contact['age_sim_s'],
                'start_reported_error_extent_nmi':None if old is None else old['error_extent_nmi'],
                'end_reported_error_extent_nmi':error_extent(contact)})
            if 'shared_position_report' in contact:
                report=shared_sample(contact)
                facts[-1]['shared_report_motion']=None if report is None else self.shared_motion(track,report,now)
        return facts
