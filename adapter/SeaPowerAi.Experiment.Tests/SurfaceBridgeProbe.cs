using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Reflection;
using System.Text.Json;
using System.Threading;
using SeaPowerAi.Adapter.Core;

namespace SeaPowerAi.Experiment.Tests;

public static class SurfaceBridgeProbe
{
    public static int Run(bool objectives=false,bool briefing=false)
    {
        Thread? worker=null;bool failed=false;
        using var jobs=new BlockingCollection<Action<SurfaceBridgePublisher>>(1);
        using var ready=new ManualResetEvent(false);using var done=new AutoResetEvent(false);
        try
        {
            string input=Console.ReadLine() ?? throw new Exception("missing_private_bootstrap");
            if (input.Length>256) throw new Exception("bootstrap_limit");
            int port;byte[] key;
            using (var json=JsonDocument.Parse(input))
            {port=json.RootElement.GetProperty("port").GetInt32();key=json.RootElement.GetProperty("key").GetBytesFromBase64();}
            var clock=Stopwatch.StartNew();var world=PlayerObservationChecks.World();world._taskforceUnits.Clear();
            var ship=new SeaPower.Vessel();world._taskforceUnits.Add(ship);
            if (objectives)
            {
                SeaPower.Singleton<SeaPower.MissionManager>.Exists=true;SeaPower.MissionManager.Fixture=new SeaPower.MissionManager();
                SeaPower.MissionManager.Fixture.Objectives.Add(new SeaPower.MissionManager.MissionObjective {ShownText="Retain the released transit objective.",CompleteOnMissionEnd=true});
                SeaPower.MissionManager.Fixture.Objectives.Add(new SeaPower.MissionManager.MissionObjective {ShownText="private_hidden_future_goal",Hidden=true});
            }
            if (briefing)
            {
                SeaPower.Singleton<SeaPower.EventLog>.Exists=true;SeaPower.EventLog.Fixture=new SeaPower.EventLog();
                SeaPower.EventLog.Fixture.MissionBriefing.Value="Defend the assigned transit area.";
            }
            // Authored native doubles only; no game assembly/runtime is loaded by this probe.
            var source=new NativePlayerObservationSource(Assembly.GetExecutingAssembly(),"authored-surface-bridge",allowSurfaceCommands:true,capturePlayerObjectives:objectives,captureMissionBriefing:briefing);
            var navigation=new NativeSurfaceNavigation(Assembly.GetExecutingAssembly(),source,requireExplicitSelection:true);
            var broker=new SurfaceCommandBroker(navigation);
            var first=source.Capture(clock.ElapsedMilliseconds);
            if (!navigation.TrySelectActor(first.SceneGeneration,first.Observation!.OwnUnits[0].ActorId,out _)) throw new Exception("fixture_actor_selection");
            first=source.Capture(clock.ElapsedMilliseconds);navigation.ProjectCapabilities(first.Observation!);
            worker=new Thread(()=>
            {
                try
                {
                    using var publisher=new SurfaceBridgePublisher(port,key,broker,()=>clock.ElapsedMilliseconds);
                    ready.Set();
                    foreach (var job in jobs.GetConsumingEnumerable()) {job(publisher);done.Set();}
                }
                catch (Exception) {failed=true;ready.Set();done.Set();}
            }) {IsBackground=true,Name="SeaPowerAi.AuthoredSurfaceProbe.Worker"};
            worker.Start();
            if (!ready.WaitOne(5000) || failed) throw new Exception("probe_worker_start");
            Array.Clear(key,0,key.Length);
            void Work(Action<SurfaceBridgePublisher> job)
            {
                jobs.Add(job);
                if (!done.WaitOne(8000) || failed) throw new Exception("probe_worker_operation");
            }
            Work(p=>p.Publish(first));
            if (Console.ReadLine()!="apply") throw new Exception("missing_apply_control");
            Work(p=>{if (!p.WaitForCommand(5000)) throw new Exception("missing_command");p.Pump();});
            if (!broker.ApplyNext(clock.ElapsedMilliseconds)) throw new Exception("not_queued");
            var nativeTask=(SeaPower.GoToWaypointTask)((NodeCanvas.BehaviourTrees.ActionNode)ship._userRoot.outConnections[0].targetNode).task;
            nativeTask.status=NodeCanvas.Framework.Status.Running;ship.CommandPosition=nativeTask._waypointGeoPos.value;
            broker.PollNative();
            var running=source.Capture(clock.ElapsedMilliseconds);navigation.ProjectCapabilities(running.Observation!);Work(p=>p.Publish(running));
            if (Console.ReadLine()!="cancel") throw new Exception("missing_cancel_control");
            Work(p=>{if (!p.WaitForCommand(5000)) throw new Exception("missing_cancel");p.Pump();});
            if (!broker.ApplyNext(clock.ElapsedMilliseconds) || ship._userRoot.outConnections.Count!=0) throw new Exception("cancel_not_confirmed");
            var cancelled=source.Capture(clock.ElapsedMilliseconds);navigation.ProjectCapabilities(cancelled.Observation!);Work(p=>p.Publish(cancelled));
            if (Console.ReadLine()!="stop" || !broker.TryStop(out _)) throw new Exception("missing_safe_stop");
            var marker=source.Invalidate();Work(p=>{p.Publish(marker);p.Complete();});
            jobs.CompleteAdding();if (!worker.Join(5000) || failed) throw new Exception("probe_worker_shutdown");
            Console.WriteLine("surface_probe_ok");return 0;
        }
        catch (Exception) {Console.WriteLine("surface_probe_failed");return 1;}
        finally {jobs.CompleteAdding();worker?.Join(8000);}
    }
}
