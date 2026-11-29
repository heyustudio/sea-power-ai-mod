using System;
using System.Collections.Generic;
using System.Reflection;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.Experiment.Tests
{
    public static class NativeFlightDeckQueueChecks
    {
        private static void Check(bool value,string label) {if (!value) throw new Exception("Flight deck: "+label);}

        public static void Run()
        {
            ForceRecoveryAdmission();
            var deck=new SeaPower.DeckQueueFixture();var other=new SeaPower.DeckQueueFixture();
            var plane=new SeaPower.DeckAircraftFixture("plane","Stock aircraft",2,4);
            for (int i=0;i<40;i++) deck._vehiclesOnBoard.Add(new SeaPower.DeckAircraftFixture("empty-"+i,"Empty type",0));
            deck._vehiclesOnBoard.Add(plane);
            var prepared=new SeaPower.PendingLaunchTask(plane,2,"HandleAwaitSpawnTask");
            var preparing=new SeaPower.PendingLaunchTask(plane,1,"HandleReadyUpTask");
            deck.FlightDeckTasks.Add(prepared);deck.FlightDeckTasks.Add(preparing);
            var queue=new NativeFlightDeckQueue(Assembly.GetExecutingAssembly(),typeof(SeaPower.DeckQueueFixture),typeof(SeaPower.DeckAircraftFixture),
                typeof(SeaPower.DeckFitFixture),typeof(SeaPower.DeckSquadronFixture),typeof(SeaPower.DeckLaunchArgs));
            var stock=queue.Standby(deck);
            Check(stock.Length==1 && stock[0].AircraftId=="plane" && stock[0].Count==6 && stock[0].MaxLaunchCount==4,
                "positive stock precedes the output cap; a launch is limited to one squadron");
            var groups=queue.Observe(deck,1,"actor-1")!.PendingGroups!;
            Check(groups.Length==2 && groups[0].Phase=="ready" && groups[0].LoadoutName=="ASW" && groups[0].Count==2 && !groups[0].LaunchAllowed,
                "prepared group exposes the preloaded fit and readiness separately from launch authorization");
            deck.LaunchesDisabled=true;Check(!queue.LaunchPrepared(deck,groups[0].LaunchId),"disabled deck cannot launch");deck.LaunchesDisabled=false;
            Check(!queue.LaunchPrepared(other,groups[0].LaunchId) && !queue.LaunchPrepared(deck,groups[1].LaunchId),"foreign or unready task rejected");
            Check(queue.LaunchPrepared(deck,groups[0].LaunchId) && !queue.LaunchPrepared(deck,groups[0].LaunchId) &&
                prepared.launchAllowed && deck.FlightDeckTasks.Count==2,"authorize exact ready group once without creating a task");
            var command=new CommandEnvelope {ActorId="actor-1",SceneGeneration=1,AircraftId="plane",LoadoutId="loadout-0",AircraftCount=1};
            command.SettingValue=groups[0].LaunchId;
            Check(!queue.Cancel(deck,command),"authorizing a scenario task does not confer cancellation ownership");
            Check(queue.Launch(deck,command),"stock launch path returns exact pending task");
            Check(!NativeFlightDeckQueue.IsCompanionStandbyRequest(prepared) && !NativeFlightDeckQueue.IsCompanionStandbyRequest(preparing) &&
                NativeFlightDeckQueue.IsCompanionStandbyRequest(deck.FlightDeckTasks[2]),"departure pacing can distinguish the exact companion-created standby request from stock groups");
            var report=queue.Observe(deck,1,"actor-1")!;command.SettingValue=report.OwnedPending[0].LaunchId;
            Check(report.PendingCount==3 && report.OwnedPending.Length==1 && !queue.Cancel(other,command),"foreign deck cannot use a pending ID");
            var spawned=new SeaPower.LaunchTask();
            deck.FlightDeckTasks.Add(spawned);
            command.ActorId="actor-2";Check(!queue.Cancel(deck,command),"exact result cannot be reused under another actor");
            command.ActorId="actor-1";Check(queue.Cancel(deck,command) && !queue.Cancel(deck,command),"cancel only one exact pending request");
            var after=queue.Observe(deck,1,"actor-1")!;
            Check(deck.FlightDeckTasks.Count==3 && ReferenceEquals(deck.FlightDeckTasks[0],prepared) && ReferenceEquals(deck.FlightDeckTasks[2],spawned) &&
                after.OwnedPending.Length==0 && after.LaunchTaskCount==1,
                "cancel retires only the pending group; scenario groups and already spawned aircraft remain");

            var blocker=new SeaPower.Aircraft();var sibling=new SeaPower.Aircraft();var arriving=new SeaPower.Aircraft();
            spawned.Vehicle=blocker;
            deck.FlightDeckTasks.Add(new SeaPower.LaunchTask {Vehicle=sibling});
            deck.FlightDeckTasks.Add(new SeaPower.RecoveryTask {Vehicle=arriving});
            string? SideId(object actor)=>ReferenceEquals(actor,blocker)?"actor-blocker":null;
            var observed=queue.Observe(deck,1,"actor-1",SideId)!;
            var packet=new ObservationEnvelope {OwnUnits=new[]{new OwnUnitObservation {ActorId="actor-1",TacticalState=new UnitTacticalState {FlightDeck=observed}}}};
            var decoded=ContractJson.Decode<ObservationEnvelope>(ContractJson.Encode(packet));
            var eligible=decoded.OwnUnits[0].TacticalState!.FlightDeck!.ForceRecoverableAircraft!;
            Check(eligible.Length==1 && eligible[0]=="actor-blocker","only side-admitted active launches are advertised and make the wire roundtrip");
            Check(!queue.ForceRecoverLaunch(other,blocker) && !queue.ForceRecoverLaunch(deck,arriving),"refuse the wrong deck and the stock ClearRunway path");
            spawned.CanRecover=false;
            Check(!queue.ForceRecoverLaunch(deck,blocker),"withdrawn stock eligibility is checked again at application");
            spawned.CanRecover=true;
            Check(queue.ForceRecoverLaunch(deck,blocker) && !queue.ForceRecoverLaunch(deck,blocker),"Force Recover exactly once even while native cleanup is still queued");
            var settling=queue.Observe(deck,1,"actor-1",SideId)!;
            Check(settling.LaunchTaskCount==2 && settling.ForceRecoverableAircraft!.Length==0 && deck.LastRecovered==blocker &&
                deck.FlightDeckTasks.Contains(prepared) && deck.FlightDeckTasks.Count==5,"request acknowledgement is separate from task clearance; unrelated work remains");
        }

        private static void ForceRecoveryAdmission()
        {
            var side=PlayerObservationChecks.World();side._taskforceUnits.Clear();
            side._taskforceUnits.Add(new SeaPower.LandUnit());side._taskforceUnits.Add(new SeaPower.Aircraft {_isInFlight=false});
            side._taskforceUnits.Add(new SeaPower.Vessel());side._taskforceUnits.Add(new SeaPower.Aircraft {_isInFlight=false});
            var game=Assembly.GetExecutingAssembly();
            var source=new NativePlayerObservationSource(game,"deck-admission",allowSurfaceCommands:true,surfaceEngagementMode:NativeSurfaceEngagement.PlatformMode);
            var nav=new NativeSurfaceNavigation(game,source,true);
            Check(nav.TrySelectOwnedPlatform(source.Capture().Observation!,(_,_)=>true),"arm owned-platform fixture");
            var broker=new SurfaceCommandBroker(nav,new NativeSurfaceEngagement(game,source),controls:new NativePlatformControls(game,source));
            var row=source.Capture().Observation!;
            var deck=row.OwnUnits[0];var otherDeck=row.OwnUnits[2];
            string aircraft=row.OwnUnits[1].ActorId,otherAircraft=row.OwnUnits[3].ActorId;
            var eligible=new[]{aircraft};
            deck.TacticalState=new UnitTacticalState {NativeActions=new[]{"force_recover_launch"},FlightDeck=new FlightDeckStatus {ForceRecoverableAircraft=eligible}};
            otherDeck.TacticalState=new UnitTacticalState {NativeActions=new[]{"force_recover_launch"},FlightDeck=new FlightDeckStatus {ForceRecoverableAircraft=new[]{otherAircraft}}};
            broker.Retain(row,1000);
            var cmd=SurfaceCommandBrokerChecks.Command(row,"wrong-deck");cmd.Kind=CommandKind.SetPlatformSetting;
            cmd.Waypoints=null;cmd.NavigationPolicy=NavigationPolicy.Unspecified;cmd.SettingId="force-recover-launch";cmd.SettingValue="start";cmd.TargetActorId=aircraft;
            CommandFeedback Submit()=>broker.Submit(ContractJson.Encode(cmd),1001);
            cmd.ActorId=otherDeck.ActorId;
            Check(Submit().Stage==FeedbackStage.Rejected,"another owned deck cannot recover this aircraft");
            eligible[0]=otherAircraft; // The retained observation must own its copy of the exact IDs.
            cmd.ActorId=deck.ActorId;cmd.CommandId="eligible-aircraft";
            var receipt=Submit();
            Check(receipt.Stage==FeedbackStage.Queued,"eligible grounded aircraft reaches the application queue: "+receipt.ReasonCode);
            cmd.CommandId="unlisted-aircraft";cmd.TargetActorId=otherAircraft;
            Check(Submit().Stage==FeedbackStage.Rejected,"mutating the source array cannot authorize another target");
            row.SnapshotSequence++;deck.TacticalState.FlightDeck.ForceRecoverableAircraft=Array.Empty<string>();broker.Retain(row,1002);
            Check(broker.ApplyNext(1003)&&broker.TryTakeFeedback(out var withdrawn)&&withdrawn!.Stage==FeedbackStage.Rejected&&withdrawn.ReasonCode=="unsupported_action",
                "latest deck eligibility is rechecked before native execution of the queued order");
        }
    }
}

namespace SeaPower
{
    public sealed class PendingLaunchTask : FlightDeckTask
    {
        public Guid _uid=Guid.NewGuid();
        public bool launchAllowed,_isCancelled;
        public int _loadoutIndex;
        public DeckAircraftFixture VehicleType {get;}
        public int LaunchCount {get;}
        public DeckPhaseFixture _stateMachine;
        public PendingLaunchTask(DeckAircraftFixture type,int count,string state)
        {VehicleType=type;LaunchCount=count;_stateMachine=new DeckPhaseFixture {CurrentStateName=state};}
        public void AllowLaunchFunc(object? unused) {if (launchAllowed) throw new Exception("repeat launch");launchAllowed=true;}
    }
    public sealed class LaunchTask : FlightDeckTask { public bool CanRecover=true; }
    public sealed class RecoveryTask : FlightDeckTask {}
    public sealed class DeckPhaseFixture {public string CurrentStateName="";}
    public sealed class DeckFitFixture {public string DisplayName="ASW";}
    public sealed class DeckLaunchArgs {public int _vehicleIndex,_squadronIndex,_loadoutIndex,_launchCount;}
    public sealed class DeckSquadronFixture
    {
        public int Numbers;
        public List<string> Callsigns=new List<string>{"Patrol"};
    }
    public sealed class DeckAircraftFixture
    {
        public string _fileName,DisplayName;
        public int Numbers;
        public List<DeckFitFixture> Loadouts=new List<DeckFitFixture>{new DeckFitFixture()};
        public List<DeckSquadronFixture> Squadrons=new List<DeckSquadronFixture>();
        public DeckAircraftFixture(string id,string name,params int[] counts)
        {_fileName=id;DisplayName=name;foreach (int count in counts) {Numbers+=count;Squadrons.Add(new DeckSquadronFixture {Numbers=count});}}
    }
    public sealed class DeckQueueFixture
    {
        public List<object> FlightDeckTasks {get;}=new List<object>();
        public List<DeckAircraftFixture> _vehiclesOnBoard=new List<DeckAircraftFixture>();
        public bool LaunchesDisabled {get;set;}
        public bool LandingInProgress {get;set;}
        public ObjectBase? LastRecovered {get;private set;}
        public bool CanLaunchVehicle(DeckFitFixture fit,int count)=>count<=4;
        public bool CanForceRecover(ObjectBase aircraft)=>
            FlightDeckTasks.Find(item=>ReferenceEquals(((FlightDeckTask)item).Vehicle,aircraft)) is LaunchTask {CanRecover:true} or RecoveryTask;
        public bool TryForceRecover(ObjectBase aircraft)
        {
            if(!CanForceRecover(aircraft))return false;
            var task=(LaunchTask)FlightDeckTasks.Find(item=>ReferenceEquals(((FlightDeckTask)item).Vehicle,aircraft))!;
            task.CanRecover=false;
            LastRecovered=aircraft;
            return true;
        }
        public PendingLaunchTask createLaunchTask(DeckAircraftFixture vehicle,DeckFitFixture fit,DeckSquadronFixture squadron,string callsign,
            DeckLaunchArgs parameters,bool launch,float delay)
        {
            if (!launch || !float.IsNaN(delay) || !ReferenceEquals(vehicle,_vehiclesOnBoard[parameters._vehicleIndex]) ||
                !ReferenceEquals(squadron,vehicle.Squadrons[parameters._squadronIndex]) || !ReferenceEquals(fit,vehicle.Loadouts[parameters._loadoutIndex]))
                throw new Exception("not the stock explicit launch parameters");
            var task=new PendingLaunchTask(vehicle,parameters._launchCount,"HandleReadyUpTask") {launchAllowed=true};FlightDeckTasks.Add(task);return task;
        }
        public void abortLaunchTask(Guid uid,bool bulk)
        {
            if (bulk) throw new Exception("bulk abort");
            FlightDeckTasks.RemoveAll(t=>t is PendingLaunchTask launch && launch._uid==uid);
        }
    }
}
