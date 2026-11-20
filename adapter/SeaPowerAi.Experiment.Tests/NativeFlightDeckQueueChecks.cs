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
            var foreign=new SeaPower.PendingLaunchTask();deck.FlightDeckTasks.Add(foreign);
            var queue=new NativeFlightDeckQueue(Assembly.GetExecutingAssembly(),typeof(SeaPower.DeckQueueFixture),typeof(object),typeof(object),typeof(object),typeof(object));
            var command=new CommandEnvelope {ActorId="actor-1",SceneGeneration=1,AircraftId="plane",LoadoutId="loadout-0",AircraftCount=1};
            var supplied=new object();
            Check(queue.Launch(deck,supplied,supplied,supplied,"Test",supplied,command),"stock launch path returns exact pending task");
            var report=queue.Observe(deck,1,"actor-1")!;command.SettingValue=report.OwnedPending[0].LaunchId;
            Check(report.PendingCount==2 && report.OwnedPending.Length==1 && !queue.Cancel(other,command),"foreign deck cannot use a pending ID");
            command.ActorId="actor-2";Check(!queue.Cancel(deck,command),"exact result cannot be reused under another actor");
            command.ActorId="actor-1";Check(queue.Cancel(deck,command) && !queue.Cancel(deck,command),"cancel only one exact pending request");
            Check(deck.FlightDeckTasks.Count==1 && ReferenceEquals(deck.FlightDeckTasks[0],foreign) && queue.Observe(deck,1,"actor-1")!.OwnedPending.Length==0,
                "foreign preparation is preserved and retained receipt retires on absence");
        }
    }
}

namespace SeaPower
{
    public sealed class PendingLaunchTask {public Guid _uid=Guid.NewGuid();}
    public sealed class LaunchTask {}
    public sealed class DeckQueueFixture
    {
        public List<object> FlightDeckTasks {get;}=new List<object>();
        public bool LandingInProgress {get;set;}
        public PendingLaunchTask createLaunchTask(object vehicle,object fit,object squadron,string callsign,object parameters,bool launch,float delay)
        {
            if (!launch || !float.IsNaN(delay)) throw new Exception("not the stock explicit launch parameters");
            var task=new PendingLaunchTask();FlightDeckTasks.Add(task);return task;
        }
        public void abortLaunchTask(Guid uid,bool bulk)
        {
            if (bulk) throw new Exception("bulk abort");
            FlightDeckTasks.RemoveAll(t=>t is PendingLaunchTask launch && launch._uid==uid);
        }
    }
}
