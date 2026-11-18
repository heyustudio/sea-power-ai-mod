using System;
using System.Reflection;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.Experiment.Tests
{
    public static class SurfaceEngagementChecks
    {
        private static void Check(bool value,string name) {if (!value) throw new Exception("Surface engagement invariant: "+name);}
        private static (SeaPower.Vessel,SeaPower.Vehicle,NativePlayerObservationSource,NativeSurfaceEngagement,long,string,NativeSurfaceNavigation) World(string? mode=NativeSurfaceEngagement.HostileMode)
        {
            var side=PlayerObservationChecks.World();side._taskforceUnits.Clear();var ship=new SeaPower.Vessel();side._taskforceUnits.Add(ship);
            ship.AmmunitionNameToAmmunitionDictionary.Add("authored-point-missile",new SeaPower.Ammunition());ship.AmmunitionAmountDictionary.Add("authored-point-missile",2);
            ship.AmmunitionNameToAmmunitionDictionary.Add("authored-target-required",new SeaPower.Ammunition { _ap=new SeaPower.AmmunitionParameters {_targetRequired=true}});
            ship.AmmunitionNameToAmmunitionDictionary.Add("authored-sarh",new SeaPower.Ammunition { _ap=new SeaPower.AmmunitionParameters {_targetRequired=false,GuidanceRequiresTarget=true,NativeLabel="Authored SARH"}});
            ship.AmmunitionAmountDictionary.Add("authored-sarh",2);
            var contact=(SeaPower.Vehicle)side.PlottingTable.Vehicles[0]!;contact.ReportedRelation=SeaPower.RelationsState.Hostile;
            var source=new NativePlayerObservationSource(Assembly.GetExecutingAssembly(),"authored-engagement",allowSurfaceCommands:true,surfaceEngagementMode:mode);
            var first=source.Capture();string actor=first.Observation!.OwnUnits[0].ActorId;
            var nav=new NativeSurfaceNavigation(Assembly.GetExecutingAssembly(),source,requireExplicitSelection:true);
            Check(nav.TrySelectActor(first.SceneGeneration,actor,out _),"one independent actor selected without engagement execution");source.Capture();
            return (ship,contact,source,new NativeSurfaceEngagement(Assembly.GetExecutingAssembly(),source),first.SceneGeneration,actor,nav);
        }
        public static void Run()
        {
            var (ship,contact,source,native,scene,actor,_)=World();var weapons=native.CaptureWeapons(scene,actor);
            Check(weapons.Known && weapons.Entries.Length==1 && weapons.Entries[0].AvailableRounds==2,"native target-requirement predicate excludes guided missiles even when their raw targetRequired flag is false");
            string weapon=weapons.Entries[0].WeaponId;
            Check(native.TryStart(scene,actor,"track-7001",weapon,out string task,out _) && ship._currentEngageTasks.Count==1,"finite native point request admitted");
            var created=ship._currentEngageTasks[0];
            Check(created._shotsToFire==1 && !created.Auto && !created.Formation && created.Target.x==45 && created.Target.z==55,"one explicit round at the admitted estimate, with no underlying target lookup");
            Check(!native.Inspect().SalvoProcessed && native.Inspect().RequestPresent,"admission is not launch or satisfaction");
            var foreign=new SeaPower.EngageTask("foreign",new UnityEngine.Vector3(),ship,1,1,false,false);ship._currentEngageTasks.Add(foreign);
            Check(native.TryRelease(task,out _) && ship._currentEngageTasks.Count==1 && ReferenceEquals(ship._currentEngageTasks[0],foreign),"exact queue removal preserves unrelated native work");
            Check(!native.TryStart(scene,actor,"track-7001",weapon,out _,out string reason) && reason=="engagement_request_budget_exhausted","request budget cannot be renewed by another program");
            Check(SeaPower.Vehicle.ForbiddenReads==0,"no Vehicle.Object, true pose/class or selected-object path");

            (ship,contact,source,native,scene,actor,_)=World();weapon=native.CaptureWeapons(scene,actor).Entries[0].WeaponId;contact.ReportedRelation=SeaPower.RelationsState.Unknown;
            Check(!native.TryStart(scene,actor,"track-7001",weapon,out _,out reason) && reason=="reported_hostile_contact_required" && ship.EngagementAddCalls==0,"unknown-contact authority is not silently widened");
            (ship,contact,source,native,scene,actor,_)=World(NativeSurfaceEngagement.KnownMode);weapon=native.CaptureWeapons(scene,actor).Entries[0].WeaponId;
            contact.ReportedRelation=SeaPower.RelationsState.Unknown;contact.BearingFan=new SeaPower.FanDisplay();
            Check(!native.TryStart(scene,actor,"track-7001",weapon,out _,out _) && ship.EngagementAddCalls==0,"bearing-only data cannot invent a point even with known-contact permission");
            contact.BearingFan=null;contact.Id++;
            Check(!native.TryStart(scene,actor,"track-7001",weapon,out _,out _),"reused native plot object cannot revive an old track handle");
            (ship,contact,source,native,scene,actor,_)=World(NativeSurfaceEngagement.KnownMode);weapon=native.CaptureWeapons(scene,actor).Entries[0].WeaponId;
            contact.ReportedRelation=SeaPower.RelationsState.Neutral;
            Check(!native.TryStart(scene,actor,"track-7001",weapon,out _,out _) && ship.EngagementAddCalls==0,"known-unidentified permission does not include reported friendly/neutral contacts");
            contact.ReportedRelation=SeaPower.RelationsState.Unknown;
            Check(native.TryStart(scene,actor,"track-7001",weapon,out task,out _) && native.TryRelease(task,out _),"unknown known-position permission requires its explicit profile");

            (ship,contact,source,native,scene,actor,_)=World();weapon=native.CaptureWeapons(scene,actor).Entries[0].WeaponId;ship.ThrowAfterEngagementAdd=true;
            Check(!native.TryStart(scene,actor,"track-7001",weapon,out task,out _) && task.Length>0 && native.Inspect().RequestPresent,"partial native admission retains exact cleanup authority");
            source.Invalidate();Check(native.TryRelease(task,out _) && ship._currentEngageTasks.Count==0,"pre-retained exact cleanup survives observation invalidation");
            (ship,contact,source,native,scene,actor,_)=World();weapon=native.CaptureWeapons(scene,actor).Entries[0].WeaponId;native.TryStart(scene,actor,"track-7001",weapon,out task,out _);
            ship.EngagementRemoveNoop=true;
            Check(!native.TryRelease(task,out _) && !native.TryRelease(task,out _) && ship.EngagementRemoveCalls==1,"no-op cleanup is not success or a per-tick native deletion retry");
            (ship,contact,source,native,scene,actor,_)=World();weapon=native.CaptureWeapons(scene,actor).Entries[0].WeaponId;native.TryStart(scene,actor,"track-7001",weapon,out task,out _);
            ship.Owned=false;source.Invalidate();
            Check(!native.TryRelease(task,out _) && ship.EngagementRemoveCalls==0,"retained cleanup never mutates an actor that left controlled-side ownership");
            (ship,contact,source,native,scene,actor,_)=World(null);
            Check(!native.CaptureWeapons(scene,actor).Known && !native.TryStart(scene,actor,"track-7001","weapon-1",out _,out _) && ship.EngagementAddCalls==0,"ordinary surface/read-only modes cannot execute engagement");
            Broker();
            Handoff();
            Guided();
            Console.WriteLine("Finite point-engagement primitive checks passed (authored native doubles; no game, launch or model claim).");
        }
        private static void Guided()
        {
            var (ship,contact,source,native,scene,actor,nav)=World(NativeSurfaceEngagement.GuidedMode);
            var target=new SeaPower.Vessel {Owned=false};target.IdentityName.Value="private enemy name";
            contact.AllowExecutionTargetRead=true;contact.ExecutionTarget=target;
            var capture=source.Capture(1000);nav.ProjectCapabilities(capture.Observation!);native.ProjectCapabilities(capture.Observation!);
            Check(SeaPower.Vehicle.ExecutionTargetReads==0,"capture/projection never reads a hidden target handle");
            SurfaceWeapon? sarh=null;foreach (var entry in capture.Observation!.OwnUnits[0].SurfaceWeapons!.Entries) if (entry.Label=="Authored SARH") sarh=entry;
            Check(sarh!=null && capture.Observation.OwnUnits[0].EngageContact!.Availability==Availability.Eligible && capture.Observation.OwnUnits[0].EngageEstimate==null,"guided profile exposes SARH and only its actual operation");
            var broker=new SurfaceCommandBroker(nav,native);broker.Retain(capture.Observation,1000);
            var cmd=SurfaceCommandBrokerChecks.Command(capture.Observation,"guided-request");cmd.Kind=CommandKind.EngageContact;cmd.Waypoints=null;cmd.NavigationPolicy=NavigationPolicy.Unspecified;
            cmd.TrackId="track-7001";cmd.WeaponId=sarh!.WeaponId;cmd.Rounds=1;
            Check(broker.Submit(ContractJson.Encode(cmd),1001).Stage==FeedbackStage.Queued && broker.ApplyNext(1002) && broker.TryTakeFeedback(out var result) && result!.Stage==FeedbackStage.TaskAdmitted,"guided request goes through the same admission owner");
            Check(SeaPower.Vehicle.ExecutionTargetReads==1 && ReferenceEquals(ship._currentEngageTasks[0].NativeTarget,target) && ship._currentEngageTasks[0]._shotsToFire==1,"native guided constructor receives only the current admitted plot's target, not a model/world ID");
            Check(SeaPower.ObjectBase.ForeignPositionReads==0 && SeaPower.ObjectBase.ForeignIdentityReads==0,"host does not read/export target truth");
            var encoded=System.Text.Encoding.UTF8.GetString(ContractJson.Encode(capture.Observation));
            Check(!encoded.Contains("private enemy name",StringComparison.Ordinal),"private target labels cannot enter observation serialization");
            Check(broker.TryStop(out _) && ship._currentEngageTasks.Count==0,"guided scheduling cleanup remains exact and does not undo guidance");
        }
        private static void Broker()
        {
            var (ship,contact,source,point,scene,actor,nav)=World();var capture=source.Capture(1000);var row=capture.Observation!;
            nav.ProjectCapabilities(row);point.ProjectCapabilities(row);
            Check(ContractValidation.Observation(row,true)==null && row.OwnUnits[0].EngageEstimate!.Availability==Availability.Eligible,"armed detached inventory/capability validates");
            var broker=new SurfaceCommandBroker(nav,point);broker.Retain(row,1000);
            var command=SurfaceCommandBrokerChecks.Command(row,"point-request");command.Kind=CommandKind.EngageEstimate;command.Waypoints=null;command.NavigationPolicy=NavigationPolicy.Unspecified;
            command.TrackId="track-7001";command.WeaponId=row.OwnUnits[0].SurfaceWeapons!.Entries[0].WeaponId;command.Rounds=1;
            Check(broker.Submit(ContractJson.Encode(command),1001).Stage==FeedbackStage.Queued && ship.EngagementAddCalls==0,"worker admission cannot execute native engagement");
            Check(broker.ApplyNext(1002) && broker.TryTakeFeedback(out var admitted) && admitted!.Stage==FeedbackStage.TaskAdmitted,"main-thread native request admitted");
            Check(broker.Submit(ContractJson.Encode(command),1003).Stage==FeedbackStage.TaskAdmitted && !broker.ApplyNext(1003) && ship.EngagementAddCalls==1,"duplicate request cannot spend another round/request");
            Check(broker.PollNative() && broker.TryTakeFeedback(out var running) && running!.Stage==FeedbackStage.NativeTaskRunning,"native queue state is not launch evidence");
            ship._currentEngageTasks[0]._shotsToFire=0;
            Check(broker.PollNative() && broker.TryTakeFeedback(out var processed) && processed!.Stage==FeedbackStage.Completed &&
                processed.ReasonCode=="native_salvo_processed_request_released_not_launch_proof" && ship._currentEngageTasks.Count==0,"processed scheduling resource is exactly retired, without hit/launch claim");
            command.CommandId="second-point-request";
            Check(broker.Submit(ContractJson.Encode(command),1004).Stage==FeedbackStage.Queued && broker.ApplyNext(1005) && broker.TryTakeFeedback(out var spent) &&
                spent!.Stage==FeedbackStage.Rejected && spent.ReasonCode=="engagement_request_budget_exhausted" && ship.EngagementAddCalls==1,"native budget holds even against an older eligible DTO");
            Check(broker.TryStop(out _),"completed point request leaves no owned scheduling work");
        }
        private static void Handoff()
        {
            // A native system accepts the final round and removes the scheduler entry,
            // leaving its original counter at one. This is handoff, never launch evidence.
            foreach (bool exact in new[] {true,false})
            {
                var (ship,_,source,native,scene,actor,nav)=World();var capture=source.Capture(1000);
                nav.ProjectCapabilities(capture.Observation!);native.ProjectCapabilities(capture.Observation!);
                var broker=new SurfaceCommandBroker(nav,native);broker.Retain(capture.Observation!,1000);
                var command=SurfaceCommandBrokerChecks.Command(capture.Observation!,"handoff-request");command.Kind=CommandKind.EngageEstimate;
                command.Waypoints=null;command.NavigationPolicy=NavigationPolicy.Unspecified;command.TrackId="track-7001";
                command.WeaponId=capture.Observation!.OwnUnits[0].SurfaceWeapons!.Entries[0].WeaponId;command.Rounds=1;
                broker.Submit(ContractJson.Encode(command),1001);broker.ApplyNext(1002);broker.TryTakeFeedback(out _);
                var request=ship._currentEngageTasks[0];ship.ExecutingEngagementUid=exact ? request._uid : request._uid+1;
                ship._currentEngageTasks.Remove(request);
                Check(native.Inspect().NativeExecutionAccepted==exact && !native.Inspect().SalvoProcessed,"only an executing system with the retained native request UID confirms handoff");
                Check(broker.PollNative() && broker.TryTakeFeedback(out var result) && result!.Stage==(exact ? FeedbackStage.Completed : FeedbackStage.Interrupted) &&
                    result.ReasonCode==(exact ? "native_request_handed_off_not_launch_proof" : "native_point_request_absent_not_launch_proof"),"unrelated execution/queue absence is not completed work");
                Check(request._shotsToFire==1 && ship.EngagementRemoveCalls==0 && ship.ExecutingEngagementUid!=null && broker.TryStop(out _),"retire an absent scheduler without cancelling native accepted execution or claiming expenditure");
            }
        }
    }
}

// Small authored native API doubles, not extracted implementation or a weapon simulator.
namespace UnityEngine
{
    public struct Vector2 {public float x,y;}
    public struct Vector3 {public float x,y,z;public Vector3(float x,float y,float z) {this.x=x;this.y=y;this.z=z;}
        public static float Distance(Vector3 a,Vector3 b)=>SeaPower.RadioFixture.Distance;}
}
namespace SeaPower
{
    public sealed class Order {public enum Type {None,Identify,Attack} public Type OrderType {get;set;}}
    public sealed class Ammunition
    {
        public enum Type {Unknown,Projectile,Missile} public enum Target {UNKNOWN,AAW,ASuW,ASW}
        public AmmunitionParameters _ap=new AmmunitionParameters();
    }
    public sealed class AmmunitionParameters
    {
        public Ammunition.Type _type=Ammunition.Type.Missile;
        public Ammunition.Target _targetType=Ammunition.Target.ASuW;
        public bool _targetRequired;
        public bool GuidanceRequiresTarget;
        public string NativeLabel="Authored point missile";
        public string _displayedName=>NativeLabel;
    }
    public static class Utils
    {
        public static UnityEngine.Vector3 longLatToLocalV3(GeoPosition point,UnityEngine.Vector2 center)=>new UnityEngine.Vector3((float)point.Latitude,0,(float)point.Longitude);
        public static float TerrainAltForHorizon(ObjectBase a,ObjectBase b)=>0;
        public static void RevealContactToObject(ObjectBase receiver,ObjectBase subject,string source,int detail)
        {
            if (source!="Comms" || detail!=3) throw new Exception("unexpected reveal operation");
            RadioFixture.Reveals.Add((receiver,subject));if (RadioFixture.ThrowAfterReveal) throw new Exception("authored partial comms effect");
        }
    }
    public sealed class EngageTask
    {
        private static int nextUid;
        public readonly int _uid=++nextUid;
        public int _shotsToFire;public readonly bool Auto,Formation;public readonly UnityEngine.Vector3 Target;
        public readonly ObjectBase? NativeTarget;
        public EngageTask(string ammunition,UnityEngine.Vector3 target,ObjectBase actor,int shots,int priority,bool auto,bool formation)
        {_shotsToFire=shots;Target=target;Auto=auto;Formation=formation;}
        public EngageTask(string ammunition,ObjectBase target,ObjectBase actor,int shots,int priority,bool auto,bool formation)
        {_shotsToFire=shots;NativeTarget=target;Auto=auto;Formation=formation;}
    }
}
