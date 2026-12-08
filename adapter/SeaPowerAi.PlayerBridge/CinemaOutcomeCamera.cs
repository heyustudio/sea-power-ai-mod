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
        internal ObjectBase? Partner;internal float Gap=float.PositiveInfinity,At,Closing,Closest,GroundClearance=float.NaN,GroundClosing;
        internal bool Offered,TerminalOffered,Sampled,Terminal;
    }
    private readonly Round?[] slots=new Round?[16];private int next;
    private Round? following,planted;
    private readonly CinemaOutcomeHold hold=new CinemaOutcomeHold();
    private readonly CinemaEyeMotion motion;private CinemaBrake brake;
    private GeoPosition eye,aim;private Quaternion view;private bool needsPlant,fixedView,continueEye;private float nextReview,clock,entryFov;
    internal CinemaOutcomeCamera(CinemaEyeMotion motion){this.motion=motion;}
    internal string Description {get;private set;}="";
    internal bool Shooting=>hold.Active;
    internal bool Following(WeaponBase w)=>following!=null&&ReferenceEquals(following.Weapon,w);
    internal void Released(WeaponBase w){for(int i=0;i<slots.Length;i++)if(slots[i]!=null&&ReferenceEquals(slots[i]!.Weapon,w)){
        if(slots[i]==following)following=null;if(slots[i]==planted)hold.End();slots[i]=null;}}
    internal void Remember(WeaponBase w,string id,string launcher,bool onAir,bool terminal=false){
        Round? r=null;foreach(var slot in slots)if(slot!=null&&ReferenceEquals(w,slot.Weapon)&&slot.Id==id){r=slot;break;}
        if(r==null){r=new Round{Weapon=w,Id=id,Launcher=launcher};if(following!=null&&slots[next]==following)next=(next+1)%slots.Length;slots[next]=r;next=(next+1)%slots.Length;}
        if(onAir){following=r;r.Terminal=terminal;r.Closest=float.PositiveInfinity;}
    }
    internal void Leave(){following=planted=null;hold.Clear();brake=default;needsPlant=false;continueEye=false;}
    internal void Reset(){Leave();Array.Clear(slots,0,slots.Length);next=0;nextReview=clock=0;}
    private static bool Valid(WeaponBase w)=>w!=null&&!w.IsDespawned&&!w.IsDestroyed;
    private static bool ReadyInWater(WeaponBase w)=>w is not Torpedo||w.getUnityPosition().y<0;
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
        bool continuous=r.Sampled&&ReferenceEquals(partner,r.Partner)&&dt<1;
        r.Closing=continuous&&!float.IsInfinity(r.Gap)&&!float.IsInfinity(gap)?(r.Gap-gap)/dt:0;
        float clear=float.NaN;
        if(partner is LandUnit&&r.Weapon is Missile or Bomb){
            float terrain=r.Weapon.TerrainHeightInMeters;
            if(!float.IsNaN(terrain)&&!float.IsInfinity(terrain)&&terrain>-10000)clear=Math.Max(0,r.Weapon.getHeightInMeters()-terrain);}
        r.GroundClosing=continuous?(r.GroundClearance-clear)/dt:0;r.GroundClearance=clear;
        r.Sampled=true;r.Partner=partner;r.Gap=gap;r.At=clock;
    }
    // Slow crossings use time-to-contact without the missile camera's minimum range.
    private static bool Near(Round r,float lead)=>CinemaOutcomeHold.GroundCrossingWithin(r.Gap,r.GroundClearance,r.GroundClosing,lead)||(r.Weapon is Torpedo or Bomb
        ? CinemaOutcomeHold.ClosingWithin(r.Gap,r.Closing,lead)
        : CinemaOutcomeHold.Near(r.Gap,r.Closing,lead));
    internal bool CanReveal(Missile missile,bool broadcast=false){
        if(!CinemaNativeCues.Locked(missile,broadcast))return false;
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
            if(!hold.Active&&ReadyInWater(current.Weapon)&&Near(current,current.Weapon is Bomb?.35f:.8f))Start(current,cam,false);}
        if(clock<nextReview)return;nextReview=clock+.16f;
        for(int i=0;i<slots.Length;i++){var r=slots[i];if(r==null)continue;if(!Valid(r.Weapon)){slots[i]=null;continue;}
            if(r==following||r.Offered||!ReadyInWater(r.Weapon))continue;Sample(r);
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
    private void Start(Round r,CameraManager cam,bool ended,bool keepView=true){
        bool rendered=keepView&&motion.Sampled;
        var fix=r.Weapon.getGeoPosition();
        var pos=rendered?motion.Fix:Utils.worldPositionFromUnityToLongLat(cam.getCameraUnityPosition(),Globals._currentCenterTile);
        if(fix.IsInvalid()||pos.IsInvalid())return;
        view=rendered?motion.Rotation:CameraManager.Main.transform.rotation;
        eye=pos;aim=fix;entryFov=rendered?motion.Fov:cam.CameraFOV;
        continueEye=rendered;fixedView=keepView;
        // Steep diving/pop-up attacks can put the target near or below the bottom of the frozen frame.
        // Keep the world-fixed braking eye, but smoothly pan onto the single round into impact.
        if(keepView&&!ended&&r.Partner!=null&&!r.Partner.IsDestroyed&&!r.Partner.IsDespawned){
            var p=Quaternion.Inverse(view)*(r.Partner.getUnityPosition()-pos.ToUnity());
            if(!CinemaFraming.InsideHeldView(p.x,p.y,p.z,entryFov,CameraManager.Main.aspect)||r.Weapon.transform.forward.y<-.18f)fixedView=false;
        }
        Description=fixedView?"Free · held shot direction":"Free · tracking impact";planted=r;r.Offered=true;needsPlant=true;hold.Start(r.Gap,ended);
    }
    internal bool TryKeepView(WeaponBase w){
        if(!Valid(w)||w.CurrentIntendedTargetObject is not ObjectBase other||other==null)return false;
        var camera=CameraManager.Main;
        var fix=motion.Sampled?motion.Fix:Utils.worldPositionFromUnityToLongLat(camera.transform.position,Globals._currentCenterTile);
        if(fix.IsInvalid())return false;
        var origin=fix.ToUnity();var inverse=Quaternion.Inverse(motion.Sampled?motion.Rotation:camera.transform.rotation);
        var fov=motion.Sampled?motion.Fov:camera.fieldOfView;
        bool InPicture(Vector3 ray){var p=inverse*ray;return CinemaFraming.InsideHeldView(p.x,p.y,p.z,fov,camera.aspect);}
        var round=w.getUnityPosition()-origin;
        return round.magnitude<Utils.heightInMeterToUnity(2500)&&InPicture(round)&&InPicture(other.getUnityPosition()-origin);
    }
    internal static bool StillNear(WeaponBase w,double rate){var gap=Gap(w,w.CurrentIntendedTargetObject);
        return gap<=Math.Min(3000,Math.Max(120,Math.Abs(w.getVelocityInKnots())*.514444*rate*3.5));}
    internal void PlantReturn(CameraManager cam,bool keep,int side){var r=following;if(r==null)return;Sample(r);Start(r,cam,false,keep);
        Description="Free · held existing frame";if(!hold.Active||keep)return;
        var w=r.Weapon;var fix=w.getGeoPosition();float span=Mathf.Clamp(r.Gap*.45f,65,420);
        var station=fix.GeoOffsetByDistanceOnHeading(span/1852,Utils.UnityYawToTrueHeading(w.getHeading()+side*105,fix));
        if(station.IsInvalid())return;var floor=TerrainUtils.GetHeightAt(station,false,false,false);if(float.IsNaN(floor)||float.IsInfinity(floor)||floor==-10000f)return;
        float rise=Utils.heightInMeterToUnity(span*.33f),clear=Utils.heightInMeterToUnity(4);
        if(w is Torpedo&&fix.y<0){
            float underwaterClearance=Utils.heightInMeterToUnity(CinemaFraming.UnderwaterEyeClearanceM);
            if(!CinemaFraming.TryUnderwaterHeight(fix.y+rise*.2f,floor,underwaterClearance,out float height))return;
            station.SetHeightUnity(height);}
        else station.SetHeightUnity(Mathf.Max(Mathf.Max(0,floor)+clear,fix.y+rise));eye=station;Description="Free · side return";
    }
    internal void Render(CameraManager cam,RenderPosition rp,CinemaLens lens,CinemaPan pan,float dt,Action<bool> report){
        if(!hold.Active||planted==null)return;
        if(needsPlant){
            if(continueEye&&motion.Sampled){
                GeoPosition? stopShortOf=null;
                if(hold.Resolved)stopShortOf=aim;
                else if(planted.Partner!=null&&!planted.Partner.IsDestroyed&&!planted.Partner.IsDespawned)stopShortOf=planted.Partner.getGeoPosition();
                brake=motion.Brake(eye,stopShortOf);
                if(brake.Active)Description=fixedView?"Free · easing into fixed view":"Free · easing into impact track";}
            rp.deselectObjectAndDetachCamera();CinemaEyeMotion.PlaceFree(cam,rp,eye);
            if(fixedView||continueEye)pan.BeginFixedView(cam,view);
            lens.Set(cam,entryFov);needsPlant=false;report(false);}
        brake.Advance(rp,dt);
        var w=planted.Weapon;float gap=planted.Gap;
        if(!hold.Resolved){if(Valid(w)){
            gap=Gap(w,planted.Partner);
            if(!fixedView){var fix=w.getGeoPosition();if(!fix.IsInvalid())aim=fix;}
        }else hold.End();}
        // A level continuing shot keeps its outgoing orientation. Diving attacks and separate
        // side returns pan smoothly from their world-fixed eye onto the single round.
        if(fixedView)pan.HoldView(view);
        else{
            var ray=aim.ToUnity()-cam.getCameraUnityPosition();
            if(ray.sqrMagnitude>1e-12f){
                var wanted=Quaternion.LookRotation(ray);
                if(continueEye){view=Quaternion.RotateTowards(view,wanted,55f*Mathf.Max(dt,0));pan.HoldView(view);}
                else CinemaPan.SetPivotRotation(cam,wanted);
            }else if(continueEye)pan.HoldView(view);}
        if(hold.Advance(dt,gap))return;
        Leave();report(true);
    }
}
