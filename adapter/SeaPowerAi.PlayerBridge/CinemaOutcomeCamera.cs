using System;
using SeaPower;
using SeaPowerAi.Adapter.Core;
using UnityEngine;

namespace SeaPowerAi.PlayerBridge;

// Only observed releases and admitted rounds are kept on standby. The current shot is
// sampled each render update; the other slots share a cheap, low-frequency review.
internal sealed class CinemaOutcomeCamera
{
    private sealed class Round {
        internal WeaponBase Weapon=null!;internal string Id="",Launcher="";
        internal ObjectBase? Partner;internal float Gap=float.PositiveInfinity,At,Closing,Closest;
        internal bool Offered,TerminalOffered,Sampled,Terminal,Reveal;
    }
    private readonly Round?[] slots=new Round?[16];private int next;
    private Round? following,planted;
    private readonly CinemaOutcomeHold hold=new CinemaOutcomeHold();
    private GeoPosition eye,aim;private Vector3 sight;private Quaternion composition;private bool needsPlant,keepSight;private float nextReview,clock,entryFov;
    private Round? renderedRound;private Vector3 renderedEye,renderedRay;private Quaternion renderedRotation;private Vector2 renderedTile;private float renderedFov;
    internal string Description {get;private set;}="";
    internal bool Shooting=>hold.Active;
    internal bool Following(WeaponBase w)=>following!=null&&ReferenceEquals(following.Weapon,w);
    // Capture after the optical pan and before its render-only transform is restored.
    // Retain the tile with the eye: the world can relocate before the next Update.
    internal void Rendered(Camera camera){if(following==null||hold.Active||following.Weapon==null)return;
        renderedRound=following;var t=camera.transform;renderedEye=t.position;renderedRotation=t.rotation;renderedTile=Globals._currentCenterTile;renderedFov=camera.fieldOfView;
        renderedRay=following.Weapon.getUnityPosition()-renderedEye;}
    internal void Released(WeaponBase w){for(int i=0;i<slots.Length;i++)if(slots[i]!=null&&ReferenceEquals(slots[i]!.Weapon,w)){
        if(slots[i]==following)following=null;if(slots[i]==planted)hold.End();slots[i]=null;}}
    internal void Remember(WeaponBase w,string id,string launcher,bool onAir,string? terminalMove=null){
        Round? r=null;foreach(var slot in slots)if(slot!=null&&ReferenceEquals(w,slot.Weapon)&&slot.Id==id){r=slot;break;}
        if(r==null){r=new Round{Weapon=w,Id=id,Launcher=launcher};if(following!=null&&slots[next]==following)next=(next+1)%slots.Length;slots[next]=r;next=(next+1)%slots.Length;}
        if(onAir){following=r;r.Terminal=terminalMove!=null;r.Reveal=terminalMove=="weapon-chase-reveal";r.Closest=float.PositiveInfinity;}
    }
    internal void Leave(){following=planted=renderedRound=null;hold.Clear();needsPlant=false;}
    internal void Reset(){Leave();Array.Clear(slots,0,slots.Length);next=0;nextReview=clock=0;}
    private static bool Valid(WeaponBase w)=>w!=null&&!w.IsDespawned&&!w.IsDestroyed;
    private static float Gap(WeaponBase w,ObjectBase? partner){
        float gap=partner!=null&&!partner.IsDespawned
            ? Utils.unityHeightToMeter(Vector3.Distance(w.getUnityPosition(),partner.getUnityPosition()))
            : float.PositiveInfinity;
        // A bomb can reach the ground well away from its assigned object. The surface is
        // still a filmable ending; use the game's cached terrain height, not a raycast.
        if(w is Bomb||float.IsInfinity(gap)&&w is Missile&&w.transform.forward.y<-.05f){
            float surface=Math.Max(0,w.TerrainHeightInMeters);
            gap=Math.Min(gap,Math.Max(0,w.getHeightInMeters()-surface));
        }
        return gap;
    }
    private void Sample(Round r){float dt=clock-r.At;if(r.Sampled&&dt<.025f)return;
        var partner=r.Weapon.CurrentIntendedTargetObject;var gap=Gap(r.Weapon,partner);
        r.Closing=r.Sampled&&ReferenceEquals(partner,r.Partner)&&dt<1&&!float.IsInfinity(r.Gap)&&!float.IsInfinity(gap)?(r.Gap-gap)/dt:0;
        r.Sampled=true;r.Partner=partner;r.Gap=gap;r.At=clock;
    }
    // At torpedo speeds the 100 m minimum can start the planted camera well ahead of the crossing.
    private static bool Near(Round r,float lead)=>r.Weapon is Torpedo
        ? CinemaOutcomeHold.ClosingWithin(r.Gap,r.Closing,lead)
        : CinemaOutcomeHold.Near(r.Gap,r.Closing,lead);
    internal bool CanReveal(Missile missile){
        if(!CinemaNativeCues.Locked(missile))return false;
        foreach(var r in slots)if(r!=null&&ReferenceEquals(r.Weapon,missile)&&r.Sampled&&clock-r.At<=.35f&&
            r.Partner!=null&&!r.Partner.IsDestroyed&&!r.Partner.IsDespawned&&ReferenceEquals(r.Partner,missile.CurrentIntendedTargetObject))
            return CinemaOutcomeHold.ClosingWithin(r.Gap,r.Closing,8)&&!CinemaOutcomeHold.ClosingWithin(r.Gap,r.Closing,4.5f);
        return false;
    }
    internal void Review(float dt,CameraManager cam,Action<string,string,string> cue){clock+=dt;
        if(!hold.Active&&following is Round current&&Valid(current.Weapon)){
            var prior=current.Partner;Sample(current);
            // A visible miss can turn away without ever entering the planted camera's short window.
            if(current.Terminal){
                if(!ReferenceEquals(prior,current.Partner))current.Closest=float.PositiveInfinity;
                if(current.Partner!=null&&!current.Partner.IsDestroyed&&!current.Partner.IsDespawned&&!float.IsInfinity(current.Gap)){
                    if(current.Closing>0)current.Closest=Math.Min(current.Closest,current.Gap);
                    else if(CinemaOutcomeHold.Passed(current.Gap,current.Closest))Start(current,cam,true);}}
            if(!hold.Active&&Near(current,.8f))Start(current,cam,false);}
        if(clock<nextReview)return;nextReview=clock+.16f;
        for(int i=0;i<slots.Length;i++){var r=slots[i];if(r==null)continue;if(!Valid(r.Weapon)){slots[i]=null;continue;}
            if(r==following||r.Offered)continue;Sample(r);
            if(!r.TerminalOffered&&r.Weapon is Missile or Torpedo&&r.Partner!=null&&!r.Partner.IsDestroyed&&!r.Partner.IsDespawned&&
                CinemaOutcomeHold.ClosingWithin(r.Gap,r.Closing,7.5f)){r.TerminalOffered=true;cue("terminal-ready",r.Id,r.Launcher);}
            if(Near(r,2.4f)){r.Offered=true;cue("outcome-ready",r.Id,r.Launcher);}}
    }
    internal void Ending(WeaponBase w,CameraManager cam){
        if(planted!=null&&ReferenceEquals(planted.Weapon,w)){
            if(!hold.Resolved){var fix=w.getGeoPosition();if(!fix.IsInvalid())aim=fix;}hold.End();return;}
        if(following!=null&&ReferenceEquals(following.Weapon,w))Start(following,cam,true);
    }
    internal void LostAdmission(){if(planted!=null)hold.End();following=null;}
    private void Start(Round r,CameraManager cam,bool ended){
        bool rendered=ReferenceEquals(renderedRound,r);
        var fix=r.Weapon.getGeoPosition();var origin=rendered?renderedEye:cam.getCameraUnityPosition();
        var pos=Utils.worldPositionFromUnityToLongLat(origin,rendered?renderedTile:Globals._currentCenterTile);
        if(fix.IsInvalid()||pos.IsInvalid())return;
        var rotation=rendered?renderedRotation:CameraManager.Main.transform.rotation;
        var ray=rendered?renderedRay:r.Weapon.getUnityPosition()-origin;
        // Preserve the angular offset between the subject ray and the rendered lens.
        // Looking along each new ray with this same offset keeps the round on its screen mark.
        composition=ray.sqrMagnitude>1e-12f?Quaternion.Inverse(Quaternion.LookRotation(ray))*rotation:Quaternion.identity;
        eye=pos;aim=fix;sight=rotation*Vector3.forward;entryFov=rendered?renderedFov:cam.CameraFOV;
        if(r.Reveal)entryFov=Math.Max(entryFov,CinemaFraming.ActionChaseFov);
        Description="Free · tracking from flight eye";keepSight=false;planted=r;r.Offered=true;needsPlant=true;hold.Start(r.Gap,ended);
    }
    internal bool TryKeepView(WeaponBase w){
        if(!Valid(w)||w.CurrentIntendedTargetObject is not ObjectBase other||other==null)return false;
        var camera=CameraManager.Main;
        bool InPicture(ObjectBase o){var p=camera.WorldToViewportPoint(o.getUnityPosition());return p.z>0&&p.x>.09f&&p.x<.91f&&p.y>.09f&&p.y<.91f;}
        var range=Vector3.Distance(camera.transform.position,w.getUnityPosition());
        return range<Utils.heightInMeterToUnity(2500)&&InPicture(w)&&InPicture(other);
    }
    internal static bool StillNear(WeaponBase w,double rate){var gap=Gap(w,w.CurrentIntendedTargetObject);
        return gap<=Math.Min(3000,Math.Max(120,Math.Abs(w.getVelocityInKnots())*.514444*rate*3.5));}
    internal void PlantReturn(CameraManager cam,bool keep,int side){var r=following;if(r==null)return;Sample(r);Start(r,cam,false);
        keepSight=keep;composition=Quaternion.identity;Description="Free · held existing frame";if(!hold.Active||keep)return;
        var w=r.Weapon;var fix=w.getGeoPosition();float span=Mathf.Clamp(r.Gap*.45f,65,420);
        var station=fix.GeoOffsetByDistanceOnHeading(span/1852,Utils.UnityYawToTrueHeading(w.getHeading()+side*105,fix));
        if(station.IsInvalid())return;var floor=TerrainUtils.GetHeightAt(station,false,false,false);if(float.IsNaN(floor)||float.IsInfinity(floor)||floor==-10000f)return;
        float rise=Utils.heightInMeterToUnity(span*.33f),clear=Utils.heightInMeterToUnity(4);
        if(w is Torpedo&&fix.y<0)station.SetHeightUnity(Mathf.Max(floor+clear,Mathf.Min(-clear,fix.y+rise*.2f)));
        else station.SetHeightUnity(Mathf.Max(Mathf.Max(0,floor)+clear,fix.y+rise));eye=station;Description="Free · side return";
    }
    internal void Render(CameraManager cam,RenderPosition rp,CinemaLens lens,CinemaPan pan,float dt,Action<bool> report){
        if(!hold.Active||planted==null)return;
        if(needsPlant){rp.deselectObjectAndDetachCamera();cam.setCurrentMode(CameraManager.Mode.Free,true,false);rp.setGlobalPosition(eye,true);
            lens.Set(cam,entryFov);needsPlant=false;report(false);}
        var w=planted.Weapon;float gap=planted.Gap;
        if(!hold.Resolved){if(Valid(w)){
            gap=Gap(w,planted.Partner);var fix=w.getGeoPosition();if(!fix.IsInvalid())aim=fix;
        }else hold.End();}
        // Track through closest approach until the pass is established. Freeze that frame
        // (or the exact native ending fix), rather than rewinding to a previous minimum.
        var ray=keepSight?sight:aim.ToUnity()-cam.getCameraUnityPosition();if(ray.sqrMagnitude>1e-12f){
            var angles=Quaternion.LookRotation(ray).eulerAngles;
            cam.getCurrentCamera().setPivotAngles(Mathf.DeltaAngle(0,angles.x),angles.y);}
        pan.HoldComposition(composition);
        if(hold.Advance(dt,gap))return;
        Leave();report(true);
    }
}
