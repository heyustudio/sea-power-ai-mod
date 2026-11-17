using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Threading;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.Adapter.Core;

/// <summary>
/// Bounded worker admission -> main-thread surface task application. Not installed/armed by the
/// observer. Only trusted adapter snapshots may enter Retain; transport command JSON enters Submit.
/// All decoding/hashing/copies stay on the worker. Native application rechecks the live registry.
/// One owner calls Retain/Submit/TakeFeedback; one main-thread owner calls ApplyNext.
/// </summary>
public sealed class SurfaceCommandBroker
{
    public const int MaximumRetainedSnapshots=16;
    private readonly object gate=new object();
    private readonly NativeSurfaceNavigation native;
    private readonly Queue<Entry> pending=new Queue<Entry>();
    private readonly Queue<CommandFeedback> feedback=new Queue<CommandFeedback>();
    private readonly Dictionary<long,Retained> snapshots=new Dictionary<long,Retained>();
    private readonly Queue<long> snapshotOrder=new Queue<long>();
    private Dictionary<string,Entry> history=new Dictionary<string,Entry>(StringComparer.Ordinal);
    private CommandLedger ledger=new CommandLedger();
    private Retained? latest;
    private Entry? activeNavigation;
    private CommandFeedback? stopOutcome;
    private SurfaceNavigationStatus owned=new SurfaceNavigationStatus();
    private bool applying,stopping;
    private int workerThread,mainThread;

    private sealed class Retained
    {
        public string Session="",Profile="";
        public long Scene,Objective,Sequence,Wall;
        public double Simulation;
        public Dictionary<string,OwnUnitObservation> Actors=new Dictionary<string,OwnUnitObservation>(StringComparer.Ordinal);
    }
    private sealed class Entry
    {
        public CommandEnvelope Command=null!;
        public string Fingerprint="";
        public long CapturedWall;
        public CommandFeedback Latest=null!;
    }
    public SurfaceCommandBroker(NativeSurfaceNavigation native) {this.native=native;}
    public bool HasPendingApplications {get {lock (gate) return pending.Count!=0 || applying;}}
    public int DiscardUnappliedAfterTransportFailure()
    {
        Thread(ref mainThread);lock (gate)
        {
            if (!stopping || applying) throw new InvalidOperationException("command_broker_not_stopped");
            int count=pending.Count;pending.Clear();return count;
        }
    }
    private static void Thread(ref int owner)
    {
        int current=System.Threading.Thread.CurrentThread.ManagedThreadId;Interlocked.CompareExchange(ref owner,current,0);
        if (owner!=current) throw new InvalidOperationException("command_broker_owner_thread_changed");
    }
    private static bool Same(StampedMessage row,Retained value)=>row.SessionId==value.Session && row.SceneGeneration==value.Scene &&
        row.ObjectiveGeneration==value.Objective && row.ExecutionProfileId==value.Profile;
    private static ActionCapability Copy(ActionCapability value)=>new ActionCapability {Availability=value.Availability,Reason=value.Reason};
    private static CommandFeedback Copy(CommandFeedback value)=>new CommandFeedback {SchemaVersion=value.SchemaVersion,SessionId=value.SessionId,
        SceneGeneration=value.SceneGeneration,ObjectiveGeneration=value.ObjectiveGeneration,ExecutionProfileId=value.ExecutionProfileId,
        CommandId=value.CommandId,ActorId=value.ActorId,TaskId=value.TaskId,Stage=value.Stage,ReasonCode=value.ReasonCode,
        SimulationSeconds=value.SimulationSeconds,MovementOwner=value.MovementOwner};

    public void Retain(ObservationEnvelope observation,long capturedWallMs)
    {
        Thread(ref workerThread);
        if (capturedWallMs<0 || ContractValidation.Observation(observation,true)!=null) throw new ArgumentException("invalid_trusted_command_snapshot");
        var retained=new Retained {Session=observation.SessionId,Profile=observation.ExecutionProfileId,Scene=observation.SceneGeneration,
            Objective=observation.ObjectiveGeneration,Sequence=observation.SnapshotSequence,Simulation=observation.SimulationSeconds,Wall=capturedWallMs};
        // Keep only detached bounded admission state, not contacts/native objects or mutable DTO aliases.
        foreach (var actor in observation.OwnUnits)
            retained.Actors.Add(actor.ActorId,new OwnUnitObservation {ActorId=actor.ActorId,Kind=actor.Kind,MovementOwner=actor.MovementOwner,
                FormationControl=actor.FormationControl,Navigation=Copy(actor.Navigation),MaximumWaypoints=actor.MaximumWaypoints,
                Speed=Copy(actor.Speed),MaximumSpeedKnots=actor.MaximumSpeedKnots,ExclusiveNavigationHandoff=Copy(actor.ExclusiveNavigationHandoff),CancelOwnTask=Copy(actor.CancelOwnTask)});
        lock (gate)
        {
            if (latest!=null && observation.SessionId==latest.Session && (observation.SnapshotSequence<=latest.Sequence || observation.SceneGeneration<latest.Scene ||
                (observation.SceneGeneration==latest.Scene && observation.SimulationSeconds<latest.Simulation) || capturedWallMs<latest.Wall))
                throw new InvalidOperationException("nonmonotonic_trusted_snapshot");
            if (latest==null || !Same(observation,latest))
            {
                snapshots.Clear();snapshotOrder.Clear();
                // Intent/profile revisions invalidate citations, not idempotency history or
                // already accepted native work. A caller cannot reuse an old ID in a new
                // objective revision to turn a duplicate into another native insertion.
                if (latest==null || observation.SessionId!=latest.Session || observation.SceneGeneration!=latest.Scene)
                {history=new Dictionary<string,Entry>(StringComparer.Ordinal);ledger=new CommandLedger();}
            }
            snapshots.Add(retained.Sequence,retained);snapshotOrder.Enqueue(retained.Sequence);latest=retained;
            if (snapshotOrder.Count>MaximumRetainedSnapshots) snapshots.Remove(snapshotOrder.Dequeue());
        }
    }

    private AdmissionContext Context(CommandEnvelope command,Retained current,long captured,long now)
    {
        var context=new AdmissionContext {SessionId=current.Session,SceneGeneration=current.Scene,ObjectiveGeneration=current.Objective,
            ExecutionProfileId=current.Profile,ActorId=command.ActorId,SourceSnapshotSequence=command.SourceSnapshotSequence,
            SourceSnapshotKnown=captured>=0 && now>=captured,SourceSnapshotWallAgeMs=now>=captured && captured>=0 ? now-captured : long.MaxValue,
            CurrentSimulationSeconds=current.Simulation};
        foreach (string id in current.Actors.Keys) context.ControlledActorIds.Add(id);
        if (current.Actors.TryGetValue(command.ActorId,out var actor) && actor.Kind==UnitKind.Surface)
        {
            context.Navigation=actor.Navigation;context.MaximumWaypoints=Math.Min(1,actor.MaximumWaypoints);context.Speed=actor.Speed;
            context.ActorMaximumSpeedKnots=actor.MaximumSpeedKnots;context.CancelOwnTask=actor.CancelOwnTask;
            context.ExclusiveNavigationHandoff=actor.ExclusiveNavigationHandoff;context.MovementOwner=actor.MovementOwner;context.FormationControl=actor.FormationControl;
            if (owned.ActorId==command.ActorId && owned.SceneGeneration==command.SceneGeneration && owned.CanCancelSafely) context.ActorOwnedTaskIds.Add(owned.TaskId);
        }
        return context;
    }
    private static CommandFeedback Outcome(CommandEnvelope command,FeedbackStage stage,string reason,double simulation,string? task=null)=>
        new CommandFeedback {SchemaVersion=command.SchemaVersion,SessionId=command.SessionId,SceneGeneration=command.SceneGeneration,ObjectiveGeneration=command.ObjectiveGeneration,
            ExecutionProfileId=command.ExecutionProfileId,CommandId=command.CommandId,ActorId=command.ActorId,TaskId=task,Stage=stage,
            ReasonCode=reason,SimulationSeconds=simulation,MovementOwner=MovementOwner.Unknown};

    // Malformed payloads have no safe command identity to acknowledge: terminate the channel.
    public CommandFeedback Submit(byte[] payload,long nowMs)
    {
        Thread(ref workerThread);
        if (nowMs<0) throw new ArgumentOutOfRangeException(nameof(nowMs));
        var command=ContractJson.Decode<CommandEnvelope>(payload);
        byte[] canonical=ContractJson.Encode(command);string fingerprint;
        using (var sha=SHA256.Create()) fingerprint=BitConverter.ToString(sha.ComputeHash(canonical)).Replace("-","").ToLowerInvariant();
        lock (gate)
        {
            if (ContractValidation.Feedback(Outcome(command,FeedbackStage.Rejected,"command_not_admitted",latest?.Simulation ?? 0))!=null)
                throw new InvalidDataException("unacknowledgeable_command_identity");
            if (latest==null || !Same(command,latest))
            {
                var rejected=Outcome(command,FeedbackStage.Rejected,"stale_session_or_profile",latest?.Simulation ?? 0);
                if (latest!=null)
                {
                    // This is the current adapter's rejection, not authority to switch the
                    // consumer into a caller-asserted session/profile/lifecycle.
                    rejected.SessionId=latest.Session;rejected.SceneGeneration=latest.Scene;rejected.ObjectiveGeneration=latest.Objective;rejected.ExecutionProfileId=latest.Profile;
                }
                return rejected;
            }
            if (history.TryGetValue(command.CommandId,out var previous))
                return previous.Fingerprint==fingerprint ? Copy(previous.Latest) : Outcome(command,FeedbackStage.Rejected,"command_id_conflict",latest.Simulation);
            if (stopping) return Outcome(command,FeedbackStage.Rejected,"command_broker_stopping",latest.Simulation);
            long captured=snapshots.TryGetValue(command.SourceSnapshotSequence,out var cited) ? cited.Wall : -1;
            string? error=ContractValidation.Command(command,Context(command,latest,captured,nowMs));
            if (command.Kind==CommandKind.SetSpeed) error="speed_backend_not_implemented";
            if (command.Kind==CommandKind.Navigate && command.NavigationPolicy!=NavigationPolicy.AllowNativeTacticalDeviations) error="exclusive_handoff_not_supported";
            if (pending.Count+(applying ? 1 : 0)>=ContractValidation.MaximumCommandQueue) error="command_queue_full";
            // Conservatively retain all 256 IDs for this lifecycle. Never recycle an accepted
            // command ID or evict in-flight work to admit more traffic.
            if (ledger.Register(command.CommandId,fingerprint,nowMs,long.MaxValue)!=LedgerRegistration.New)
                return Outcome(command,FeedbackStage.Rejected,"command_history_full",latest.Simulation);
            var entry=new Entry {Command=command,Fingerprint=fingerprint,CapturedWall=captured,
                Latest=Outcome(command,error==null ? FeedbackStage.Queued : FeedbackStage.Rejected,error ?? "worker_checked_not_applied",latest.Simulation)};
            history.Add(command.CommandId,entry);
            if (error==null) pending.Enqueue(entry);
            return Copy(entry.Latest);
        }
    }

    public bool ApplyNext(long nowMs)
    {
        Thread(ref mainThread);Entry entry;Retained current;string? rejection;
        lock (gate)
        {
            // Reserve reliable feedback capacity BEFORE a native mutation, never drop an outcome.
            if (applying || pending.Count==0 || feedback.Count==ContractValidation.MaximumCommandQueue || latest==null) return false;
            applying=true;entry=pending.Dequeue();current=latest;
            rejection=stopping ? "stopped_before_native_admission" : ContractValidation.Command(entry.Command,Context(entry.Command,current,entry.CapturedWall,nowMs));
        }
        CommandFeedback result=Outcome(entry.Command,FeedbackStage.Rejected,"native_application_not_completed",current.Simulation);
        try
        {
            var command=entry.Command;
            double simulation=current.Simulation;
            if (rejection==null && !native.CheckCommandBoundary(command,out simulation,out string boundaryReason)) rejection=boundaryReason;
            if (rejection!=null) result=Outcome(command,FeedbackStage.Rejected,rejection,simulation);
            else if (command.Kind==CommandKind.Navigate)
            {
                bool admitted=native.TryStart(command.SceneGeneration,command.ActorId,command.Waypoints![0],out string task,out string reason);
                result=Outcome(command,admitted ? FeedbackStage.TaskAdmitted : task.Length>0 ? FeedbackStage.Interrupted : FeedbackStage.Rejected,
                    reason,simulation,task.Length==0 ? null : task);
                if (task.Length>0) lock (gate) activeNavigation=entry;
            }
            else
            {
                bool cancelled=native.TryCancel(command.TargetTaskId!,out string reason);
                result=Outcome(command,cancelled ? FeedbackStage.Cancelled : FeedbackStage.Rejected,reason,simulation,command.TargetTaskId);
                if (cancelled) lock (gate)
                {
                    if (activeNavigation!=null) activeNavigation.Latest=Outcome(activeNavigation.Command,FeedbackStage.Cancelled,reason,simulation,command.TargetTaskId);
                    activeNavigation=null;
                }
            }
            var inspection=native.Inspect();
            lock (gate) owned=inspection;
        }
        catch (Exception exception) when (!(exception is OutOfMemoryException))
        {result=Outcome(entry.Command,result.TaskId==null ? FeedbackStage.Rejected : FeedbackStage.Interrupted,
            "native_application_fault_cleanup_unconfirmed",current.Simulation,result.TaskId);}
        lock (gate) {entry.Latest=result;feedback.Enqueue(result);applying=false;}
        return true;
    }
    public bool TryTakeFeedback(out CommandFeedback? value)
    {
        Thread(ref workerThread);lock (gate)
        {
            if (feedback.Count>0) value=Copy(feedback.Dequeue());
            else {value=stopOutcome==null ? null : Copy(stopOutcome);stopOutcome=null;}
            return value!=null;
        }
    }
    public bool PollNative()
    {
        Thread(ref mainThread);Entry entry;
        lock (gate)
        {
            if (stopping || applying || activeNavigation==null || feedback.Count==ContractValidation.MaximumCommandQueue) return false;
            entry=activeNavigation;
        }
        var inspection=native.Inspect();
        double simulation=native.TryReadOwnedClock(out double now) ? now : entry.Latest.SimulationSeconds;
        CommandFeedback? update=null;
        bool retired=false;
        if (inspection.NativeTaskPresenceKnown && !inspection.NativeTaskPresent)
        {
            retired=native.TryRetireAbsent(out string reason);
            update=Outcome(entry.Command,FeedbackStage.Interrupted,reason,simulation,entry.Latest.TaskId);
        }
        else if (inspection.MovementOwner!=MovementOwner.NativeRoute || !inspection.NativeTaskPresenceKnown || !inspection.RetainedRouteIntact ||
            (inspection.State==OwnedTaskState.NativeRunning && !inspection.CommandPositionMatches))
        {
            // Default-only profile: observe interruption, then release only our still-owned
            // task. Never force the native controller back to Default or resend the waypoint.
            retired=native.TryStopOwned(out _);
            update=Outcome(entry.Command,FeedbackStage.Interrupted,retired ? "native_interruption_exact_task_released" : "native_interruption_cleanup_unconfirmed",simulation,entry.Latest.TaskId);
            if (!retired) lock (gate) stopping=true;
        }
        else if (inspection.State==OwnedTaskState.NativeRunning &&
            (entry.Latest.Stage!=FeedbackStage.NativeTaskRunning || entry.Latest.ReasonCode!=inspection.ReasonCode))
        {
            update=Outcome(entry.Command,FeedbackStage.NativeTaskRunning,inspection.ReasonCode,simulation,inspection.TaskId);
            update.MovementOwner=inspection.MovementOwner;
        }
        if (update==null) return false;
        var after=native.Inspect();
        lock (gate)
        {
            owned=after;entry.Latest=update;feedback.Enqueue(update);
            if (retired) activeNavigation=null;
        }
        return true;
    }
    // Main-thread explicit stop: prevent further admission first, then release only our exact
    // native resource. Caller must retain/report an unconfirmed cleanup and drain queued outcomes;
    // disconnecting a transport is not itself proof that accepted native work was cancelled.
    public bool TryStop(out string reason)
    {
        Thread(ref mainThread);Entry? entry;lock (gate) {stopping=true;entry=activeNavigation;}
        double simulation=native.TryReadOwnedClock(out double now) ? now : entry?.Latest.SimulationSeconds ?? 0;
        bool stopped=native.TryStopOwned(out reason);
        var after=native.Inspect();
        lock (gate)
        {
            owned=after;
            if (entry!=null && stopOutcome==null)
            {
                // One reserved terminal slot makes stop cleanup independent of a full normal
                // outcome queue, without losing the exact accepted-work termination result.
                var stage=stopped && reason=="exact_native_task_absence_confirmed" ? FeedbackStage.Cancelled : FeedbackStage.Interrupted;
                stopOutcome=Outcome(entry.Command,stage,reason,simulation,entry.Latest.TaskId);entry.Latest=stopOutcome;
            }
            if (stopped) activeNavigation=null;
        }
        return stopped;
    }
}
