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
            var row=source.Capture(wall).Observation!;nav.ProjectCapabilities(row);engage.ProjectCapabilities(row);controls.ProjectCapabilities(row);broker.Retain(row,wall);wall+=10;return row;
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
        Check(SeaPower.ObjectBase.ForeignPositionReads==0 && SeaPower.ObjectBase.ForeignIdentityReads==0,"target handles never expose target pose or identity");
        Console.WriteLine("Platform controls passed (authored doubles: speed, emissions, posture, unknown air/sub/land requests; not native effects).");
    }
}
