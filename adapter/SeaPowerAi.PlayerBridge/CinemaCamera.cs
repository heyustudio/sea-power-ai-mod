using System;
using SeaPower;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;
using UnityEngine;
using Mode=SeaPower.CameraManager.Mode;

namespace SeaPowerAi.PlayerBridge;

internal sealed class CinemaCamera
{
    private readonly CinemaLink link;private readonly NativePlayerObservationSource source;private readonly CinemaRadio radio=new CinemaRadio();
    private int epoch=-1,consumed=-1,yielded=-1;private bool held,radioActive,radioAvailable=true;private ObjectBase? saved,subject;private Mode savedMode;private bool savedAttached;
    private GeoPosition savedPosition,lastFix;private float savedDistance,savedPitch,savedYaw,cut,baseDistance,nextCheck;private int direction;private string move="",target="";
    private BattlefieldEvent? cue;private ObservationEnvelope? plot,previous;
    public void Remember(ObservationEnvelope frame){previous=plot;plot=frame;}
    public CinemaCamera(CinemaLink link,NativePlayerObservationSource source){this.link=link;this.source=source;}
    private static int Rank(string kind)=>kind=="own_unit_destroyed"?7:kind=="own_unit_hit"?6:kind=="weapon_launched"?4:0;
    // Called on the game thread. No native calls or selection from inside the event producer.
    public void Offer(BattlefieldEvent e){if(held&&Rank(e.Kind)>0&&(cue==null||Rank(cue.Kind)<Rank(e.Kind)))cue=e;}
    public void Stop(bool restore){try{Release(restore);}catch(Exception e) when(!(e is OutOfMemoryException)){}link.Close();}
    public void Tick(long scene,BepInEx.Configuration.KeyboardShortcut shortcut){try{Update(scene,shortcut);}catch(Exception e) when(!(e is OutOfMemoryException)){
        yielded=epoch;Release(false);link.Report("shot",epoch,"Camera unavailable: "+e.GetType().Name);}}
    private void Update(long scene,BepInEx.Configuration.KeyboardShortcut shortcut){var state=link.Latest;
        if(state==null){Release(true);epoch=-1;return;}
        if(state.Epoch!=epoch){Release(true);epoch=state.Epoch;consumed=-1;yielded=-1;}
        if(shortcut.IsDown()){link.Report("toggle",epoch);if(held){Release(true);yielded=epoch;}return;}
        if(!state.On||yielded==epoch){Release(false);return;}
        var ui=Globals._mainGameViewModel;if(ui==null||ui.RollingReplayActive||!CameraManager.InstanceExists(false)||!RenderPosition.InstanceExists(false)){Release(false);return;}
        var cam=CameraManager.Instance;var rp=RenderPosition.Instance;
        if(radioAvailable)try{radioActive=true;radio.Update(link,epoch,source);}catch(Exception e) when(!(e is OutOfMemoryException)){radioAvailable=false;link.Report("radio",epoch);}
        if(Application.isFocused&&UsingCamera(cam.CurrentMode)){
            if(held){ReleaseView(false);link.Report("shot",epoch,"Manual camera");}
            // Discard even a new shot arriving during a drag. Resume on a fresh cut, not on mouse-up.
            consumed=state.Shot?.Id??-1;return;
        }
        if(cam.IsRenderingPaused||GameTime.IsPaused()){cue=null;return;}
        var now=Time.unscaledTime;
        if(!held){if(state.Shot==null||state.Shot.Id==consumed)return;
            saved=rp.getSelectedObject();savedMode=cam.CurrentMode;savedAttached=rp.IsCameraAttachedToTarget;savedPosition=rp.CurrentGeoPosition;savedDistance=cam.getDistanceToPivot();savedPitch=-cam.getCurrentCamera().getCameraPitch();savedYaw=cam.getCameraHeading();held=true;cut=-100;}
        var ev=cue;cue=null;
        if(ev!=null){var id=ev.ActorId??ev.LauncherId;if(id!=null)link.Report("beat",epoch,ev.WeaponName??"",subject:id,reason:ev.Kind=="own_unit_destroyed"?"loss":ev.Kind=="own_unit_hit"?"impact":"launch",sequence:ev.Sequence,at:ev.SimulationSeconds);}
        if(state.Shot is CinemaLink.Shot shot&&shot.Id!=consumed){consumed=shot.Id;
            // The editor is the single cut authority; acknowledge only the view actually acquired.
            if(!Frame(scene,shot,now))link.Report("shot",epoch,"Subject unavailable",subject:shot.Subject,reason:"unavailable",id:shot.Id,at:GameTime.missionElapsedTime);}
        if(move=="aftermath"){if(now-cut<1&&cam.CurrentMode==Mode.Free)AimAtFix(cam,lastFix);return;}
        if(subject==null||subject.IsDestroyed||subject.IsDespawned){move="";return;}
        if(now>=nextCheck){nextCheck=now+.5f;if(target.StartsWith("track-",StringComparison.Ordinal)&&source.CameraSubject(scene,target)==null){rp.deselectObjectAndDetachCamera();subject=null;move="";return;}}
        if(rp.getSelectedObject()!=subject){move="";return;}
        var t=Mathf.Clamp(now-cut,0,18);var ease=Mathf.SmoothStep(0,1,t/1.4f)*(1-Mathf.SmoothStep(0,1,(t-14)/4));var dt=Mathf.Min(Time.unscaledDeltaTime,.06f);
        bool planting=move=="wide"&&cam.CurrentMode==Mode.Follow&&t>.12f;
        if(planting)cam.setCurrentMode(Mode.Free,true,false);
        if(move=="wide"&&cam.CurrentMode==Mode.Free){var c=cam.getCurrentCamera();rp.moveInDirection(Vector3.right*(direction*.18f*ease),true);
            var aim=subject.getUnityPosition()+Vector3.up*subject.getCameraPivotHeight()-cam.getCameraUnityPosition();
            if(aim.sqrMagnitude>.000001f){var rotation=Quaternion.LookRotation(aim).eulerAngles;var pitch=Mathf.DeltaAngle(0,rotation.x);var yaw=rotation.y+direction*3;
                if(planting)c.setPivotAngles(pitch,yaw);else c.rotateXY(Mathf.Clamp(Mathf.DeltaAngle(-c.getCameraPitch(),pitch),-8*dt,8*dt),Mathf.Clamp(Mathf.DeltaAngle(c.getCameraHeading(),yaw),-12*dt,12*dt));}}
        else if(cam.CurrentMode==Mode.Follow&&(move=="orbit"||move=="push")){cam.getCurrentCamera().rotateXY(0,dt*ease*direction*(move=="push"?1.5f:3.5f));
            if(move=="push")((FollowCamera)cam.getCurrentCamera()).setWantedDistanceToPivot(baseDistance*Mathf.Lerp(1.55f,1.02f,Mathf.SmoothStep(0,1,t/8)));}
    }
    private bool Frame(long scene,CinemaLink.Shot shot,float now){var id=shot.Subject;var recipe=shot.Move;var s=source.CameraSubject(scene,id);var rp=RenderPosition.Instance;var cam=CameraManager.Instance;
        if(shot.Reason=="loss"&&(s is not ObjectBase survivor||survivor==null||survivor.IsDestroyed||survivor.IsDespawned))return Aftermath(scene,shot);
        if(s is ObjectBase actor&&actor!=null&&!actor.IsDestroyed&&!actor.IsDespawned)rp.switchToObject(actor,false,false,false);
        else if(s is Vehicle v&&v.Side.HasValue&&v.Class.HasValue){Globals._mainGameViewModel.Map.SelectedObject.Value=v;
            if(rp.getSelectedObject()==null||rp.getSelectedObject().GetMapVehicle(Globals._playerTaskforce)!=v)return false;}
        else return false;
        var actual=rp.getSelectedObject();if(actual==null||(s is ObjectBase own&&actual!=own))return false;
        subject=actual;target=id;cut=now;direction=shot.Direction<0?-1:1;move=recipe;baseDistance=Mathf.Max(actual.getDefaultCameraDistanceToTarget(),.002f);
        cam.setCurrentMode(Mode.Follow,true,false);cam.setDistanceToPivot(baseDistance*(recipe=="wide"?2.8f:recipe=="push"?1.55f:1.25f));cam.getCurrentCamera().setPivotAngles(recipe=="wide"?17:9,actual.getHeading()+direction*(recipe=="wide"?105:62));
        if(recipe=="pass")cam.setCurrentMode(Mode.Flyby,true,false);else if(recipe=="trail")cam.setCurrentMode(Mode.FollowBehind,true,false);
        // Let Follow render the new pose once before Free captures the pivot (especially for distant cuts).
        link.Report("shot",epoch,(s is Vehicle?"Identified contact":actual.Name.Value)+" · "+recipe,subject:id,reason:"applied",id:shot.Id,at:GameTime.missionElapsedTime);return true;
    }
    // The render subject may already have despawned on the hit frame. Establish its last player-plot location, not an arbitrary surviving unit.
    private bool Aftermath(long scene,CinemaLink.Shot shot){foreach(var snap in new[]{plot,previous}){
        if(snap==null||snap.SceneGeneration!=scene)continue;GeoPoint? fix=null;double height=0;string label=shot.Subject;
        foreach(var u in snap.OwnUnits)if(u.ActorId==shot.Subject){fix=u.Position;height=u.TacticalState?.HeightMetres??0;label=u.Identity?.DisplayName??label;break;}
        if(fix==null)foreach(var c in snap.Contacts)if(c.TrackId==shot.Subject&&c.Affiliation==ContactAffiliation.Hostile&&c.Details?.Identification==ContactIdentification.Identified&&c.LocationKind==ContactLocationKind.PositionEstimate){fix=c.PositionEstimate;height=(c.Details.ReportedHeightFeet??0)*.3048;label=c.Classification?.Label??label;break;}
        if(fix==null)continue;var point=new GeoPosition(fix.LatitudeDegrees,fix.LongitudeDegrees,Utils.heightInFeetToUnity((float)Math.Max(0,height)*3.28084f));
        var vantage=point.GeoOffsetByDistanceOnHeading(.3f,135);vantage.SetHeightUnity(point.y+Utils.heightInFeetToUnity(260));var rp=RenderPosition.Instance;var cam=CameraManager.Instance;
        rp.deselectObjectAndDetachCamera();cam.setCurrentMode(Mode.Free,true,false);rp.setGlobalPosition(vantage,false);lastFix=point;AimAtFix(cam,lastFix);
        subject=null;target=shot.Subject;move="aftermath";cut=Time.unscaledTime;link.Report("shot",epoch,label+" · last position",subject:target,reason:"last_position",id:shot.Id,at:GameTime.missionElapsedTime);return true;
    }return false;}
    private static void AimAtFix(CameraManager cam,GeoPosition point){var look=point.ToUnity()-cam.getCameraUnityPosition();if(look.sqrMagnitude<.000001f)return;var rot=Quaternion.LookRotation(look).eulerAngles;cam.getCurrentCamera().setPivotAngles(Mathf.DeltaAngle(0,rot.x),rot.y);}
    private static bool UsingCamera(Mode mode)=>Input.GetMouseButton(0)||Input.GetMouseButton(1)||Input.GetMouseButton(2)||Math.Abs(Input.mouseScrollDelta.y)>.01f||
        Input.GetKey(KeyCode.F1)||Input.GetKey(KeyCode.F2)||Input.GetKey(KeyCode.F3)||Input.GetKey(KeyCode.F4)||
        mode==Mode.Free&&(Input.GetKey(KeyCode.W)||Input.GetKey(KeyCode.S)||Input.GetKey(KeyCode.A)||Input.GetKey(KeyCode.D)||Input.GetKey(KeyCode.R)||Input.GetKey(KeyCode.F)||
            Input.GetKey(KeyCode.LeftArrow)||Input.GetKey(KeyCode.RightArrow)||Input.GetKey(KeyCode.UpArrow)||Input.GetKey(KeyCode.DownArrow)||Input.GetKey(KeyCode.Equals)||Input.GetKey(KeyCode.Minus));
    private void Release(bool restore){if(radioActive){radio.Reset();radioActive=false;}consumed=-1;ReleaseView(restore);}
    private void ReleaseView(bool restore){if(!held)return;held=false;cue=null;move="";
        if(restore&&CameraManager.InstanceExists(false)&&RenderPosition.InstanceExists(false)){var cam=CameraManager.Instance;var rp=RenderPosition.Instance;
            if(subject==null||rp.getSelectedObject()==subject){if(saved!=null&&!saved.IsDestroyed&&!saved.IsDespawned)rp.switchToObject(saved,false,false,false);else rp.deselectObjectAndDetachCamera();
                cam.setCurrentMode(savedMode,true,false);if(!savedAttached){rp.detachCameraFromTarget();rp.setGlobalPosition(savedPosition,false);}if(savedDistance>0)cam.setDistanceToPivot(savedDistance);cam.getCurrentCamera().setPivotAngles(savedPitch,savedYaw);}}
        subject=null;saved=null;}
}
