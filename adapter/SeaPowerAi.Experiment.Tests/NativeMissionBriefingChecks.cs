using System;
using System.Reflection;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.Experiment.Tests
{
    public static class NativeMissionBriefingChecks
    {
        private static void Check(bool value,string name) {if (!value) throw new Exception("Native briefing: "+name);}
        public static void Run()
        {
            SeaPower.Singleton<SeaPower.EventLog>.Exists=true;
            SeaPower.EventLog.Fixture=new SeaPower.EventLog();
            string text=new string('x',127)+"\U0001f6a2\nNative side orders.";
            SeaPower.EventLog.Fixture.MissionBriefing.Value=text;
            var reader=new NativeMissionBriefingReader(Assembly.GetExecutingAssembly());
            var first=reader.Capture();long revision=reader.Revision;
            Check(first.Known && string.Concat(first.TextChunks)==text && first.TextChunks[0].Length==127,"cached side text captured without UI, preserving Unicode");
            reader.Capture();Check(reader.Revision==revision,"unchanged cache does not invalidate decisions");
            Check(ContractValidation.Briefing(ContractJson.Decode<MissionBriefing>(ContractJson.Encode(first)))==null,"text crosses existing bounded DTO codec");
            SeaPower.Singleton<SeaPower.EventLog>.Exists=false;
            Check(!reader.Capture().Known,"missing cache is unknown, never auto-created or replaced with prior text");
            SeaPower.Singleton<SeaPower.EventLog>.Exists=true;
            SeaPower.EventLog.Fixture.MissionBriefing.Value=new string('x',8193);
            Check(!reader.Capture().Known,"oversized native text is not silently truncated into different orders");

            var side=PlayerObservationChecks.World();side._taskforceUnits.Clear();var ship=new SeaPower.Vessel();side._taskforceUnits.Add(ship);
            SeaPower.EventLog.Fixture.MissionBriefing.Value="Initial mission assignment.";
            var source=new NativePlayerObservationSource(Assembly.GetExecutingAssembly(),"authored-headless-intent",allowSurfaceCommands:true,captureMissionBriefing:true);
            var snapshot=source.Capture().Observation!;
            var executor=new NativeSurfaceNavigation(Assembly.GetExecutingAssembly(),source,requireExplicitSelection:true);
            executor.TrySelectActor(snapshot.SceneGeneration,snapshot.OwnUnits[0].ActorId,out _);
            var capture=source.Capture();snapshot=capture.Observation!;executor.ProjectCapabilities(snapshot);
            var broker=new SurfaceCommandBroker(executor);broker.Retain(snapshot,1000);
            Check(snapshot.PlayerObjectives==null && snapshot.MissionBriefing!.Known && snapshot.ObjectiveGeneration==1,"briefing-only feature supplies intent without UI/objective opt-in");
            Check(broker.Submit(ContractJson.Encode(SurfaceCommandBrokerChecks.Command(snapshot)),1001).Stage==FeedbackStage.Queued,"current intent can authorize an ordinary task");
            SeaPower.EventLog.Fixture.MissionBriefing.Value="Assignment changed during planning.";
            broker.ApplyNext(1002);
            Check(broker.TryTakeFeedback(out var result) && result!.Stage==FeedbackStage.Rejected && ship._userRoot.AddCalls==0,"changed native orders invalidate queued work at the existing application boundary");
            var updated=source.Capture().Observation!;
            Check(updated.ObjectiveGeneration==2 && updated.SceneGeneration==snapshot.SceneGeneration && updated.ExecutionProfileId==snapshot.ExecutionProfileId,"intent revision preserves actor/scene/profile lifetime");
            source.Invalidate();SeaPower.EventLog.Fixture.MissionBriefing.Value="";
            Check(!source.Capture().Observation!.MissionBriefing!.Known,"new scene never restores an old briefing from adapter memory");
            Console.WriteLine("Native mission briefing checks passed (authored native cache; no UI/game/model).");
        }
    }
}
namespace SeaPower
{
    public sealed class BriefingTextValue {public string Value {get;set;}="";}
    public sealed class EventLog
    {
        public static EventLog Fixture=new EventLog();
        public BriefingTextValue MissionBriefing {get;}=new BriefingTextValue();
        public object AllIntelligence=>throw new Exception("future intelligence is not mission briefing");
    }
}
