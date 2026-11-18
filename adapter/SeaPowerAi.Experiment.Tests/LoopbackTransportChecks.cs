using System;
using System.Text;
using System.Text.Json;
using SeaPowerAi.Transport;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;
using System.Reflection;

namespace SeaPowerAi.Experiment.Tests;

public static class LoopbackTransportChecks
{
    private static int assertions;
    private static void Check(bool value,string name) {assertions++;if (!value) throw new Exception("Transport invariant: "+name);}
    public static void Run()
    {
        foreach (WireKind kind in Enum.GetValues(typeof(WireKind)))
        {
            var input=new byte[] {1,2,3};var message=new WireMessage(kind,input);input[0]=255;
            Check(message.CopyPayload()[0]==1,"immutable caller buffer "+kind);
            var copy=message.CopyPayload();copy[0]=99;Check(message.CopyPayload()[0]==1,"immutable returned buffer "+kind);
            try {new WireMessage(kind,new byte[WireMessage.Limit(kind)+1]);throw new Exception("Expected size refusal");}
            catch (ArgumentException) {Check(true,"per-kind cap "+kind);}
        }
        try {new WireMessage((WireKind)99,new byte[] {1});throw new Exception("Expected kind refusal");}
        catch (ArgumentException) {Check(true,"unknown kind rejected");}
        // Synthetic non-secret structural key only. Real interop keys arrive through stdin,
        // generated in the parent process; never argv, stdout, exceptions or run artifacts.
        using (var client=new LoopbackClient(1,new byte[32]))
        {
            Check(client.WaitForDrain(0),"empty unsent queue is drained");
            for (int i=0;i<64;i++) Check(client.TryPublish(new WireMessage(WireKind.Feedback,new byte[] {1})),"bounded reliable enqueue");
            Check(!client.TryPublish(new WireMessage(WireKind.Feedback,new byte[] {1})),"queue backpressure without eviction");
            Check(!client.WaitForDrain(0),"pending reliable bytes are not drained before a worker sends them");
            for (int i=0;i<100;i++) Check(client.TryPublish(new WireMessage(WireKind.Observation,new byte[] {1})),"latest observation replacement");
            Check(!client.TryTakeCommand(out var absent) && absent==null,"cheap empty main-thread take");
            try {client.TryPublish(new WireMessage(WireKind.Command,new byte[] {1}));throw new Exception("Expected direction refusal");}
            catch (ArgumentException) {Check(true,"adapter cannot send caller commands as observations");}
            client.RequestStop();Check(client.WaitForStop(0),"stop before Start closes without I/O");
            Check(!client.WaitForDrain(0),"shutdown wakes drain wait but never claims discarded bytes were sent");
            Check(!client.TryPublish(new WireMessage(WireKind.Observation,new byte[] {1})),"terminal client cannot reopen");
            try {client.Start();throw new Exception("Expected restart refusal");}
            catch (InvalidOperationException) {Check(true,"no automatic reconnect");}
        }
        Console.WriteLine("Managed transport invariants passed: "+assertions+" (no game/model/external network).");
    }

    public static int Probe()
    {
        // The entire bootstrap is private stdin; never echo it, even on failure.
        LoopbackClient? client=null;
        try
        {
            string input=Console.ReadLine() ?? throw new Exception("missing_private_bootstrap");
            if (input.Length>256) throw new Exception("bootstrap_limit");
            using (var bootstrap=JsonDocument.Parse(input))
            {
                int port=bootstrap.RootElement.GetProperty("port").GetInt32();
                byte[] key=bootstrap.RootElement.GetProperty("key").GetBytesFromBase64();
                client=new LoopbackClient(port,key);Array.Clear(key,0,key.Length);
            }
            client.TryPublish(new WireMessage(WireKind.Observation,Encoding.UTF8.GetBytes("obsolete")));
            client.TryPublish(new WireMessage(WireKind.Profile,Encoding.UTF8.GetBytes("probe-profile")));
            client.TryPublish(new WireMessage(WireKind.Observation,Encoding.UTF8.GetBytes("probe-snapshot")));
            client.Start();
            if (!client.WaitForCommand(5000) || !client.TryTakeCommand(out var command) || Encoding.UTF8.GetString(command!.CopyPayload())!="probe-command")
                throw new Exception("command_not_received");
            if (!client.TryPublish(new WireMessage(WireKind.Feedback,Encoding.UTF8.GetBytes("probe-feedback")))) throw new Exception("feedback_backpressure");
            if (!client.WaitForCommand(5000) || !client.TryTakeCommand(out command) || Encoding.UTF8.GetString(command!.CopyPayload())!="probe-stop")
                throw new Exception("stop_not_received");
            client.RequestStop();if (!client.WaitForStop(5000)) throw new Exception("shutdown_timeout");
            if (client.FailureReason!=null) throw new Exception("worker_failure");
            Console.WriteLine("probe_ok");return 0;
        }
        catch (Exception) {Console.WriteLine("probe_failed");return 1;}
        finally {client?.RequestStop();if (client!=null && client.WaitForStop(5000)) client.Dispose();}
    }

    public static int ReadOnlyProbe()
    {
        ReadOnlyBridgePublisher? publisher=null;
        try
        {
            string input=Console.ReadLine() ?? throw new Exception("missing_private_bootstrap");
            if (input.Length>256) throw new Exception("bootstrap_limit");
            using (var bootstrap=JsonDocument.Parse(input))
            {
                byte[] key=bootstrap.RootElement.GetProperty("key").GetBytesFromBase64();
                try {publisher=new ReadOnlyBridgePublisher(bootstrap.RootElement.GetProperty("port").GetInt32(),key);}
                finally {Array.Clear(key,0,key.Length);}
            }
            var world=PlayerObservationChecks.World();var track=(SeaPower.Vehicle)world.PlottingTable.Vehicles[0]!;
            track.Identified.Value=true;track.CachedClass=new SeaPower.SourcedProperty<string>("private_fixture_species");
            var metadata=new SeaPower.SimpleObjectParameters();metadata._variants["Default"]=new SeaPower.VariantInfo("Whale",detail:"Humpback whale");
            SeaPower.UnitMetadataProvider.Cache[("biologic","private_fixture_species")]=metadata;
            track.ReportedRelation=SeaPower.RelationsState.Neutral;track._detTrackHasComponent=true;track._detTrackEpochLive=28;
            track.ErrorEllipse=new SeaPower.EllipseDisplay {SemiMajorAxis=.2f,SemiMinorAxis=.025f,Heading=37};
            PlayerReportedMotionChecks.ConfigureShared(PlayerReportedMotionChecks.Configure(world,track),track);
            var source=new NativePlayerObservationSource(Assembly.GetExecutingAssembly(),"authored-bridge-session");
            publisher.Publish(source.Capture());
            if (Console.ReadLine()!="stop") throw new Exception("missing_host_stop");
            publisher.Publish(source.Invalidate());publisher.Complete();
            publisher.Complete(); // Idempotent normal completion; Dispose is also repeatable.
            Console.WriteLine("readonly_probe_ok");return 0;
        }
        catch (Exception) {Console.WriteLine("readonly_probe_failed");return 1;}
        finally {publisher?.Dispose();}
    }
}
