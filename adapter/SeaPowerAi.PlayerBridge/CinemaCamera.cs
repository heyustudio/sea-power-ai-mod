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
    private readonly CinemaLink link;private readonly NativePlayerObservationSource source;private readonly NativeBattlefieldTelemetry telemetry;private readonly CinemaCameraInput input;
    private readonly CinemaNativeCues native;
    private int epoch=-1,consumed=-1,yielded=-1;private bool held;private ObjectBase? saved,subject,partner;private Mode savedMode;private bool savedAttached;
    private int acquired;private bool reportedLost;
    private GeoPosition savedPosition,lastFix;private float savedDistance,savedPitch,savedYaw,cut,baseDistance,nextCheck;private const float MinimumHold=5f;private int direction;private string move="",target="";
    private Vector3 deckEye;private bool lockShot,lockEnded;
    private readonly Dictionary<string,(ObjectBase Host,Vector3 Local,float At)> departureEyes=new Dictionary<string,(ObjectBase,Vector3,float)>();
    private readonly CinemaLens lens=new CinemaLens();private float passLead,passSeconds,shotTime,hullMetres,platformScale,panLength,cutHeading;
    private readonly CinemaPan pan=new CinemaPan();
    private readonly CinemaMissileTail<Missile> missileTail=new CinemaMissileTail<Missile>();private GeoPosition tailEye,tailFix;
    private CinemaLink.Keys keys=new CinemaLink.Keys();private float motionClock;
    private CameraManager? framingOwner;private bool savedSmooth,savedLock;
    private BattlefieldEvent? cue;
    private readonly Queue<(string Reason,string Subject,string Other,double At,float Wall)> detail=new Queue<(string,string,string,double,float)>();
    private readonly Dictionary<string,float> recentDetail=new Dictionary<string,float>();
    private Dictionary<string,(bool Surface,bool Mast)> subs=new Dictionary<string,(bool,bool)>();
    public CinemaCamera(CinemaLink link,NativePlayerObservationSource source,NativeBattlefieldTelemetry telemetry){this.link=link;this.source=source;this.telemetry=telemetry;native=new CinemaNativeCues(source,this);input=new CinemaCameraInput(()=>Release(true),lens,TrackDeck);}
    public bool AcceptsDetails=>held&&link.Latest?.On==true;
    public void MissileEnding(Missile missile){
        if(framingOwner==null||!ReferenceEquals(subject,missile)||move!="weapon-chase"||missileTail.Active)return;
        var fix=missile.getGeoPosition();var eye=Utils.worldPositionFromUnityToLongLat(framingOwner.getCameraUnityPosition(),Globals._currentCenterTile);
        if(fix.IsInvalid()||eye.IsInvalid()||!missileTail.Start(missile))return;
        tailEye=eye;tailFix=fix;
    }
    public void Departure(string id,Aircraft plane,ObjectBase host,string hostId){
        if(!AcceptsDetails)return;if(departureEyes.Count>=64)departureEyes.Clear();
        if(TryDepartureEye(plane,host,out var eye))departureEyes[id]=(host,host.transform.InverseTransformPoint(eye),Time.unscaledTime);
        Detail("roll",id,hostId);
    }
    public void Detail(string reason,string actor,string other=""){
        if(!AcceptsDetails||detail.Count>=16)return;var key=reason+":"+actor+":"+other;float now=Time.unscaledTime;
        bool repeated=recentDetail.TryGetValue(key,out float last)&&now-last<(reason=="gunfire"?.75f:reason=="refuel"?12:4);
        if(recentDetail.Count>=256)recentDetail.Clear();recentDetail[key]=now;if(!repeated)detail.Enqueue((reason,actor,other,GameTime.missionElapsedTime,now));
    }
    public void Observe(ObservationEnvelope snapshot){
        if(!AcceptsDetails){subs.Clear();return;}var next=new Dictionary<string,(bool,bool)>();
        try{foreach(var unit in snapshot.OwnUnits){if(unit.Kind!=UnitKind.Submarine||source.CameraSubject(snapshot.SceneGeneration,unit.ActorId) is not Submarine s||s==null||s.IsDestroyed)continue;
            bool surface=s.IsFullySurfaced&&unit.TacticalState?.HeightMetres is double h&&h>-10;
            bool mast=(s.isSnorkelMastOut()||s.isPeriscopeMastOut()||s.isRadarMastOut()||s.isESMMastOut())&&unit.TacticalState?.HeightMetres is double depth&&depth>-22;
            if(subs.TryGetValue(unit.ActorId,out var prior)){if(surface&&!prior.Surface)Detail("surface",unit.ActorId);else if(mast&&!prior.Mast&&!surface)Detail("mast",unit.ActorId);}next[unit.ActorId]=(surface,mast);
        }}catch(Exception e) when(!(e is OutOfMemoryException)){}subs=next;
    }
    private static int Rank(string kind)=>kind switch{"own_unit_destroyed"=>7,"weapon_launched"=>5,"own_aircraft_took_off"=>4,"sonobuoy_deployed"=>3,"own_aircraft_landed"=>2,_=>0};
    // Called on the game thread. No native calls or selection from inside the event producer.
    public void Offer(BattlefieldEvent e){if(held&&Rank(e.Kind)>0&&(cue==null||Rank(cue.Kind)<Rank(e.Kind)))cue=e;}
    public void Stop(bool restore){try{Release(restore);input.Stop();}catch(Exception e) when(!(e is OutOfMemoryException)){}try{native.Stop();}catch(Exception e) when(!(e is OutOfMemoryException)){}link.Close();}
    public void Tick(long scene,BepInEx.Configuration.KeyboardShortcut shortcut){try{CinemaCameraInput.DirectorWrite=true;pan.Restore();Update(scene,shortcut);}catch(Exception e) when(!(e is OutOfMemoryException)){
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
        if(!held){if(state.Shot==null||state.Shot.Id==consumed||cam.IsOpticalViewActive)return;
            saved=rp.getSelectedObject();savedMode=cam.CurrentMode;savedAttached=rp.IsCameraAttachedToTarget;savedPosition=rp.CurrentGeoPosition;savedDistance=cam.getDistanceToPivot();savedPitch=-cam.getCurrentCamera().getCameraPitch();savedYaw=cam.getCameraHeading();
            framingOwner=cam;savedSmooth=cam.FollowCamSmoothRotate;savedLock=cam.FollowCamRotationLock;lens.Capture(cam);input.Acquire();held=true;pan.Acquire(cam);native.ResetLocks();native.Start();cut=-100;
            // Our pivots already follow the subject's yaw. Don't add the player's smoothed roll/yaw a second time.
            if(savedSmooth)cam.SetFollowCamSmoothRotation(false);}
        native.PublishLocks(link,epoch,now);
        while(detail.Count>0){var d=detail.Dequeue();if(now-d.Wall<=2)link.Report("detail",epoch,subject:d.Subject,reason:d.Reason,at:d.At,other:d.Other);}
        var ev=cue;cue=null;
        if(ev!=null){var id=ev.ActorId??ev.LauncherId;var reason=ev.Kind switch{"own_unit_destroyed"=>"loss","own_aircraft_took_off"=>"takeoff","own_aircraft_landed"=>"landing","sonobuoy_deployed"=>"buoy",_=>"launch"};
            if(id!=null)link.Report("beat",epoch,subject:id,reason:reason,sequence:ev.Sequence,at:ev.SimulationSeconds,other:ev.ShotId??ev.DeckActorId??"");}
        // No target or impact result is needed. Keep the eye in world space while particles animate,
        // even when lock loss, an empty snapshot or another cue has already queued the next shot.
        if(missileTail.Active){
            if(missileTail.NeedsFreeCamera){rp.deselectObjectAndDetachCamera();rp.setGlobalPosition(tailEye,true);AimAtFix(cam,tailFix);missileTail.Planted(now);
                // Let the editor prepare a replacement; gate its application here, without network latency in the timer.
                SubjectLost();}
            if(missileTail.Holding(now))return;
            missileTail.Follow(null);lockEnded=true;
        }
        // Network/Unity stalls may compress host proposals into adjacent frames. Hold from the actual native cut.
        bool emptyLock=lockShot&&(subject==null||subject.IsDestroyed||subject.IsDespawned||reportedLost);
        if(lockShot&&!lockEnded&&(emptyLock||subject is not WeaponBase followed||!CinemaNativeCues.Locked(followed)))lockEnded=true;
        bool keepLock=lockShot&&!lockEnded;
        if(!keepLock&&state.Shot is CinemaLink.Shot shot&&shot.Id!=consumed&&(emptyLock||now-cut>=MinimumHold)){consumed=shot.Id;
            // The editor is the single cut authority; acknowledge only the view actually acquired.
            if(!Frame(scene,shot,now))link.Report("shot",epoch,"Subject unavailable",subject:shot.Subject,reason:"unavailable",id:shot.Id,at:GameTime.missionElapsedTime);}
        var t=shotTime;shotTime=CinemaFraming.MotionTime(t+Time.unscaledDeltaTime);
        float motionT=motionClock;motionClock=CinemaFraming.MotionTime(motionClock+Time.unscaledDeltaTime*keys.Pace);
        pan.Set(default,Vector3.zero);
        if(move=="aftermath"){lens.Apply(cam,t);if(t<1&&cam.CurrentMode==Mode.Free)AimAtFix(cam,lastFix);return;}
        if(reportedLost)return;
        if(subject==null||subject.IsDestroyed||subject.IsDespawned||rp.getSelectedObject()!=subject){SubjectLost();return;}
        if(now>=nextCheck){nextCheck=now+.5f;
            if(target.StartsWith("track-",StringComparison.Ordinal)&&source.CameraSubject(scene,target)==null){rp.deselectObjectAndDetachCamera();SubjectLost();return;}
            if(target.StartsWith("shot-",StringComparison.Ordinal)&&telemetry.CinemaWeapon(target)==null){lockEnded=true;SubjectLost();return;}
            if(move=="underside"&&!CanShootUnder(subject,motionT,cam.getDistanceToPivot())){
                move=ElevationFallback(subject);BeginFollow(cam,subject);lens.Cut(move);shotTime=motionClock=motionT=t=0;
                link.Report("shot",epoch,"Underside clearance · "+move,subject:target,reason:"reframed",id:acquired,at:GameTime.missionElapsedTime,actualMove:move);
            }}
        lens.Apply(cam,t);var ease=Mathf.SmoothStep(0,1,t/1.4f)*(1-Mathf.SmoothStep(0,1,(t-14)/4));var dt=Mathf.Min(Time.unscaledDeltaTime,.1f);
        bool planting=move=="wide"&&cam.CurrentMode==Mode.Follow&&t>.12f;
        if(planting)cam.setCurrentMode(Mode.Free,true,false);
        if(move=="wide"&&cam.CurrentMode==Mode.Free){var c=cam.getCurrentCamera();rp.moveInDirection(Vector3.right*(direction*.18f*ease),true);
            var aim=subject.getUnityPosition()+Vector3.up*subject.getCameraPivotHeight()-cam.getCameraUnityPosition();
            if(aim.sqrMagnitude>.000001f){var rotation=Quaternion.LookRotation(aim).eulerAngles;var pitch=Mathf.DeltaAngle(0,rotation.x);var yaw=rotation.y+direction*3;
                if(planting)c.setPivotAngles(pitch,yaw);else c.rotateXY(Mathf.Clamp(Mathf.DeltaAngle(-c.getCameraPitch(),pitch),-8*dt,8*dt),Mathf.Clamp(Mathf.DeltaAngle(c.getCameraHeading(),yaw),-12*dt,12*dt));}}
        else if(IsShipDetail(move)&&cam.CurrentMode==Mode.Free){
            var look=DetailAim(subject,t);var delta=subject.getUnityPosition()-cam.getCameraUnityPosition();delta.y=0;
            if(delta.sqrMagnitude<Mathf.Pow(Utils.heightInMeterToUnity(hullMetres*CinemaFraming.DetailClearance),2)){
                move="bow";cam.setCurrentMode(Mode.Follow,true,false);SetTracking(cam,subject,0);lens.Cut(move);shotTime=motionClock=motionT=0;
                link.Report("shot",epoch,"Bow · close camera clearance",subject:target,reason:"reframed",id:acquired,at:GameTime.missionElapsedTime,actualMove:move);
            }else Aim(cam,look,dt,32,default);
        }
        else if((move=="sail-by"||move=="fly-by")&&cam.CurrentMode==Mode.Free){
            // Pan from a planted camera, carrying a little lead room; the unit supplies most of the motion across frame.
            var origin=subject.getGeoPosition();var point=origin.GeoOffsetByDistanceOnHeading(passLead,Utils.UnityYawToTrueHeading(TravelYaw(subject),origin));
            var shake=(Pitch:0f,Yaw:0f);
            if(move=="fly-by"&&OptionsManager.Instance.CameraShakeEnabled){var range=(subject.getUnityPosition()-cam.getCameraUnityPosition()).magnitude;
                shake=CinemaFraming.FlybyShake(Utils.unityHeightToNauticalMiles(range),Math.Abs(subject.getVelocityInKnots()),t,lens.ShakeGain);}
            Aim(cam,point.ToUnity()+Vector3.up*subject.getCameraPivotHeight(),dt,move=="fly-by"?CinemaFraming.AirPanSpeed:14,shake,move=="fly-by");
            if(move=="sail-by")rp.moveInDirection(Vector3.right*(direction*.09f*ease),true);
        }
        else if(move=="departure-right"&&cam.CurrentMode==Mode.Free){
            // A runway is planted. The moving carrier's eye and pan are sampled together in camera late update.
            if(partner is not Vessel)Aim(cam,subject.getUnityPosition()+Vector3.up*subject.getCameraPivotHeight(),dt,35,default);
        }
        else if(IsTracking(move)&&cam.CurrentMode==Mode.Follow){
            var pose=FollowingPose(motionT);var heading=TrackingBearing(subject);var c=cam.getCurrentCamera();
            c.rotateXY(CinemaFraming.PanStep(Mathf.DeltaAngle(-c.getCameraPitch(),pose.Pitch),dt,.25f,6),CinemaFraming.PanStep(Mathf.DeltaAngle(c.getCameraHeading(),heading+pose.Yaw),dt,.22f,24));
            ((FollowCamera)c).setWantedDistanceToPivot(TrackingDistance(subject,pose.Distance));
        }
        var offset=CinemaFraming.ScreenPan(move,motionT,direction,keys.Path);
        offset.X*=offset.X<0?keys.Left:keys.Right;offset.Along*=offset.Along<0?keys.Left:keys.Right;offset.Y*=keys.Headroom;
        if(lockShot&&OptionsManager.Instance.CameraShakeEnabled){var shake=CinemaFraming.LockBuffet(move,t);offset.X+=shake.X;offset.Y+=shake.Y;}
        var limit=CinemaFraming.CantLimit(move);offset.Cant=Mathf.Clamp(offset.Cant*keys.Cant,-limit,limit);
        var rangeToSubject=Vector3.Distance(subject.getUnityPosition()+Vector3.up*subject.getCameraPivotHeight(),cam.getCameraUnityPosition());
        var forward=CinemaFraming.HoldsBearing(move)?Quaternion.Euler(0,cutHeading,0)*Vector3.forward:subject.transform.forward;
        pan.Set(offset,offset.Along==0?Vector3.zero:forward*(panLength/Mathf.Max(.001f,rangeToSubject)));
    }
    private static bool DeckView(string recipe)=>recipe is "departure-right" or "landing-deck";
    private void TrackDeck(CameraManager cam){
        if(!DeckView(move)||!held||reportedLost||cam!=framingOwner||cam.CurrentMode!=Mode.Free)return;
        bool prior=CinemaCameraInput.DirectorWrite;
        try{
            if(cam.IsRenderingPaused||GameTime.IsPaused()||Globals._mainGameViewModel?.RollingReplayActive!=false||link.Latest?.On!=true)return;
            if(subject==null||subject.IsDestroyed||subject.IsDespawned||partner is not Vessel||partner==null||partner.IsDestroyed||partner.IsDespawned)return;
            var rp=RenderPosition.Instance;if(rp.getSelectedObject()!=subject)return;
            CinemaCameraInput.DirectorWrite=true;
            var eye=partner.transform.TransformPoint(deckEye);
            // Keep native geographic bookkeeping for origin relocation, but place the render pivot
            // at the exact deck point. This mirrors the X/Z correction in stock RenderPosition.OnUpdate's pivot branch.
            rp.setGlobalPosition(Utils.worldPositionFromUnityToLongLat(eye,Globals._currentCenterTile),false);
            rp.getTransform().position=eye;cam.updatePosition(eye);
            var look=subject.getUnityPosition()+Vector3.up*subject.getCameraPivotHeight();
            if(move=="landing-deck")AimAt(cam,look);else Aim(cam,look,Mathf.Min(Time.unscaledDeltaTime,.1f),35,default);
        }catch(Exception e) when(!(e is OutOfMemoryException)){yielded=epoch;Release(true);link.Report("shot",epoch,"Deck camera unavailable: "+e.GetType().Name);}
        finally{CinemaCameraInput.DirectorWrite=prior;}
    }
    private static bool IsTracking(string recipe)=>CinemaFraming.IsFollowComposition(recipe);
    private static bool IsShipDetail(string recipe)=>recipe is "hull-close" or "deck-rake";
    private float TrackingDistance(ObjectBase actor,float multiplier){
        if(move=="pair"&&partner!=null&&!partner.IsDestroyed&&!partner.IsDespawned){var span=(partner.getUnityPosition()-actor.getUnityPosition()).magnitude;
            return CinemaFraming.PairDistance(baseDistance,span,multiplier);}
        return (CinemaFraming.IsStablePlatform(move)?platformScale:baseDistance)*multiplier;}
    private (float Yaw,float Pitch,float Distance) FollowingPose(float t){var pose=CinemaFraming.Tracking(move,t,direction,keys.Path);pose.Pitch+=keys.Lift;pose.Distance*=keys.Range;
        if(lockShot&&subject!=null)pose.Pitch=CinemaFraming.WeaponPitch(pose.Pitch,Mathf.Asin(Mathf.Clamp(subject.transform.forward.y,-1,1))*Mathf.Rad2Deg);return pose;}
    private float TrackingBearing(ObjectBase actor)=>CinemaFraming.Bearing(move,cutHeading,TravelYaw(actor));
    private void SetTracking(CameraManager cam,ObjectBase actor,float t){var pose=FollowingPose(t);
        cam.setDistanceToPivot(TrackingDistance(actor,pose.Distance));cam.getCurrentCamera().setPivotAngles(pose.Pitch,TrackingBearing(actor)+pose.Yaw);}
    private static string ElevationFallback(ObjectBase actor)=>actor is Aircraft?"tracking":actor is Vessel&&actor is not Submarine?"bow":"orbit";
    private bool CanShootUnder(ObjectBase actor,float t,float distance){
        bool sub=actor is Submarine;if(!sub&&!(actor is Aircraft plane&&plane._isInFlight))return false;
        var pose=FollowingPose(t);var centre=actor.getUnityPosition();
        var eye=centre+Vector3.up*actor.getCameraPivotHeight()-Quaternion.Euler(pose.Pitch,TrackingBearing(actor)+pose.Yaw,0)*Vector3.forward*distance;
        var geo=Utils.worldPositionFromUnityToLongLat(eye,Globals._currentCenterTile);if(geo.IsInvalid())return false;
        var floor=TerrainUtils.GetHeightAt(geo,false,false,false); // native missing-terrain sentinel, in Unity units
        return floor!=-10000f&&CinemaFraming.UnderClear(sub,Utils.unityHeightToMeter(centre.y),Utils.unityHeightToMeter(eye.y),Utils.unityHeightToMeter(floor));
    }
    private void BeginFollow(CameraManager cam,ObjectBase actor){
        cam.setCurrentMode(Mode.Follow,true,false);
        if(CinemaFraming.IsStablePlatform(move)){
            bool suitable=move=="bow-escort"?actor is Vessel&&actor is not Submarine:actor is Aircraft plane&&plane._isInFlight;
            if(!suitable)move=ElevationFallback(actor);
            else platformScale=panLength;
        }
        if(move=="overhead"&&!(actor is Aircraft||actor is Vessel&&actor is not Submarine))move=ElevationFallback(actor);
        if(move=="underside"){
            cam.setDistanceToPivot(baseDistance*FollowingPose(0).Distance);
            if(!CanShootUnder(actor,0,cam.getDistanceToPivot()))move=ElevationFallback(actor);
        }
        if(IsTracking(move))SetTracking(cam,actor,0);
        else{cam.setDistanceToPivot(baseDistance*(move=="wide"?2.8f:1.25f));
            cam.getCurrentCamera().setPivotAngles(move=="wide"?17:9,TravelYaw(actor)+direction*(move=="wide"?105:62));}
        if(move=="pass")cam.setCurrentMode(Mode.Flyby,true,false);
    }
    private bool Frame(long scene,CinemaLink.Shot shot,float now){var id=shot.Subject;var recipe=shot.Move;bool locked=shot.Reason=="weapon-lock";var s=locked||shot.Reason=="weapon-follow"?telemetry.CinemaWeapon(id):source.CameraSubject(scene,id);var rp=RenderPosition.Instance;var cam=CameraManager.Instance;
        if(locked&&(s is not WeaponBase w||w==null||!CinemaNativeCues.Locked(w)||source.CinemaActorId(w._launchPlatform)!=shot.Other))return false;
        if(shot.Reason=="loss"&&(s is not ObjectBase survivor||survivor==null||survivor.IsDestroyed||survivor.IsDespawned))return Aftermath(shot);
        if(s is ObjectBase actor&&actor!=null&&!actor.IsDestroyed&&!actor.IsDespawned)rp.switchToObject(actor,false,false,false);
        else if(s is Vehicle v&&v.Side.HasValue&&v.Class.HasValue){Globals._mainGameViewModel.Map.SelectedObject.Value=v;
            if(rp.getSelectedObject()==null||rp.getSelectedObject().GetMapVehicle(Globals._playerTaskforce)!=v)return false;}
        else return false;
        var actual=rp.getSelectedObject();if(actual==null||(s is ObjectBase own&&actual!=own))return false;
        subject=actual;partner=(recipe=="pair"||DeckView(recipe))&&shot.Other is string other?source.CameraSubject(scene,other) as ObjectBase:null;target=id;acquired=shot.Id;reportedLost=false;cut=now;lockShot=locked;lockEnded=false;direction=recipe=="approach-left"?1:recipe=="departure-right"?-1:shot.Direction<0?-1:1;move=recipe;baseDistance=Mathf.Max(actual.getDefaultCameraDistanceToTarget(),.002f);
        cutHeading=TravelYaw(actual);var length=actual._obp?._length??0;panLength=length>0&&length<=550?Utils.heightInMeterToUnity(length):baseDistance;
        keys=shot.Motion is {Valid:true} k?k:new CinemaLink.Keys{Path=shot.Id&3};motionClock=0;
        bool wantsPass=move=="sail-by"||move=="fly-by";
        bool wantsDetail=IsShipDetail(move);
        if(!(wantsPass&&PlantPass(cam,rp,actual,move=="fly-by")||wantsDetail&&PlantDetail(cam,rp,actual)||DeckView(move)&&PlantDeck(cam,rp,actual))){
            if(wantsPass)move=move=="fly-by"?"trail":"wide";
            if(wantsDetail)move="bow";
            if(move=="landing-deck"){move="approach-left";direction=1;}
            if(move=="departure-right"||move=="approach-left"&&actual is not Aircraft)move="tracking";
            BeginFollow(cam,actual);
        }
        missileTail.Follow(move=="weapon-chase"?actual as Missile:null);shotTime=0;lens.Cut(move,passSeconds);
        link.Report("shot",epoch,(s is Vehicle?"Identified contact":actual.Name.Value)+" · "+(move=="trail"?"rear-quarter chase":move),subject:id,reason:"applied",id:shot.Id,at:GameTime.missionElapsedTime,actualMove:move);return true;
    }
    private static bool TryDepartureEye(ObjectBase actor,ObjectBase? host,out Vector3 eye){
        float metres=actor._obp?._length??0;var length=metres>0&&metres<150?Utils.heightInMeterToUnity(metres):Mathf.Max(.01f,actor.getDefaultCameraDistanceToTarget());
        var axis=Quaternion.Euler(0,actor.getHeading(),0);eye=actor.getUnityPosition()+axis*((-CinemaFraming.DepartureAft*Vector3.forward+CinemaFraming.DepartureRight*Vector3.right+CinemaFraming.DepartureUp*Vector3.up)*length);
        if(host is Vessel&&host is not Submarine&&host._obp?._length is float hull&&hull>50&&hull<550){
            var h=Utils.heightInMeterToUnity(hull);var centre=host.getUnityPosition();var along=Vector3.Dot(actor.getUnityPosition()-centre,axis*Vector3.forward);
            eye=centre+axis*(Vector3.forward*Mathf.Min(-.12f*h,along-2*length)+Vector3.right*.12f*h)+Vector3.up*Mathf.Max(host.getCameraPivotHeight(),.11f*h);}
        var geo=Utils.worldPositionFromUnityToLongLat(eye,Globals._currentCenterTile);if(geo.IsInvalid())return false;
        var floor=TerrainUtils.GetHeightAt(geo,false,false,false);if(float.IsNaN(floor)||float.IsInfinity(floor))return false;
        eye.y=Math.Max(eye.y,Math.Max(0,floor)+Utils.heightInMeterToUnity(6));return true;
    }
    private bool PlantDeck(CameraManager cam,RenderPosition rp,ObjectBase actor){
        if(actor is not Aircraft)return false;Vector3 eye;
        if(move=="landing-deck"){
            if(partner is not Vessel||partner is Submarine||partner==null||partner.IsDestroyed||partner.IsDespawned||partner._obp?._length is not float hull||!(hull>50&&hull<550))return false;
            var h=Utils.heightInMeterToUnity(hull);var axis=Quaternion.Euler(0,partner.getHeading(),0);
            eye=partner.getUnityPosition()+axis*(Vector3.forward*.10f+Vector3.right*.10f)*h+Vector3.up*Math.Max(partner.getCameraPivotHeight(),.11f*h);
        }else if(partner!=null&&departureEyes.TryGetValue(target,out var stored)&&stored.Host==partner&&Time.unscaledTime-stored.At<90)eye=partner.transform.TransformPoint(stored.Local);
        else if(!TryDepartureEye(actor,partner,out eye))return false;
        departureEyes.Remove(target);if(partner!=null)deckEye=partner.transform.InverseTransformPoint(eye);
        var geo=Utils.worldPositionFromUnityToLongLat(eye,Globals._currentCenterTile);if(geo.IsInvalid())return false;
        cam.setCurrentMode(Mode.Free,true,true);rp.setGlobalPosition(geo,true);AimAt(cam,actor.getUnityPosition());return true;
    }
    private Vector3 DetailAim(ObjectBase actor,float t){var frame=CinemaFraming.ShipDetail(move=="deck-rake",t,direction);
        var forward=Quaternion.Euler(0,actor.getHeading(),0)*Vector3.forward;
        return actor.getUnityPosition()+Utils.heightInMeterToUnity(hullMetres)*(frame.LookAhead*forward+frame.LookHeight*Vector3.up);}
    private bool PlantDetail(CameraManager cam,RenderPosition rp,ObjectBase actor){
        if(actor is not Vessel||actor is Submarine||actor._obp==null)return false;
        hullMetres=actor._obp._length;if(!CinemaFraming.CanPlantDetail(hullMetres,(float)(actor.getVelocityInKnots()*source.CurrentSimulationRate)))return false;
        var frame=CinemaFraming.ShipDetail(move=="deck-rake",0,direction);var point=actor.getGeoPosition();var heading=Utils.UnityYawToTrueHeading(actor.getHeading(),point);
        var nm=hullMetres/1852;var vantage=point.GeoOffsetByDistanceOnHeading(frame.Ahead*nm,heading).GeoOffsetByDistanceOnHeading(Math.Abs(frame.Across)*nm,heading+(frame.Across<0?-90:90));
        if(vantage.IsInvalid())return false;var terrain=TerrainUtils.GetHeightAt(vantage,false,false,false);
        if(float.IsNaN(terrain)||float.IsInfinity(terrain)||terrain>point.y+Utils.heightInMeterToUnity(hullMetres*.2f))return false;
        vantage.SetHeightUnity(Math.Max(Math.Max(0,terrain)+Utils.heightInMeterToUnity(4),point.y+Utils.heightInMeterToUnity(frame.Height*hullMetres)));
        cam.setCurrentMode(Mode.Free,true,true);rp.setGlobalPosition(vantage,true);AimAt(cam,DetailAim(actor,0));return true;
    }
    private bool PlantPass(CameraManager cam,RenderPosition rp,ObjectBase actor,bool air){
        float knots=actor.getVelocityInKnots();double rate=source.CurrentSimulationRate;
        if(!CinemaFraming.Pass(air,knots,rate,-direction,out var frame,air?actor._obp?._length??0:0))return false;
        var point=actor.getGeoPosition();float heading=Utils.UnityYawToTrueHeading(TravelYaw(actor),point);
        var vantage=point.GeoOffsetByDistanceOnHeading(frame.Ahead,heading).GeoOffsetByDistanceOnHeading(Math.Abs(frame.Across),heading+(frame.Across<0?-90:90));
        if(vantage.IsInvalid())return false;
        // Same terrain query as stock FreeCamera, once when placing the camera. Never plant below the surface.
        float terrain=TerrainUtils.GetHeightAt(vantage,false,false,false);if(float.IsNaN(terrain)||float.IsInfinity(terrain))return false;
        float floor=Math.Max(0,terrain)+Utils.heightInFeetToUnity(air?150f:28f);
        float sideHeight=air?point.y-Utils.heightInFeetToUnity(65):point.y+Utils.heightInFeetToUnity(27);
        vantage.SetHeightUnity(Math.Max(floor,sideHeight));passLead=frame.LookAhead;passSeconds=(float)(3600*frame.Ahead/(Math.Abs(knots)*rate));
        cam.setCurrentMode(Mode.Free,true,true);rp.setGlobalPosition(vantage,true);
        AimAt(cam,point.GeoOffsetByDistanceOnHeading(passLead,heading).ToUnity()+Vector3.up*actor.getCameraPivotHeight());return true;
    }
    private static float TravelYaw(ObjectBase actor)=>actor.getHeading()+(actor.getVelocityInKnots()< -1?180:0);
    private static void Aim(CameraManager cam,Vector3 position,float dt,float yawSpeed,(float Pitch,float Yaw) shake,bool telephoto=false){var look=position-cam.getCameraUnityPosition();if(look.sqrMagnitude<.000001f)return;
        var e=Quaternion.LookRotation(look).eulerAngles;var c=cam.getCurrentCamera();float response=telephoto?CinemaFraming.AirPanResponse:yawSpeed>20?.09f:.28f;
        c.rotateXY(CinemaFraming.PanStep(Mathf.DeltaAngle(-c.getCameraPitch(),e.x+shake.Pitch),dt,response,telephoto?CinemaFraming.AirPitchSpeed:16),CinemaFraming.PanStep(Mathf.DeltaAngle(c.getCameraHeading(),e.y+shake.Yaw),dt,response,yawSpeed));}
    private static void AimAt(CameraManager cam,Vector3 position){var look=position-cam.getCameraUnityPosition();if(look.sqrMagnitude<.000001f)return;var rot=Quaternion.LookRotation(look).eulerAngles;cam.getCurrentCamera().setPivotAngles(Mathf.DeltaAngle(0,rot.x),rot.y);}
    // The render subject may already have despawned on the hit frame. Establish its last player-plot location, not an arbitrary surviving unit.
    private bool Aftermath(CinemaLink.Shot shot){var fix=shot.LossFix;
        if(fix==null||!(Math.Abs(fix.Lat)<=90&&Math.Abs(fix.Lon)<=180&&Math.Abs(fix.HeightM)<=100000))return false;
        var point=new GeoPosition(fix.Lat,fix.Lon,Utils.heightInFeetToUnity((float)Math.Max(0,fix.HeightM)*3.28084f));
        var vantage=point.GeoOffsetByDistanceOnHeading(.3f,135);vantage.SetHeightUnity(point.y+Utils.heightInFeetToUnity(260));var rp=RenderPosition.Instance;var cam=CameraManager.Instance;
        rp.deselectObjectAndDetachCamera();cam.setCurrentMode(Mode.Free,true,false);rp.setGlobalPosition(vantage,false);lastFix=point;AimAtFix(cam,lastFix);
        missileTail.Follow(null);subject=null;target=shot.Subject;acquired=shot.Id;reportedLost=false;lockShot=false;move="aftermath";shotTime=0;lens.Cut(move);cut=Time.unscaledTime;link.Report("shot",epoch,fix.Label+" · last position",subject:target,reason:"last_position",id:shot.Id,at:GameTime.missionElapsedTime);return true;
    }
    private void SubjectLost(){
        if(acquired==0||reportedLost)return;
        reportedLost=true;subject=null;partner=null;move="";pan.Set(default,Vector3.zero);
        link.Report("shot",epoch,"Subject lost · reframing",subject:target,reason:"subject_lost",id:acquired,at:GameTime.missionElapsedTime);
    }
    private static void AimAtFix(CameraManager cam,GeoPosition point)=>AimAt(cam,point.ToUnity());
    private void Release(bool restore){
        missileTail.Follow(null);pan.Release();input.Release();consumed=-1;acquired=0;reportedLost=false;if(!held){lens.Release();return;}
        held=false;lockShot=lockEnded=false;native.ResetLocks();cue=null;detail.Clear();recentDetail.Clear();departureEyes.Clear();subs.Clear();partner=null;move="";
        var cam=framingOwner;framingOwner=null;
        try{
            if(cam==null||!CameraManager.InstanceExists(false)||CameraManager.Instance!=cam)return;
            if(restore&&RenderPosition.InstanceExists(false)){var rp=RenderPosition.Instance;
                if(saved!=null&&!saved.IsDestroyed&&!saved.IsDespawned)rp.switchToObject(saved,false,false,false);else rp.deselectObjectAndDetachCamera();
                cam.setCurrentMode(savedMode,true,false);if(!savedAttached){rp.detachCameraFromTarget();rp.setGlobalPosition(savedPosition,false);}
                if(savedDistance>0)cam.setDistanceToPivot(savedDistance);cam.getCurrentCamera().setPivotAngles(savedPitch,savedYaw);
            }
            if(savedSmooth)cam.SetFollowCamSmoothRotation(true);
            if(restore&&savedLock&&!cam.FollowCamRotationLock)cam.ToggleFollowCamRotationLock();
        }finally{lens.Release();subject=null;saved=null;}
    }
}
