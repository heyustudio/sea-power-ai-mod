using System;
using System.Collections.Generic;
using SeaPower;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;
using UnityEngine;
using Mode=SeaPower.CameraManager.Mode;

namespace SeaPowerAi.PlayerBridge;

internal sealed class CinemaCamera
{
    private readonly CinemaLink link;private readonly NativePlayerObservationSource source;private readonly NativeBattlefieldTelemetry telemetry;private readonly CinemaCameraInput input=new CinemaCameraInput();
    private readonly CinemaNativeCues native;
    private int epoch=-1,consumed=-1,yielded=-1;private bool held;private ObjectBase? saved,subject,partner;private Mode savedMode;private bool savedAttached;
    private int acquired;private bool reportedLost;
    private GeoPosition savedPosition,lastFix;private float savedDistance,savedPitch,savedYaw,cut,baseDistance,nextCheck,minimumHold=10f;private int direction;private string move="",target="";
    private float passLead;
    private BattlefieldEvent? cue;
    private readonly Queue<(string Reason,string Subject,string Other,double At)> detail=new Queue<(string,string,string,double)>();
    private readonly Dictionary<string,float> recentDetail=new Dictionary<string,float>();
    private Dictionary<string,(bool Surface,bool Mast)> subs=new Dictionary<string,(bool,bool)>();
    public CinemaCamera(CinemaLink link,NativePlayerObservationSource source,NativeBattlefieldTelemetry telemetry){this.link=link;this.source=source;this.telemetry=telemetry;native=new CinemaNativeCues(source,this);}
    public bool AcceptsDetails=>held&&link.Latest?.On==true;
    public void Detail(string reason,string actor,string other=""){
        if(!AcceptsDetails||detail.Count>=16)return;var key=reason+":"+actor+":"+other;float now=Time.unscaledTime;
        bool repeated=recentDetail.TryGetValue(key,out float last)&&now-last<(reason=="refuel"?12:4);
        if(recentDetail.Count>=256)recentDetail.Clear();recentDetail[key]=now;if(!repeated)detail.Enqueue((reason,actor,other,GameTime.missionElapsedTime));
    }
    public void Observe(ObservationEnvelope snapshot){
        if(!AcceptsDetails){subs.Clear();return;}var next=new Dictionary<string,(bool,bool)>();
        try{foreach(var unit in snapshot.OwnUnits){if(unit.Kind!=UnitKind.Submarine||source.CameraSubject(snapshot.SceneGeneration,unit.ActorId) is not Submarine s||s==null||s.IsDestroyed)continue;
            bool surface=s.IsFullySurfaced&&unit.TacticalState?.HeightMetres is double h&&h>-10;
            bool mast=(s.isSnorkelMastOut()||s.isPeriscopeMastOut()||s.isRadarMastOut()||s.isESMMastOut())&&unit.TacticalState?.HeightMetres is double depth&&depth>-22;
            if(subs.TryGetValue(unit.ActorId,out var prior)){if(surface&&!prior.Surface)Detail("surface",unit.ActorId);else if(mast&&!prior.Mast&&!surface)Detail("mast",unit.ActorId);}next[unit.ActorId]=(surface,mast);
        }}catch(Exception e) when(!(e is OutOfMemoryException)){}subs=next;
    }
    private static int Rank(string kind)=>kind switch{"own_unit_destroyed"=>7,"own_unit_hit"=>6,"weapon_launched"=>5,"own_aircraft_took_off"=>4,"sonobuoy_deployed"=>3,"own_aircraft_landed"=>2,_=>0};
    // Called on the game thread. No native calls or selection from inside the event producer.
    public void Offer(BattlefieldEvent e){if(held&&Rank(e.Kind)>0&&(cue==null||Rank(cue.Kind)<Rank(e.Kind)))cue=e;}
    public void Stop(bool restore){try{Release(restore);input.Stop();}catch(Exception e) when(!(e is OutOfMemoryException)){}try{native.Stop();}catch(Exception e) when(!(e is OutOfMemoryException)){}link.Close();}
    public void Tick(long scene,BepInEx.Configuration.KeyboardShortcut shortcut){try{CinemaCameraInput.DirectorWrite=true;Update(scene,shortcut);}catch(Exception e) when(!(e is OutOfMemoryException)){
        yielded=epoch;Release(false);link.Report("shot",epoch,"Camera unavailable: "+e.GetType().Name);}finally{CinemaCameraInput.DirectorWrite=false;}}
    private void Update(long scene,BepInEx.Configuration.KeyboardShortcut shortcut){var state=link.Latest;
        if(state==null){Release(true);epoch=-1;return;}
        if(state.Epoch!=epoch){Release(true);epoch=state.Epoch;consumed=-1;yielded=-1;}
        if(shortcut.IsDown()){link.Report("toggle",epoch);if(held){Release(true);yielded=epoch;}return;}
        if(!state.On||yielded==epoch){Release(false);return;}
        var ui=Globals._mainGameViewModel;if(ui==null||!CameraManager.InstanceExists(false)||!RenderPosition.InstanceExists(false)){Release(false);return;}
        if(ui.RollingReplayActive)return;
        var cam=CameraManager.Instance;var rp=RenderPosition.Instance;
        if(cam.IsRenderingPaused||GameTime.IsPaused()){cue=null;detail.Clear();return;}
        var now=Time.unscaledTime;
        if(!held){if(state.Shot==null||state.Shot.Id==consumed)return;
            saved=rp.getSelectedObject();savedMode=cam.CurrentMode;savedAttached=rp.IsCameraAttachedToTarget;savedPosition=rp.CurrentGeoPosition;savedDistance=cam.getDistanceToPivot();savedPitch=-cam.getCurrentCamera().getCameraPitch();savedYaw=cam.getCameraHeading();input.Acquire();native.Start();held=true;cut=-100;}
        if(detail.Count>0){var d=detail.Dequeue();link.Report("detail",epoch,subject:d.Subject,reason:d.Reason,at:d.At,other:d.Other);}
        var ev=cue;cue=null;
        if(ev!=null){var id=ev.ActorId??ev.LauncherId;var reason=ev.Kind switch{"own_unit_destroyed"=>"loss","own_unit_hit"=>"impact","own_aircraft_took_off"=>"takeoff","own_aircraft_landed"=>"landing","sonobuoy_deployed"=>"buoy",_=>"launch"};
            if(id!=null)link.Report("beat",epoch,subject:id,reason:reason,sequence:ev.Sequence,at:ev.SimulationSeconds,other:ev.ShotId??"");}
        // Network/Unity stalls may compress host proposals into adjacent frames. Hold from the actual native cut.
        if(state.Shot is CinemaLink.Shot shot&&shot.Id!=consumed&&now-cut>=minimumHold){consumed=shot.Id;
            // The editor is the single cut authority; acknowledge only the view actually acquired.
            if(!Frame(scene,shot,now))link.Report("shot",epoch,"Subject unavailable",subject:shot.Subject,reason:"unavailable",id:shot.Id,at:GameTime.missionElapsedTime);}
        if(move=="aftermath"){if(now-cut<1&&cam.CurrentMode==Mode.Free)AimAtFix(cam,lastFix);return;}
        if(reportedLost)return;
        if(subject==null||subject.IsDestroyed||subject.IsDespawned||rp.getSelectedObject()!=subject){SubjectLost();return;}
        if(now>=nextCheck){nextCheck=now+.5f;
            if(target.StartsWith("track-",StringComparison.Ordinal)&&source.CameraSubject(scene,target)==null){rp.deselectObjectAndDetachCamera();SubjectLost();return;}
            if(target.StartsWith("shot-",StringComparison.Ordinal)&&telemetry.CinemaWeapon(target)==null){SubjectLost();return;}}
        var t=Mathf.Clamp(now-cut,0,18);var ease=Mathf.SmoothStep(0,1,t/1.4f)*(1-Mathf.SmoothStep(0,1,(t-14)/4));var dt=Mathf.Min(Time.unscaledDeltaTime,.06f);
        bool planting=move=="wide"&&cam.CurrentMode==Mode.Follow&&t>.12f;
        if(planting)cam.setCurrentMode(Mode.Free,true,false);
        if(move=="wide"&&cam.CurrentMode==Mode.Free){var c=cam.getCurrentCamera();rp.moveInDirection(Vector3.right*(direction*.18f*ease),true);
            var aim=subject.getUnityPosition()+Vector3.up*subject.getCameraPivotHeight()-cam.getCameraUnityPosition();
            if(aim.sqrMagnitude>.000001f){var rotation=Quaternion.LookRotation(aim).eulerAngles;var pitch=Mathf.DeltaAngle(0,rotation.x);var yaw=rotation.y+direction*3;
                if(planting)c.setPivotAngles(pitch,yaw);else c.rotateXY(Mathf.Clamp(Mathf.DeltaAngle(-c.getCameraPitch(),pitch),-8*dt,8*dt),Mathf.Clamp(Mathf.DeltaAngle(c.getCameraHeading(),yaw),-12*dt,12*dt));}}
        else if((move=="sail-by"||move=="fly-by")&&cam.CurrentMode==Mode.Free){
            // Pan from a planted camera, carrying a little lead room; the unit supplies most of the motion across frame.
            var origin=subject.getGeoPosition();var point=origin.GeoOffsetByDistanceOnHeading(passLead,Utils.UnityYawToTrueHeading(TravelYaw(subject),origin));
            Aim(cam,point.ToUnity()+Vector3.up*subject.getCameraPivotHeight(),dt,move=="fly-by"?38:14);
            if(move=="sail-by")rp.moveInDirection(Vector3.right*(direction*.09f*ease),true);
        }
        else if(move=="trail"&&cam.CurrentMode==Mode.Follow){
            var chase=CinemaFraming.Chase(t,direction);var heading=TravelYaw(subject);var c=cam.getCurrentCamera();
            c.rotateXY(Mathf.Clamp(Mathf.DeltaAngle(-c.getCameraPitch(),chase.Pitch),-6*dt,6*dt),Mathf.Clamp(Mathf.DeltaAngle(c.getCameraHeading(),heading+chase.Yaw),-15*dt,15*dt));
            ((FollowCamera)c).setWantedDistanceToPivot(baseDistance*chase.Distance);
        }
        else if(move=="pair"&&cam.CurrentMode==Mode.Follow&&partner!=null&&!partner.IsDestroyed&&!partner.IsDespawned){
            var delta=partner.getUnityPosition()-subject.getUnityPosition();if(delta.magnitude<baseDistance*12){var c=cam.getCurrentCamera();var aim=subject.getUnityPosition()+delta*.42f+Vector3.up*subject.getCameraPivotHeight()-cam.getCameraUnityPosition();
                if(aim.sqrMagnitude>.000001f){var angles=Quaternion.LookRotation(aim).eulerAngles;c.rotateXY(Mathf.Clamp(Mathf.DeltaAngle(-c.getCameraPitch(),Mathf.DeltaAngle(0,angles.x)),-5*dt,5*dt),Mathf.Clamp(Mathf.DeltaAngle(c.getCameraHeading(),angles.y),-8*dt,8*dt));}
                ((FollowCamera)c).setWantedDistanceToPivot(Mathf.Max(baseDistance*2.15f,1.9f*delta.magnitude));}
        }
        else if(cam.CurrentMode==Mode.Follow&&(move=="orbit"||move=="push"||move=="waterline")){cam.getCurrentCamera().rotateXY(0,dt*ease*direction*(move=="orbit"?3.5f:1.5f));
            if(move=="push")((FollowCamera)cam.getCurrentCamera()).setWantedDistanceToPivot(baseDistance*Mathf.Lerp(1.55f,1.02f,Mathf.SmoothStep(0,1,t/8)));}
    }
    private bool Frame(long scene,CinemaLink.Shot shot,float now){var id=shot.Subject;var recipe=shot.Move;var s=shot.Reason=="weapon-follow"?telemetry.CinemaWeapon(id):source.CameraSubject(scene,id);var rp=RenderPosition.Instance;var cam=CameraManager.Instance;
        if(shot.Reason=="loss"&&(s is not ObjectBase survivor||survivor==null||survivor.IsDestroyed||survivor.IsDespawned))return Aftermath(shot);
        if(s is ObjectBase actor&&actor!=null&&!actor.IsDestroyed&&!actor.IsDespawned)rp.switchToObject(actor,false,false,false);
        else if(s is Vehicle v&&v.Side.HasValue&&v.Class.HasValue){Globals._mainGameViewModel.Map.SelectedObject.Value=v;
            if(rp.getSelectedObject()==null||rp.getSelectedObject().GetMapVehicle(Globals._playerTaskforce)!=v)return false;}
        else return false;
        var actual=rp.getSelectedObject();if(actual==null||(s is ObjectBase own&&actual!=own))return false;
        subject=actual;partner=recipe=="pair"&&shot.Other is string other?source.CameraSubject(scene,other) as ObjectBase:null;target=id;acquired=shot.Id;reportedLost=false;cut=now;minimumHold=shot.Reason=="roster"?5f:10f;direction=shot.Direction<0?-1:1;move=recipe;baseDistance=Mathf.Max(actual.getDefaultCameraDistanceToTarget(),.002f);
        bool wantsPass=move=="sail-by"||move=="fly-by";
        if(!wantsPass||!PlantPass(cam,rp,actual,move=="fly-by")){
            if(wantsPass)move=move=="fly-by"?"trail":"wide";
            cam.setCurrentMode(Mode.Follow,true,false);
            var heading=TravelYaw(actual);
            if(move=="trail"){var chase=CinemaFraming.Chase(0,direction);cam.setDistanceToPivot(baseDistance*chase.Distance);cam.getCurrentCamera().setPivotAngles(chase.Pitch,heading+chase.Yaw);}
            else{cam.setDistanceToPivot(baseDistance*(move=="wide"?2.8f:move=="pair"?2.15f:move=="push"?1.55f:1.25f));
                cam.getCurrentCamera().setPivotAngles(move=="wide"?17:move=="waterline"?3:9,heading+direction*(move=="wide"?105:move=="pair"?90:62));}
            if(move=="pass")cam.setCurrentMode(Mode.Flyby,true,false);
        }
        // Let Follow render the new pose once before Free captures the pivot (especially for distant cuts).
        link.Report("shot",epoch,(s is Vehicle?"Identified contact":actual.Name.Value)+" · "+(move=="trail"?"rear-quarter chase":move),subject:id,reason:"applied",id:shot.Id,at:GameTime.missionElapsedTime);return true;
    }
    private bool PlantPass(CameraManager cam,RenderPosition rp,ObjectBase actor,bool air){
        if(!CinemaFraming.Pass(air,actor.getVelocityInKnots(),source.CurrentSimulationRate,direction,out var frame))return false;
        var point=actor.getGeoPosition();float heading=Utils.UnityYawToTrueHeading(TravelYaw(actor),point);
        var vantage=point.GeoOffsetByDistanceOnHeading(frame.Ahead,heading).GeoOffsetByDistanceOnHeading(Math.Abs(frame.Across),heading+(frame.Across<0?-90:90));
        if(vantage.IsInvalid())return false;
        // Same terrain query as stock FreeCamera, once when placing the camera. Never plant below the surface.
        float terrain=TerrainUtils.GetHeightAt(vantage,false,false,false);if(float.IsNaN(terrain)||float.IsInfinity(terrain))return false;
        float floor=Math.Max(0,terrain)+Utils.heightInFeetToUnity(air?150f:28f);
        float sideHeight=air?point.y-Utils.heightInFeetToUnity(65):point.y+Utils.heightInFeetToUnity(27);
        vantage.SetHeightUnity(Math.Max(floor,sideHeight));passLead=frame.LookAhead;
        cam.setCurrentMode(Mode.Free,true,true);rp.setGlobalPosition(vantage,true);
        AimAt(cam,point.GeoOffsetByDistanceOnHeading(passLead,heading).ToUnity()+Vector3.up*actor.getCameraPivotHeight());return true;
    }
    private static float TravelYaw(ObjectBase actor)=>actor.getHeading()+(actor.getVelocityInKnots()< -1?180:0);
    private static void Aim(CameraManager cam,Vector3 position,float dt,float yawSpeed){var look=position-cam.getCameraUnityPosition();if(look.sqrMagnitude<.000001f)return;
        var e=Quaternion.LookRotation(look).eulerAngles;var c=cam.getCurrentCamera();c.rotateXY(Mathf.Clamp(Mathf.DeltaAngle(-c.getCameraPitch(),Mathf.DeltaAngle(0,e.x)),-16*dt,16*dt),Mathf.Clamp(Mathf.DeltaAngle(c.getCameraHeading(),e.y),-yawSpeed*dt,yawSpeed*dt));}
    private static void AimAt(CameraManager cam,Vector3 position){var look=position-cam.getCameraUnityPosition();if(look.sqrMagnitude<.000001f)return;var rot=Quaternion.LookRotation(look).eulerAngles;cam.getCurrentCamera().setPivotAngles(Mathf.DeltaAngle(0,rot.x),rot.y);}
    // The render subject may already have despawned on the hit frame. Establish its last player-plot location, not an arbitrary surviving unit.
    private bool Aftermath(CinemaLink.Shot shot){var fix=shot.LossFix;
        if(fix==null||!(Math.Abs(fix.Lat)<=90&&Math.Abs(fix.Lon)<=180&&Math.Abs(fix.HeightM)<=100000))return false;
        var point=new GeoPosition(fix.Lat,fix.Lon,Utils.heightInFeetToUnity((float)Math.Max(0,fix.HeightM)*3.28084f));
        var vantage=point.GeoOffsetByDistanceOnHeading(.3f,135);vantage.SetHeightUnity(point.y+Utils.heightInFeetToUnity(260));var rp=RenderPosition.Instance;var cam=CameraManager.Instance;
        rp.deselectObjectAndDetachCamera();cam.setCurrentMode(Mode.Free,true,false);rp.setGlobalPosition(vantage,false);lastFix=point;AimAtFix(cam,lastFix);
        subject=null;target=shot.Subject;acquired=shot.Id;reportedLost=false;move="aftermath";cut=Time.unscaledTime;minimumHold=10f;link.Report("shot",epoch,fix.Label+" · last position",subject:target,reason:"last_position",id:shot.Id,at:GameTime.missionElapsedTime);return true;
    }
    private void SubjectLost(){
        if(acquired==0||reportedLost)return;
        reportedLost=true;subject=null;partner=null;move="";
        link.Report("shot",epoch,"Subject lost · reframing",subject:target,reason:"subject_lost",id:acquired,at:GameTime.missionElapsedTime);
    }
    private static void AimAtFix(CameraManager cam,GeoPosition point)=>AimAt(cam,point.ToUnity());
    private void Release(bool restore){input.Release();consumed=-1;acquired=0;reportedLost=false;if(!held)return;held=false;cue=null;detail.Clear();recentDetail.Clear();subs.Clear();partner=null;move="";
        if(restore&&CameraManager.InstanceExists(false)&&RenderPosition.InstanceExists(false)){var cam=CameraManager.Instance;var rp=RenderPosition.Instance;
            if(saved!=null&&!saved.IsDestroyed&&!saved.IsDespawned)rp.switchToObject(saved,false,false,false);else rp.deselectObjectAndDetachCamera();
            cam.setCurrentMode(savedMode,true,false);if(!savedAttached){rp.detachCameraFromTarget();rp.setGlobalPosition(savedPosition,false);}if(savedDistance>0)cam.setDistanceToPivot(savedDistance);cam.getCurrentCamera().setPivotAngles(savedPitch,savedYaw);}
        subject=null;saved=null;}
}
