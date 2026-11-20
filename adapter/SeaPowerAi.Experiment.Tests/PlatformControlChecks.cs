using System;
using System.Reflection;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.Experiment.Tests;

public static class PlatformControlChecks
{
    private static void Check(bool value,string label) {if (!value) throw new Exception("Platform controls: "+label);}
    public static void Run()
    {
        MultiUnit();
        var side=PlayerObservationChecks.World();side._taskforceUnits.Clear();var ship=new SeaPower.Vessel();side._taskforceUnits.Add(ship);
        var sensor=new SeaPower.SensorSystem();ship._obp._sensorSystems.Add(sensor);
        ship.AmmunitionNameToAmmunitionDictionary.Add("authored-air",new SeaPower.Ammunition { _ap=new SeaPower.AmmunitionParameters {_targetType=SeaPower.Ammunition.Target.AAW}});
        ship.AmmunitionNameToAmmunitionDictionary.Add("authored-torpedo",new SeaPower.Ammunition { _ap=new SeaPower.AmmunitionParameters {_type=SeaPower.Ammunition.Type.Torpedo,_targetType=SeaPower.Ammunition.Target.ASW}});
        ship.AmmunitionAmountDictionary.Add("authored-air",8);ship.AmmunitionAmountDictionary.Add("authored-torpedo",6);
        var track=(SeaPower.Vehicle)side.PlottingTable.Vehicles[0]!;track.AllowExecutionTargetRead=true;
        var source=new NativePlayerObservationSource(Assembly.GetExecutingAssembly(),"platform-test",allowSurfaceCommands:true,surfaceEngagementMode:NativeSurfaceEngagement.PlatformMode);
        var nav=new NativeSurfaceNavigation(Assembly.GetExecutingAssembly(),source,requireExplicitSelection:true);
        var engage=new NativeSurfaceEngagement(Assembly.GetExecutingAssembly(),source);var controls=new NativePlatformControls(Assembly.GetExecutingAssembly(),source);
        var first=source.Capture().Observation!;
        Check(nav.TrySelectActor(first.SceneGeneration,first.OwnUnits[0].ActorId,out _),"select own ship");
        var broker=new SurfaceCommandBroker(nav,engage,controls:controls);long wall=1000;
        ObservationEnvelope Capture()
        {
            var row=source.Capture(wall).Observation!;controls.ProjectCapabilities(row);nav.ProjectCapabilities(row);engage.ProjectCapabilities(row);broker.Retain(row,wall);wall+=10;return row;
        }
        CommandFeedback Apply(CommandEnvelope cmd)
        {
            Check(broker.Submit(ContractJson.Encode(cmd),wall-9).Stage==FeedbackStage.Queued,"worker admits mechanical request");
            Check(broker.ApplyNext(wall-8),"native applies");
            Check(broker.TryTakeFeedback(out var update) && ContractValidation.Feedback(update)==null,"native feedback passes the actual publisher contract");
            return broker.Submit(ContractJson.Encode(cmd),wall-7);
        }
        var snapshot=Capture();var unit=snapshot.OwnUnits[0];
        var wire=ContractJson.Decode<ObservationEnvelope>(ContractJson.Encode(snapshot));
        Check(wire.OwnUnits[0].PlatformControls!.Settings.Length==3 && wire.OwnUnits[0].SurfaceWeapons!.Entries[1].WeaponType=="Torpedo" &&
            ContractValidation.Observation(wire,true)==null,"new platform DTOs survive the actual worker codec");
        var full=ContractJson.Decode<ObservationEnvelope>(ContractJson.Encode(snapshot));
        full.OwnUnits[0].SurfaceWeapons!.Entries=new SurfaceWeapon[64];
        for (int i=0;i<64;i++) full.OwnUnits[0].SurfaceWeapons!.Entries[i]=new SurfaceWeapon {WeaponId="weapon-"+i,AvailableRounds=1,WeaponType="Missile",TargetRoles="AAW"};
        full.OwnUnits[0].PlatformControls!.Settings=new PlatformSetting[66];
        for (int i=0;i<66;i++) full.OwnUnits[0].PlatformControls!.Settings[i]=new PlatformSetting {SettingId="setting-"+i,Label="Sensor",Value="off",Choices=new[]{"on","off"}};
        var roundtrip=ContractJson.Decode<ObservationEnvelope>(ContractJson.Encode(full));
        Check(roundtrip.OwnUnits[0].SurfaceWeapons!.Entries.Length==64 && roundtrip.OwnUnits[0].PlatformControls!.Settings.Length==66 &&
            ContractValidation.Observation(roundtrip,true)==null,"full bounded inventory and sensor list survive the actual codec");
        Check(ContractValidation.Observation(snapshot,true)==null && unit.SurfaceWeapons!.Entries.Length==2 && unit.SurfaceWeapons.Entries[1].WeaponType=="Torpedo" &&
            unit.PlatformControls!.Settings.Length==3 && unit.Speed.Availability==Availability.Eligible,"detached inventory, controls and speed projected");
        var speed=SurfaceCommandBrokerChecks.Command(snapshot,"speed");speed.Kind=CommandKind.SetSpeed;speed.Waypoints=null;speed.NavigationPolicy=NavigationPolicy.Unspecified;speed.SpeedKnots=27;
        Check(Apply(speed).Stage==FeedbackStage.Completed && ship.Speed.CommandSpeedInKnots==27 && ship._userRoot.AddCalls==0,"speed is native setpoint, not route replacement");
        Check(ship._telegraph==4 && ship._previousTelegraphSetting==4,"non-step knots also updates nearest native restoration intent");
        ship.RestoreSpeedAfterAlignment();
        Check(Math.Abs(ship.Speed.CommandSpeedInKnots-25.6)<.001,"native restoration uses the nearest step, not the original scenario cruise speed");
        snapshot=Capture();speed=SurfaceCommandBrokerChecks.Command(snapshot,"full-speed");speed.Kind=CommandKind.SetSpeed;speed.Waypoints=null;speed.NavigationPolicy=NavigationPolicy.Unspecified;speed.SpeedKnots=32;
        Check(Apply(speed).Stage==FeedbackStage.Completed,"full-speed request accepted");ship.RestoreSpeedAfterAlignment();
        Check(ship.Speed.CommandSpeedInKnots==32 && ship._userRoot.AddCalls==0,"native alignment return preserves full-speed intent without a host reissue");
        foreach (var pair in new[]{("sensor-0","on"),("sensor-0","off"),("emcon","on"),("weapons","free"),("weapons","hold"),("weapons","tight")})
        {
            snapshot=Capture();var cmd=SurfaceCommandBrokerChecks.Command(snapshot,"setting-"+wall);cmd.Kind=CommandKind.SetPlatformSetting;cmd.Waypoints=null;cmd.NavigationPolicy=NavigationPolicy.Unspecified;
            cmd.SettingId=pair.Item1;cmd.SettingValue=pair.Item2;
            Check(Apply(cmd).Stage==FeedbackStage.Completed,"native setting returns");
            var state=Capture().OwnUnits[0].PlatformControls!;
            Check(Array.Find(state.Settings,s=>s.SettingId==pair.Item1)!.Value==pair.Item2,"later observation reports changed setting");
        }
        snapshot=Capture();var mark=SurfaceCommandBrokerChecks.Command(snapshot,"mark");mark.Kind=CommandKind.SetPlatformSetting;
        mark.TrackId="track-7001";mark.SettingId="mark-contact";mark.SettingValue="hostile";mark.Waypoints=null;mark.NavigationPolicy=NavigationPolicy.Unspecified;
        Check(Apply(mark).Stage==FeedbackStage.Completed && Capture().Contacts[0].Affiliation==ContactAffiliation.Hostile,"mark changes the native plot, not just model memory");
        snapshot=Capture();var invalid=SurfaceCommandBrokerChecks.Command(snapshot,"bad-setting");invalid.Kind=CommandKind.SetPlatformSetting;invalid.Waypoints=null;invalid.NavigationPolicy=NavigationPolicy.Unspecified;
        invalid.SettingId="sensor-999";invalid.SettingValue="on";
        Check(Apply(invalid).Stage==FeedbackStage.Rejected && ship._userRoot.AddCalls==0,"invalid native control fails quietly without route changes");
        foreach (var target in new SeaPower.ObjectBase[]{new SeaPower.Aircraft {Owned=false},new SeaPower.Submarine {Owned=false},new SeaPower.ObjectBase {Owned=false}})
        {
            track.ExecutionTarget=target;track.ReportedRelation=SeaPower.RelationsState.Unknown;
            snapshot=Capture();var cmd=SurfaceCommandBrokerChecks.Command(snapshot,"engage-"+wall);cmd.Kind=CommandKind.EngageContact;cmd.Waypoints=null;cmd.NavigationPolicy=NavigationPolicy.Unspecified;
            cmd.TrackId="track-7001";cmd.WeaponId=snapshot.OwnUnits[0].SurfaceWeapons!.Entries[0].WeaponId;cmd.Rounds=2;
            Check(Apply(cmd).Stage==FeedbackStage.TaskAdmitted && ship._currentEngageTasks.Count==1,"unidentified target reaches native executor in any domain");
            ship._currentEngageTasks[0]._shotsToFire=0;
            Check(broker.PollNative() && ship._currentEngageTasks.Count==0,"processed scheduler released exactly");
            while (broker.TryTakeFeedback(out _)) { }
        }
        track.ExecutionTarget=new SeaPower.Aircraft {Owned=false};
        snapshot=Capture();var attack=SurfaceCommandBrokerChecks.Command(snapshot,"attack");attack.Kind=CommandKind.EngageContact;
        attack.TrackId="track-7001";attack.Rounds=1;attack.NavigationPolicy=NavigationPolicy.Unspecified;attack.Waypoints=null;
        Check(Apply(attack).Stage==FeedbackStage.TaskAdmitted && ship._currentEngageTasks[0].NativeTarget is SeaPower.Aircraft,"attack uses the native default selector");
        ship._currentEngageTasks[0]._shotsToFire=0;broker.PollNative();while (broker.TryTakeFeedback(out _)) { }
        snapshot=Capture();var aim=SurfaceCommandBrokerChecks.Command(snapshot,"point");aim.Kind=CommandKind.EngageContact;
        aim.WeaponId=snapshot.OwnUnits[0].SurfaceWeapons!.Entries[1].WeaponId;aim.Rounds=2;aim.NavigationPolicy=NavigationPolicy.Unspecified;
        Check(Apply(aim).Stage==FeedbackStage.TaskAdmitted && ship._currentEngageTasks[0].NativeTarget==null && ship._currentEngageTasks[0]._shotsToFire==2,
            "explicit point submits a native two-round request without a contact handle");
        ship._currentEngageTasks[0]._shotsToFire=0;broker.PollNative();while (broker.TryTakeFeedback(out _)) { }
        var chaff=new SeaPower.Ammunition {_ap=new SeaPower.AmmunitionParameters {_type=SeaPower.Ammunition.Type.Chaff}};
        ship.AmmunitionNameToAmmunitionDictionary.Add("authored-chaff",chaff);ship.AmmunitionAmountDictionary.Add("authored-chaff",2);
        var mount=new SeaPower.WeaponSystemChaff {_ammoInUse=chaff};ship._obp._chaffWeapons.Add(mount);
        snapshot=Capture();var launch=SurfaceCommandBrokerChecks.Command(snapshot,"launch");launch.Kind=CommandKind.EngageContact;
        launch.WeaponId=snapshot.OwnUnits[0].SurfaceWeapons!.Entries[2].WeaponId;launch.Rounds=1;launch.NavigationPolicy=NavigationPolicy.Unspecified;launch.Waypoints=null;
        var launched=Apply(launch);
        Check(launched.Stage==FeedbackStage.Completed && launched.TaskId==null && mount.Launches==1,"one exact chaff mount, no invented owned task");

        var plane=new SeaPower.Aircraft {_isInFlight=false};side._taskforceUnits.Add(plane);
        plane.AmmunitionNameToAmmunitionDictionary.Add("air-torpedo",new SeaPower.Ammunition {_ap=new SeaPower.AmmunitionParameters {_type=SeaPower.Ammunition.Type.Torpedo,_targetType=SeaPower.Ammunition.Target.ASW}});
        plane.AmmunitionNameToAmmunitionDictionary.Add("passive-buoy",new SeaPower.Ammunition {_ap=new SeaPower.AmmunitionParameters {_type=SeaPower.Ammunition.Type.Sonobuoy,_targetRequired=true}});
        plane.AmmunitionAmountDictionary.Add("air-torpedo",2);plane.AmmunitionAmountDictionary.Add("passive-buoy",4);
        snapshot=Capture();Check(snapshot.OwnUnits[1].EngageContact!.Availability==Availability.Unavailable,"parked aircraft cannot order a release");
        plane._isInFlight=true;track.ExecutionTarget=new SeaPower.Submarine {Owned=false};
        snapshot=Capture();var flight=snapshot.OwnUnits[1];string planeId=flight.ActorId;
        Check(flight.EngageContact!.Availability==Availability.Eligible && flight.SurfaceWeapons!.Entries[0].AvailableRounds==2 && flight.SurfaceWeapons.Entries[1].AcceptsPoint,
            "new airborne aircraft reports its own torpedo and sonobuoys through the platform inventory");
        CommandEnvelope AirOrder(string id)
        {
            var command=SurfaceCommandBrokerChecks.Command(snapshot,id);command.ActorId=planeId;command.Kind=CommandKind.EngageContact;
            command.Waypoints=null;command.NavigationPolicy=NavigationPolicy.Unspecified;command.Rounds=1;return command;
        }
        var torpedo=AirOrder("air-torpedo");torpedo.TrackId="track-7001";torpedo.WeaponId=flight.SurfaceWeapons!.Entries[0].WeaponId;
        var airEngagement=Apply(torpedo);
        Check(airEngagement.Stage==FeedbackStage.TaskAdmitted && plane._currentEngageTasks.Count==1 && plane._currentEngageTasks[0].NativeTarget is SeaPower.Submarine && ship._currentEngageTasks.Count==0,
            "aircraft engagement reaches the same native queue on the aircraft, not the ship");
        snapshot=Capture();var release=SurfaceCommandBrokerChecks.Command(snapshot,"release-air");release.Kind=CommandKind.CancelOwnTask;release.TargetTaskId=airEngagement.TaskId;
        release.Waypoints=null;release.NavigationPolicy=NavigationPolicy.Unspecified;
        Check(broker.Submit(ContractJson.Encode(release),wall-9).Stage==FeedbackStage.Rejected,"another actor cannot cancel the aircraft task");
        release.ActorId=planeId;release.CommandId="release-own-air";
        Check(Apply(release).Stage==FeedbackStage.Cancelled && plane._currentEngageTasks.Count==0,"aircraft release removes its exact owned task");
        snapshot=Capture();var buoy=AirOrder("air-buoy");buoy.WeaponId=snapshot.OwnUnits[1].SurfaceWeapons!.Entries[1].WeaponId;
        Check(Apply(buoy).Stage==FeedbackStage.TaskAdmitted && plane._currentEngageTasks.Count==1 && plane._currentEngageTasks[0].NativeTarget==null,
            "untargeted sonobuoy uses the native point queue");
        plane._currentEngageTasks[0]._shotsToFire=0;broker.PollNative();while (broker.TryTakeFeedback(out _)) { }

        ship._obp._visualSensors.Add(sensor);
        var jammer=new SeaPower.SensorSystemECM();jammer.IsOn.Value=true;ship._obp._ecmSystems.Add(jammer);
        snapshot=Capture();var identify=SurfaceCommandBrokerChecks.Command(snapshot,"visual-identify");identify.Kind=CommandKind.SetPlatformSetting;
        identify.SettingId="visual-identify";identify.SettingValue="start";identify.TrackId="track-7001";identify.Waypoints=null;identify.NavigationPolicy=NavigationPolicy.Unspecified;
        Check(snapshot.OwnUnits[0].PlatformControls!.CanVisualIdentify && Apply(identify).Stage==FeedbackStage.Completed &&
            ship.CurrentOrder.Value!.OrderType==SeaPower.Order.Type.Identify && ship.CurrentOrder.Value.Target==track.ExecutionTarget,"visual identify sets a native order on the supplied current contact");
        snapshot=Capture();Check(!snapshot.OwnUnits[0].PlatformControls!.CanVisualIdentify,"existing order is not advertised as replaceable");
        var jam=SurfaceCommandBrokerChecks.Command(snapshot,"jam-point");jam.Kind=CommandKind.SetPlatformSetting;
        jam.SettingId="jam-point";jam.SettingValue="start";jam.NavigationPolicy=NavigationPolicy.Unspecified;
        Check(snapshot.OwnUnits[0].PlatformControls!.CanJam && Apply(jam).Stage==FeedbackStage.Completed && ship.JamPoint!=null,"owned ECM runs native point jam");

        snapshot=Capture();var waypoint=Apply(SurfaceCommandBrokerChecks.Command(snapshot,"route"));
        var route=(SeaPower.GoToWaypointTask)((NodeCanvas.BehaviourTrees.ActionNode)ship._userRoot.outConnections[0].targetNode).task;
        route.status=NodeCanvas.Framework.Status.Running;ship.CommandPosition=route._waypointGeoPos.value;
        broker.PollNative();while (broker.TryTakeFeedback(out _)) { }
        ship.StateMachine.CurrentState=new object();
        var deviating=Capture().OwnUnits[0].PlatformControls!;
        Check(deviating.Activity!="Heading to waypoint" && deviating.Waypoints!.Length==1,"activity and native queue are independent");
        Check(broker.PollNative() && broker.TryTakeFeedback(out var temporary) && temporary!.Stage==FeedbackStage.NativeTaskRunning && temporary.TaskId==waypoint.TaskId &&
            ship._userRoot.DeleteCalls==0,"temporary controller change keeps the same task and does not clear the queue");
        ship.StateMachine.CurrentState=new VesselStates.Default();
        Check(broker.PollNative() && broker.TryTakeFeedback(out var resumed) && resumed!.TaskId==waypoint.TaskId &&
            resumed.ReasonCode=="native_running_target_matches" && ship._userRoot.AddCalls==1,"native controller resumes the same waypoint without reissue");
        Check(broker.TryStop(out _),"stop still releases the exact owned waypoint");
        Check(SeaPower.ObjectBase.ForeignPositionReads==0 && SeaPower.ObjectBase.ForeignIdentityReads==0,"target handles never expose target pose or identity");
        Console.WriteLine("Platform controls passed (authored doubles: speed, emissions, posture, unknown air/sub/land requests; not native effects).");
    }

    private static void MultiUnit()
    {
        var side=PlayerObservationChecks.World();side._taskforceUnits.Clear();
        var a=new SeaPower.Vessel();var b=new SeaPower.Vessel {Formation=new object()};var air=new SeaPower.Aircraft();
        foreach (var actor in new SeaPower.ObjectBase[]{a,b,air})
        {
            side._taskforceUnits.Add(actor);
            actor.AmmunitionNameToAmmunitionDictionary.Add("authored",new SeaPower.Ammunition());actor.AmmunitionAmountDictionary.Add("authored",4);
        }
        var game=Assembly.GetExecutingAssembly();
        var source=new NativePlayerObservationSource(game,"multi-unit-test",allowSurfaceCommands:true,surfaceEngagementMode:NativeSurfaceEngagement.PlatformMode);
        var nav=new NativeSurfaceNavigation(game,source,requireExplicitSelection:true);
        var engagement=new NativeSurfaceEngagement(game,source);var controls=new NativePlatformControls(game,source);
        Check(nav.TrySelectOwnedPlatform(source.Capture().Observation!,(_,_)=>true),"arm owned-platform profile without a named or counted roster");
        var capture=source.Capture();var row=capture.Observation!;
        Check(Array.Exists(capture.Profile!.NativeSettings,s=>s.Value==NativeSurfaceNavigation.OwnedPlatformBackendCode) &&
            !Array.Exists(capture.Profile.NativeSettings,s=>s.Code.StartsWith("command_actor",StringComparison.Ordinal)),"profile declares capability authority, not a frozen roster");
        controls.ProjectCapabilities(row);nav.ProjectCapabilities(row);engagement.ProjectCapabilities(row);
        var broker=new SurfaceCommandBroker(nav,engagement,controls:controls);broker.Retain(row,1000);
        CommandEnvelope Fire(int index)
        {
            var unit=row.OwnUnits[index];var command=SurfaceCommandBrokerChecks.Command(row,"fire-"+index);
            command.ActorId=unit.ActorId;command.Kind=CommandKind.EngageContact;command.NavigationPolicy=NavigationPolicy.Unspecified;
            command.WeaponId=unit.SurfaceWeapons!.Entries[0].WeaponId;command.Rounds=1;return command;
        }
        for (int i=0;i<3;i++)
        {
            var cmd=Fire(i);
            Check(broker.Submit(ContractJson.Encode(cmd),1001).Stage==FeedbackStage.Queued && broker.ApplyNext(1002) &&
                broker.TryTakeFeedback(out var update) && update!.Stage==FeedbackStage.TaskAdmitted,"each ship and the airborne aircraft can retain a pending native request concurrently");
        }
        string first=row.OwnUnits[0].ActorId,second=row.OwnUnits[1].ActorId,flight=row.OwnUnits[2].ActorId;
        Check(!engagement.TryRelease(second,engagement.Inspect(first).TaskId,out _) && b._currentEngageTasks.Count==1,"one member cannot cancel another member's task");
        a._currentEngageTasks[0]._shotsToFire=0;
        Check(broker.PollNative() && a._currentEngageTasks.Count==0 && b._currentEngageTasks.Count==1 && air._currentEngageTasks.Count==1,
            "one completed engagement leaves the other live requests alone");
        Check(broker.TryStop(out _) && b._currentEngageTasks.Count==0 && air._currentEngageTasks.Count==0,"stop cleans every active unit separately");
        for (int i=1;i<ContractValidation.MaximumPlatformRequests;i++)
        {
            var cmd=Fire(0);
            Check(engagement.TryStart(row.SceneGeneration,first,null,cmd.WeaponId,1,out string task,out _,cmd.Waypoints![0]) &&
                engagement.TryRelease(first,task,out _),"only the issuing unit spends a request");
        }
        Check(engagement.CaptureWeapons(row.SceneGeneration,first).RemainingRequestBudget==0 &&
            engagement.CaptureWeapons(row.SceneGeneration,second).RemainingRequestBudget==63 && engagement.CanStart(row.SceneGeneration,flight,out _),
            "exhaustion on one ship does not spend the other ship's or aircraft's budget");
    }
}
