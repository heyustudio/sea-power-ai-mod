using System;
using SeaPower;
using SeaPowerAi.Adapter.Core;
using UnityEngine;

namespace SeaPowerAi.PlayerBridge;

// Only rounds introduced to the audience are kept on standby. The current shot is
// sampled each render update; the other slots share a cheap, low-frequency review.
internal sealed class CinemaOutcomeCamera
{
    private sealed class Round {
        internal WeaponBase Weapon=null!;internal string Id="",Launcher="";
        internal ObjectBase? Partner;internal float Gap=float.PositiveInfinity,At,Closing;internal bool Offered,Sampled;
    }
    private readonly Round?[] slots=new Round?[16];private int next;
    private Round? following,planted;
    private readonly CinemaOutcomeHold hold=new CinemaOutcomeHold();
    private GeoPosition eye,aim;private Vector3 sight;private bool needsPlant,keepSight;private float nextReview,clock,panAge,entryFov;
    internal bool Shooting=>hold.Active;
    internal void Released(WeaponBase w){for(int i=0;i<slots.Length;i++)if(slots[i]!=null&&ReferenceEquals(slots[i]!.Weapon,w)){
        if(slots[i]==following)following=null;if(slots[i]==planted)hold.End();slots[i]=null;}}
    internal void Remember(WeaponBase w,string id,string launcher,bool onAir){
        Round? r=null;foreach(var slot in slots)if(slot!=null&&ReferenceEquals(w,slot.Weapon)&&slot.Id==id){r=slot;break;}
        if(r==null){r=new Round{Weapon=w,Id=id,Launcher=launcher};if(following!=null&&slots[next]==following)next=(next+1)%slots.Length;slots[next]=r;next=(next+1)%slots.Length;}
        if(onAir)following=r;
    }
    internal void Leave(){following=planted=null;hold.Clear();needsPlant=false;}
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
    internal void Review(float dt,CameraManager cam,Action<string,string,string> cue){clock+=dt;
        if(!hold.Active&&following!=null&&Valid(following.Weapon)){
            Sample(following);if(CinemaOutcomeHold.Near(following.Gap,following.Closing,.8f))Start(following,cam,false);}
        if(clock<nextReview)return;nextReview=clock+.16f;
        for(int i=0;i<slots.Length;i++){var r=slots[i];if(r==null)continue;if(!Valid(r.Weapon)){slots[i]=null;continue;}
            if(r==following||r.Offered)continue;Sample(r);
            if(CinemaOutcomeHold.Near(r.Gap,r.Closing,2.4f)){r.Offered=true;cue("outcome-ready",r.Id,r.Launcher);}}
    }
    internal void Ending(WeaponBase w,CameraManager cam){
        if(planted!=null&&ReferenceEquals(planted.Weapon,w)){
            if(!hold.Resolved){var fix=w.getGeoPosition();if(!fix.IsInvalid())aim=fix;}hold.End();return;}
        if(following!=null&&ReferenceEquals(following.Weapon,w))Start(following,cam,true);
    }
    internal void LostAdmission(){if(planted!=null)hold.End();following=null;}
    private void Start(Round r,CameraManager cam,bool ended){
        var fix=r.Weapon.getGeoPosition();var pos=Utils.worldPositionFromUnityToLongLat(cam.getCameraUnityPosition(),Globals._currentCenterTile);
        if(fix.IsInvalid()||pos.IsInvalid())return;
        eye=pos;aim=fix;sight=CameraManager.Main.transform.forward;entryFov=cam.CameraFOV;panAge=0;keepSight=false;planted=r;r.Offered=true;needsPlant=true;hold.Start(r.Gap,ended);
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
        keepSight=keep;if(!hold.Active||keep)return;
        var w=r.Weapon;var fix=w.getGeoPosition();float span=Mathf.Clamp(r.Gap*.45f,65,420);
        var station=fix.GeoOffsetByDistanceOnHeading(span/1852,Utils.UnityYawToTrueHeading(w.getHeading()+side*105,fix));
        if(station.IsInvalid())return;var floor=TerrainUtils.GetHeightAt(station,false,false,false);if(float.IsNaN(floor)||float.IsInfinity(floor)||floor==-10000f)return;
        float rise=Utils.heightInMeterToUnity(span*.33f),clear=Utils.heightInMeterToUnity(4);
        if(w is Torpedo&&fix.y<0)station.SetHeightUnity(Mathf.Max(floor+clear,Mathf.Min(-clear,fix.y+rise*.2f)));
        else station.SetHeightUnity(Mathf.Max(Mathf.Max(0,floor)+clear,fix.y+rise));eye=station;panAge=1;
    }
    internal void Render(CameraManager cam,RenderPosition rp,CinemaLens lens,float dt,Action<bool> report){
        if(!hold.Active||planted==null)return;
        if(needsPlant){rp.deselectObjectAndDetachCamera();cam.setCurrentMode(CameraManager.Mode.Free,true,false);rp.setGlobalPosition(eye,true);
            needsPlant=false;report(false);}
        var w=planted.Weapon;float gap=planted.Gap;
        if(!hold.Resolved){if(Valid(w))gap=Gap(w,planted.Partner);else hold.End();}
        // Pan from the fixed eye for the crossing. Once it passes, hold the last, closest
        // picture instead of chasing a departing round or a pooled transform.
        if(!hold.Resolved&&Valid(w)&&gap<=planted.Gap){aim=w.getGeoPosition();planted.Gap=gap;}
        var delta=aim.ToUnity()-cam.getCameraUnityPosition();if(delta.sqrMagnitude>.000001f){
            var ray=keepSight?sight:Vector3.Slerp(sight,delta.normalized,Mathf.SmoothStep(0,1,panAge/.28f));panAge+=dt;
            if(!keepSight)lens.Set(cam,Mathf.SmoothStep(entryFov,Mathf.Max(entryFov,46),panAge/.45f));
            var angles=Quaternion.LookRotation(ray).eulerAngles;
            cam.getCurrentCamera().setPivotAngles(Mathf.DeltaAngle(0,angles.x),angles.y);}
        if(hold.Advance(dt,gap))return;
        Leave();report(true);
    }
}
