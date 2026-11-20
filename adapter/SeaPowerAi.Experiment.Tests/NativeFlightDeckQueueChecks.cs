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
            var report=queue.Observe(deck,1,"actor-1")!;command.SettingValue=report.OwnedPending[0].LaunchId;
            Check(report.PendingCount==3 && report.OwnedPending.Length==1 && !queue.Cancel(other,command),"foreign deck cannot use a pending ID");
            command.ActorId="actor-2";Check(!queue.Cancel(deck,command),"exact result cannot be reused under another actor");
            command.ActorId="actor-1";Check(queue.Cancel(deck,command) && !queue.Cancel(deck,command),"cancel only one exact pending request");
            Check(deck.FlightDeckTasks.Count==2 && ReferenceEquals(deck.FlightDeckTasks[0],prepared) && queue.Observe(deck,1,"actor-1")!.OwnedPending.Length==0,
                "scenario groups are preserved and retained receipt retires on absence");
        }
    }
}

namespace SeaPower
{
    public sealed class PendingLaunchTask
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
    public sealed class LaunchTask {}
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
        public bool CanLaunchVehicle(DeckFitFixture fit,int count)=>count<=4;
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
