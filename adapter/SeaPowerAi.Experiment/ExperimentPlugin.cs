using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using BepInEx;
using UnityEngine;

namespace SeaPowerAi.Experiment;

/// <summary>Explicitly armed, bounded diagnostic. No transport, inference, enemy observations or automatic install.</summary>
[BepInPlugin("studio.heyu.seapower.ai.experiment", "Sea Power AI execution experiment", "0.4.0")]
public sealed class ExperimentPlugin : BaseUnityPlugin
{
    private const string SupportedHash = "eeced41ce3be33f63d640990dafe8f9206c2826529cd1a35375ea54366439468";
    private const BindingFlags All = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static | BindingFlags.FlattenHierarchy;
    private readonly Queue<Sample> queue = new Queue<Sample>();
    private readonly AutoResetEvent wake = new AutoResetEvent(false);
    private readonly Dictionary<string, MemberInfo> members = new Dictionary<string, MemberInfo>();
    private readonly long[] frameBins = new long[1001];
    private volatile bool healthy;
    private volatile bool stopping;
    private Thread? writer;
    private Assembly? game;
    private Type? globals, clock, saves, dm;
    private FlagLease? lease;
    private ReferenceSlotLease? classificationGate;
    private string profile = "native-ai-execution-v0", handoffResult = "not-requested";
    private string mode = "disabled", output = "", actorKind = "Vessel";
    private string missionPath = "", missionHash = "";
    private bool exitWhenDone;
    private double nextSample, started, duration, firstMissionTime = -1, firstRunningWall = -1;
    private double lastSimulation;
    private long frames, mainTicks, maxMainTicks;
    private object? mission, actor, ownedTask, ownedRoot;
    private MemberInfo? taskStatus;
    private MethodInfo? currentRudder;
    private OperationMetrics? operationMetrics;
    private double nextMetricsExport;
    private bool insideUpdate;
    private Sample? pendingStop;
    private double? targetLatitude, targetLongitude;
    private bool IsHandoff => mode == "handoff-sequence" || mode == "handoff-route-sequence";
    private bool IsSequence => mode == "sequence" || IsHandoff;
    private bool IsDriver => mode == "driver" || IsSequence;
    private bool issued, cancelled, finished;
    private int dropped;

    private sealed class Unit
    {
        public string Id = "", Kind = "", State = "", Order = "", Weapons = "", Emcon = "";
        public float X, Y, Z, Speed, Heading;
        public double? Rudder;
        public bool Torpedo, Missile;
    }
    private sealed class Sample
    {
        public string Event = "sample", Detail = "", Mode = "", OwnedTaskStatus = "none", Profile = "", HandoffResult = "";
        public double? TargetLatitude, TargetLongitude;
        public double Wall, Simulation, Compression, P95FrameMs, MaxMainMs;
        public long Frames, MainTicks, Heap;
        public int Gc0, Gc1, Gc2, Dropped, OwnCount, ScreenWidth, ScreenHeight, NativeTaskCount;
        public bool NativeFlag, Lease, ClassificationGate, OwnedTaskPresent, CommandPositionMatches, ExternalCourseCommand;
        public Unit[] Units = Array.Empty<Unit>();
        public long[] FrameBins = Array.Empty<long>();
        public OperationMetricsSnapshot? Metrics;
    }

    private void Awake()
    {
        mode = Environment.GetEnvironmentVariable("SPAI_NATIVE_EXPERIMENT") ?? "disabled";
        output = Environment.GetEnvironmentVariable("SPAI_EXPERIMENT_OUTPUT") ?? "";
        if (mode == "disabled") { enabled = false; return; }
        if ((mode != "observe" && mode != "native" && !IsDriver) || output.Length == 0)
        { enabled = false; return; }
        if (mode != "observe" && Environment.GetEnvironmentVariable("SPAI_SIDE_WIDE_CONSENT") != "yes")
        { enabled = false; return; }
        actorKind = Environment.GetEnvironmentVariable("SPAI_ACTOR_KIND") ?? "Vessel";
        if (IsHandoff)
        {
            if (actorKind != "Submarine" || Environment.GetEnvironmentVariable("SPAI_CLASSIFICATION_HANDOFF_CONSENT") != "yes")
            { enabled = false; return; }
            profile = mode == "handoff-sequence" ? "native-ai-classification-handoff-v1" : "native-ai-classification-route-v2";
        }
        missionPath = Environment.GetEnvironmentVariable("SPAI_EXPERIMENT_MISSION") ?? "";
        missionHash = Environment.GetEnvironmentVariable("SPAI_MISSION_SHA256") ?? "";
        exitWhenDone = Environment.GetEnvironmentVariable("SPAI_EXIT_WHEN_DONE") == "yes";
        if (actorKind != "Vessel" && actorKind != "Submarine") { enabled = false; return; }
        double requested;
        duration = double.TryParse(Environment.GetEnvironmentVariable("SPAI_EXPERIMENT_SECONDS"), NumberStyles.Float,
            CultureInfo.InvariantCulture, out requested) ? Math.Max(10, Math.Min(600, requested)) : 120;
        foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies())
            if (assembly.GetName().Name == "Seapower-Scripts") game = assembly;
        if (game == null) { enabled = false; return; }
        globals = game.GetType("SeaPower.Globals", true); clock = game.GetType("SeaPower.GameTime", true);
        saves = game.GetType("SeaPower.SaveLoadManager", true); dm = game.GetType("SeaPower.DM", true);
        var flag = dm!.GetField("_subAIAppliesToPlayer", All)!;
        lease = new FlagLease(() => (bool)flag.GetValue(null), value => flag.SetValue(null, value));
        started = Time.realtimeSinceStartupAsDouble;
        if (Environment.GetEnvironmentVariable("SPAI_OPERATION_METRICS") == "yes")
        {
            operationMetrics = new OperationMetrics(ThreadAllocationCounter.ForRuntime());
            nextMetricsExport = started + 5;
        }
        writer = new Thread(WriteLoop) { IsBackground = true, Name = "SeaPowerAi.Experiment.Writer" };
        writer.Start();
        Enqueue(new Sample { Event = "boot", Mode = mode, Detail = profile + "; whole player side; no wire/planner patches; hash validation pending" });
    }

    // Member discovery is cached; Unity/game access occurs only on the main thread at the 1 Hz capture boundary.
    private object? Read(object? instance, Type type, string name)
    {
        string key = type.FullName + ":" + name;
        MemberInfo member;
        if (!members.TryGetValue(key, out member))
        {
            member = (MemberInfo?)type.GetProperty(name, All) ?? FindField(type, name);
            members.Add(key, member);
        }
        return member is PropertyInfo property ? property.GetValue(instance, null) : ((FieldInfo)member).GetValue(instance);
    }
    private object? Read(object instance, string name) => Read(instance, instance.GetType(), name);
    private static FieldInfo FindField(Type type, string name)
    {
        for (Type? current = type; current != null; current = current.BaseType)
        {
            FieldInfo? field = current.GetField(name, All | BindingFlags.DeclaredOnly);
            if (field != null) return field;
        }
        throw new MissingFieldException(type.Name, name);
    }
    private object? Value(object? reactive) => reactive == null ? null : Read(reactive, "Value");
    private double Number(object? value) => value == null ? 0 : Convert.ToDouble(value, CultureInfo.InvariantCulture);
    private string OwnedTaskState() => ownedTask == null ? "none" : taskStatus == null ? "unavailable" :
        Convert.ToString(taskStatus is PropertyInfo property ? property.GetValue(ownedTask, null) : ((FieldInfo)taskStatus).GetValue(ownedTask)) ?? "unknown";
    private bool CommandPositionMatches()
    {
        if (actor == null || !targetLatitude.HasValue || !targetLongitude.HasValue) return false;
        object? point = Read(actor, "CommandPosition");
        return point != null && Math.Abs(Number(Read(point, "Latitude")) - targetLatitude.Value) <= 1e-8 &&
            Math.Abs(Number(Read(point, "Longitude")) - targetLongitude.Value) <= 1e-8;
    }

    private void Update()
    {
        if (finished)
        {
            if (exitWhenDone && writer != null && !writer.IsAlive) { exitWhenDone = false; Application.Quit(); }
            return;
        }
        insideUpdate = true;
        var update = Measure(MeasuredOperation.Update);
        try
        {
            UpdateCore();
            if (!finished) PublishMetrics(false);
        }
        finally
        {
            update.Dispose();
            insideUpdate = false;
            if (finished) { PublishMetrics(true); FlushStop(); }
        }
    }

    private OperationMetrics.Scope Measure(MeasuredOperation operation) => operationMetrics == null ? default : operationMetrics.Begin(operation);

    private void PublishMetrics(bool force)
    {
        if (operationMetrics == null) return;
        double now = Time.realtimeSinceStartupAsDouble;
        if (!force && now < nextMetricsExport) return;
        nextMetricsExport = now + 5;
        try
        {
            using (Measure(MeasuredOperation.MetricsExport))
                Enqueue(new Sample { Event = "operation-metrics", Mode = mode, Wall = now - started,
                    Simulation = lastSimulation, Metrics = operationMetrics.Snapshot() });
        }
        catch
        {
            // A profiler failure must not change command/lease policy. Stop only the profiler.
            operationMetrics = null;
            Enqueue(new Sample { Event = "operation-metrics-error", Mode = mode, Detail = "snapshot_failed", Wall = now - started, Simulation = lastSimulation });
        }
    }

    private void FlushStop()
    {
        if (pendingStop == null) return;
        Enqueue(pendingStop); pendingStop = null; // Stop stays the final record for the host watchdog.
        stopping = true; wake.Set();
    }

    private void UpdateCore()
    {
        long workStart = Stopwatch.GetTimestamp();
        frames++;
        int bin = Math.Max(0, Math.Min(1000, (int)Math.Ceiling(Time.unscaledDeltaTime * 1000)));
        frameBins[bin]++;
        double now = Time.realtimeSinceStartupAsDouble;
        if (now >= nextSample)
        {
            nextSample = now + 1;
            try
            {
                if (now - started > 600) Finish("session-hard-limit");
                else if (firstRunningWall >= 0 && now - firstRunningWall > duration) Finish("running-trial-duration-complete");
                else if (writer != null && !writer.IsAlive) Finish("writer-stopped");
                else if (healthy) Capture(now);
            }
            catch (Exception exception)
            {
                Exception cause = exception;
                for (int i = 0; i < 8 && cause.InnerException != null; i++) cause = cause.InnerException;
                Finish("main-error:" + cause.GetType().Name + ":" + cause.Message);
            }
        }
        long cost = Stopwatch.GetTimestamp() - workStart;
        mainTicks += cost; maxMainTicks = Math.Max(maxMainTicks, cost);
    }

    private void Capture(double now)
    {
        using (Measure(MeasuredOperation.Capture)) CaptureCore(now);
    }

    private void CaptureCore(double now)
    {
        object? taskforce = Read(null, globals!, "_playerTaskforce");
        string currentMission = Convert.ToString(Read(null, globals!, "currentMissionFilePath")) ?? "";
        bool expected = missionPath.Length == 0 || string.Equals(Path.GetFileName(currentMission), Path.GetFileName(missionPath), StringComparison.OrdinalIgnoreCase);
        bool ready = taskforce != null && expected && (bool)Read(null, saves!, "IsSavingAllowed")!;
        if (!ready)
        {
            if (mission != null) { Finish("mission-ended"); return; }
            Emit("waiting", "", now, 0, Array.Empty<Unit>(), 0); return;
        }
        if (Number(Read(null, saves!, "AutoSaveRate")) != 0) { Finish("autosave-enabled-refusing-native-trial"); return; }
        double sim = Number(Read(null, clock!, "missionElapsedTime"));
        lastSimulation = sim;
        if (mission == null)
        {
            mission = taskforce; firstMissionTime = sim;
            Array.Clear(frameBins, 0, frameBins.Length); frames = 0; mainTicks = 0; maxMainTicks = 0;
            operationMetrics?.RequestReset();
        }
        else if (!ReferenceEquals(mission, taskforce) || sim < firstMissionTime) { Finish("mission-generation-changed"); return; }
        var units = (IList)Read(taskforce!, "_taskforceUnits")!;
        if (units.Count > 64) { Finish("own-force-over-64-limit"); return; }
        if (firstRunningWall < 0 && sim > firstMissionTime + 0.1)
        {
            firstRunningWall = now;
            Array.Clear(frameBins, 0, frameBins.Length); frames = 0; mainTicks = 0; maxMainTicks = 0;
            operationMetrics?.RequestReset();
            Emit("simulation-started", "initial simulation advancement; later native overlays may still require acknowledgment; performance window reset", now, sim, Array.Empty<Unit>(), units.Count);
        }
        if (lease!.Active && !(bool)dm!.GetField("_subAIAppliesToPlayer", All)!.GetValue(null)) { Finish("external-native-flag-change"); return; }
        bool nativeEnabled = mode == "native" || mode == "driver" || (IsSequence && sim - firstMissionTime >= 25);
        if (nativeEnabled && !lease.Active)
        {
            using (Measure(MeasuredOperation.Apply))
            {
                using (Measure(MeasuredOperation.NativeProfileLease)) lease.Acquire();
                Emit("profile-acquired", "global player-side gate enabled; original=" + lease.Original, now, sim, Array.Empty<Unit>(), units.Count);
            }
        }
        var captured = new List<Unit>(Math.Min(16, units.Count));
        foreach (object unit in units)
        {
            if (unit == null || !(bool)Read(unit, "IsPlayerObject")!) continue;
            if (IsDriver && actor == null && unit.GetType().Name == actorKind && !(bool)Read(unit, "FollowingFormation")!) actor = unit;
            if (captured.Count >= 16) continue;
            var component = unit as Component;
            if (component == null) continue;
            Vector3 position = component.transform.position;
            object? state = Read(unit, "StateMachine");
            captured.Add(new Unit {
                Id = Convert.ToString(Read(unit, "UniqueID"), CultureInfo.InvariantCulture) ?? "",
                Kind = unit.GetType().Name, State = state == null ? "none" : Convert.ToString(Read(state, "CurrentStateName")) ?? "",
                Order = Convert.ToString(Value(Read(unit, "CurrentOrderText"))) ?? "",
                Weapons = Convert.ToString(Read(unit, "_weaponStatus"), CultureInfo.InvariantCulture) ?? "unknown",
                Emcon = Convert.ToString(Read(unit, "Emcon"), CultureInfo.InvariantCulture) ?? "unknown",
                X = position.x, Y = position.y, Z = position.z,
                Speed = Convert.ToSingle(Read(unit, "_velocityInKnots")), Heading = component.transform.eulerAngles.y,
                Rudder = IsHandoff && ReferenceEquals(unit, actor) ? Number((currentRudder ?? (currentRudder = unit.GetType().GetMethod("getCurrentRudderAngle", All)!)).Invoke(unit, null)) : (double?)null,
                Torpedo = Read(unit, "ThreatingTorpedo") is UnityEngine.Object torpedo && torpedo != null,
                Missile = Read(unit, "ThreateningMissile") is UnityEngine.Object missile && missile != null });
        }
        bool mutated;
        using (Measure(MeasuredOperation.Apply)) mutated = ApplyCommands(now, sim);
        Emit("sample", mutated ? "unit records withheld at mutation boundary; next sample verifies current effects" : "",
            now, sim, mutated ? Array.Empty<Unit>() : captured.ToArray(), units.Count);
    }

    private bool ApplyCommands(double now, double sim)
    {
        bool mutated = false;
        if (classificationGate != null && classificationGate.Active)
        {
            string current = Read(actor!, "StateMachine") is object machine ? Read(machine, "CurrentState")!.GetType().FullName! : "unknown";
            bool compatible = mode == "handoff-route-sequence" ? NativeTransitPolicy.Compatible(current,
                Value(Read(actor!, "CourseCommand")) != null, CommandPositionMatches()) : current == "SubmarineStates.Default";
            if (!classificationGate.OwnsSlot || !compatible || !(bool)Read(actor!, "IsPlayerObject")! ||
                ownedTask == null || !TaskPresent(ownedRoot!, ownedTask) || OwnedTaskState() != "Running")
            {
                handoffResult = "interrupted:" + current;
                CancelOwnedTask(now, sim, handoffResult);
                mutated = true;
            }
        }
        if (IsDriver && actor != null && !issued && sim - firstMissionTime >= (IsSequence ? 55 : 10))
        { IssueWaypoint(now, sim); mutated = true; }
        if (IsDriver && ownedTask != null && !cancelled && sim - firstMissionTime >= (IsSequence ? 85 : 40))
        { CancelOwnedTask(now, sim, "scheduled-exact-task-cancel"); mutated = true; }
        return mutated;
    }

    private void IssueWaypoint(double now, double sim)
    {
        issued = true; // No blind retry/reassertion after interruption or an exception.
        if (!(bool)Read(actor!, "IsPlayerObject")!) throw new InvalidOperationException("actor-ownership");
        object root = Read(actor!, "_userRoot")!;
        if (!(bool)Read(actor!, "HasControl")! || !(bool)Read(actor!, "IsControllable")!)
        { Emit("command-rejected", "actor has no simulation authority/controllability", now, sim, Array.Empty<Unit>(), 0); return; }
        object geo = Read(actor!, "_geoPosition")!;
        var offset = geo.GetType().GetMethod("GeoOffsetByDistanceOnHeading", All)!;
        var parameters = offset.GetParameters();
        var trueHeading = game!.GetType("SeaPower.Utils", true)!.GetMethod("UnityYawToTrueHeading", All)!;
        double heading = Number(trueHeading.Invoke(null, new object[] { ((Component)actor!).transform.eulerAngles.y, geo })) + 25;
        object destination = offset.Invoke(geo, new[] { Convert.ChangeType(0.5, parameters[0].ParameterType), Convert.ChangeType(heading, parameters[1].ParameterType) })!;
        targetLatitude = Number(Read(destination, "Latitude")); targetLongitude = Number(Read(destination, "Longitude"));
        Action? handoff = IsHandoff ? PrepareClassificationHandoff(actor!) : null;
        if (((IList)Read(root, "TaskViewModels")!).Count >= 64) throw new InvalidOperationException("native-task-capacity");
        // Explicit native Task.Create + AddTaskNow, not setWaypointTask's UI-selected
        // insertion point or append-behind-authored-route semantics. Preserve every existing task.
        Type waypoint = game.GetType("SeaPower.GoToWaypointTask", true)!;
        Type? taskBase = waypoint;
        while (taskBase != null && taskBase.FullName != "NodeCanvas.Framework.Task") taskBase = taskBase.BaseType;
        object graph = Read(root, "graph")!;
        MethodInfo? create = null;
        foreach (var candidate in taskBase!.GetMethods(All))
            if (candidate.Name == "Create" && candidate.IsGenericMethodDefinition && candidate.GetGenericArguments().Length == 1 &&
                candidate.GetParameters().Length == 1 && candidate.GetParameters()[0].ParameterType.IsInstanceOfType(graph)) create = candidate;
        if (create == null) throw new MissingMethodException("compatible native Task.Create<T>(owner)");
        object task;
        using (Measure(MeasuredOperation.NativeTaskCreate)) task = create.MakeGenericMethod(waypoint).Invoke(null, new[] { graph })!;
        FindField(waypoint, "_baseObject").SetValue(task, actor);
        FindField(waypoint, "_isReachable").SetValue(task, true);
        void SetParameter(string fieldName, object value)
        {
            FieldInfo field = FindField(waypoint, fieldName);
            object parameter = field.GetValue(task) ?? Activator.CreateInstance(field.FieldType)!;
            PropertyInfo? typedValue = field.FieldType.GetProperty("value", All, null, field.FieldType.GetGenericArguments()[0], Type.EmptyTypes, null);
            typedValue!.SetValue(parameter, value, null);
            field.SetValue(task, parameter);
        }
        SetParameter("_waypointGeoPos", destination);
        SetParameter("wpName", "SPAI bounded diagnostic waypoint");
        Type heightType = FindField(waypoint, "_heightState").FieldType.GetGenericArguments()[0];
        SetParameter("_heightState", Enum.Parse(heightType, "NoChange"));
        MethodInfo? add = null;
        foreach (var candidate in root.GetType().GetMethods(All))
            if (candidate.Name == "AddTaskNow" && !candidate.IsGenericMethodDefinition && candidate.GetParameters().Length == 1) add = candidate;
        ownedTask = task;
        ownedRoot = root;
        taskStatus = (MemberInfo?)task.GetType().GetProperty("status", All) ?? FindField(task.GetType(), "status");
        using (Measure(MeasuredOperation.NativeTaskInsert)) add!.Invoke(root, new[] { task });
        if (!TaskPresent(root, task)) throw new InvalidOperationException("native-task-membership-not-confirmed");
        Emit("command-admitted", "one 0.5-nmi relative waypoint; existing speed/depth/posture unchanged; effect not yet proven", now, sim, Array.Empty<Unit>(), 0);
        if (handoff != null)
        {
            handoff();
            handoffResult = "classification-exited-once";
            Emit("handoff-acquired", "classification entry gated for this actor only; native default transition once; other controllers unchanged", now, sim, Array.Empty<Unit>(), 0);
        }
    }

    private bool TaskPresent(object root, object task)
    {
        var tasks = (IList)Read(root, "TaskViewModels")!;
        if (tasks.Count > 64) throw new InvalidOperationException("native-task-membership-limit");
        foreach (object view in tasks) if (ReferenceEquals(Read(view, "Task"), task)) return true;
        return false;
    }

    private Action PrepareClassificationHandoff(object unit)
    {
        using var preparation = Measure(MeasuredOperation.NativeHandoffPrepare);
        object machine = Read(unit, "StateMachine")!;
        object current = Read(machine, "CurrentState")!;
        object baseline = Read(unit, "state_default")!;
        if (unit.GetType().FullName != "SeaPower.Submarine" || current.GetType().FullName != "SubmarineStates.ClassifyContact" ||
            baseline.GetType().FullName != "SubmarineStates.Default") throw new InvalidOperationException("unsupported-handoff-controller");
        var transitions = (IList)Read(machine, "_anyTransitions")!;
        if (transitions.Count > 64) throw new InvalidOperationException("native-transition-limit");
        int selected = -1;
        object? original = null, replacement = null;
        MethodInfo? setState = null;
        for (int index = 0; index < transitions.Count; index++)
        {
            object entry = transitions[index]!;
            object target = Read(entry, "To")!;
            if (target.GetType().FullName != "SubmarineStates.ClassifyContact") continue;
            if (selected >= 0 || !ReferenceEquals(target, current) || Read(entry, "TransitionEvent") != null)
                throw new InvalidOperationException("ambiguous-handoff-transition");
            var condition = (Func<bool>)Read(entry, "Condition")!;
            if (condition == null) throw new InvalidOperationException("missing-handoff-condition");
            Type stateType = entry.GetType().GetProperty("To", All)!.PropertyType;
            var constructor = entry.GetType().GetConstructor(All, null, new[] { stateType, typeof(Func<bool>) }, null)!;
            replacement = constructor.Invoke(new object[] { target, new Func<bool>(() => false) });
            setState = machine.GetType().GetMethod("setState", All, null, new[] { stateType }, null)!;
            if (setState == null) throw new InvalidOperationException("missing-native-state-transition");
            selected = index; original = entry;
        }
        if (original == null || replacement == null || setState == null) throw new InvalidOperationException("missing-classification-transition");
        classificationGate = new ReferenceSlotLease(transitions, selected, original, replacement);
        return () =>
        {
            using (Measure(MeasuredOperation.NativeHandoffApply))
            { classificationGate.Acquire(); setState.Invoke(machine, new[] { baseline }); }
        };
    }

    private void CancelOwnedTask(double now, double sim, string reason)
    {
        cancelled = true;
        if (ownedTask != null)
        {
            using (Measure(MeasuredOperation.NativeTaskCancel)) ownedRoot!.GetType().GetMethod("DeleteTask", All)!.Invoke(ownedRoot, new[] { ownedTask });
            if (TaskPresent(ownedRoot, ownedTask)) throw new InvalidOperationException("owned-task-removal-not-confirmed");
            ownedTask = null;
        }
        bool released = ReleaseClassificationGate();
        handoffResult = classificationGate == null ? handoffResult : reason + (released ? ";gate-restored" : ";external-transition-preserved");
        Emit("owned-task-cancelled", reason + ";exact-task-absence-confirmed", now, sim, Array.Empty<Unit>(), 0);
    }

    private void Emit(string kind, string detail, double now, double sim, Unit[] units, int count)
    {
        using var telemetry = Measure(MeasuredOperation.Telemetry);
        long threshold = (long)Math.Ceiling(frames * 0.95), cumulative = 0;
        int p95 = 0;
        for (; p95 < 1000; p95++) { cumulative += frameBins[p95]; if (cumulative >= threshold) break; }
        Enqueue(new Sample { Event = kind, Detail = detail, Mode = mode, Wall = now - started, Simulation = sim,
            Compression = Number(Read(null, clock!, "TimeCompression")), Frames = frames, P95FrameMs = p95,
            MainTicks = mainTicks, MaxMainMs = maxMainTicks * 1000.0 / Stopwatch.Frequency,
            Heap = GC.GetTotalMemory(false), Gc0 = GC.CollectionCount(0), Gc1 = GC.CollectionCount(1), Gc2 = GC.CollectionCount(2),
            NativeFlag = (bool)dm!.GetField("_subAIAppliesToPlayer", All)!.GetValue(null), Lease = lease!.Active,
            ClassificationGate = classificationGate != null && classificationGate.Active,
            OwnedTaskPresent = ownedTask != null && TaskPresent(ownedRoot!, ownedTask),
            NativeTaskCount = ownedRoot == null ? 0 : ((IList)Read(ownedRoot, "TaskViewModels")!).Count,
            CommandPositionMatches = IsHandoff && CommandPositionMatches(),
            ExternalCourseCommand = IsHandoff && actor != null && Value(Read(actor, "CourseCommand")) != null,
            HandoffResult = handoffResult, TargetLatitude = targetLatitude, TargetLongitude = targetLongitude,
            OwnedTaskStatus = OwnedTaskState(),
            ScreenWidth = Screen.width, ScreenHeight = Screen.height,
            FrameBins = (long[])frameBins.Clone(),
            OwnCount = count, Units = units, Dropped = dropped });
    }
    private void Enqueue(Sample sample)
    {
        sample.Profile = profile;
        lock (queue) { if (queue.Count >= 64) { dropped++; return; } queue.Enqueue(sample); }
        wake.Set();
    }
    private void Finish(string reason)
    {
        if (finished) return;
        finished = true;
        using (Measure(MeasuredOperation.Cleanup)) PrepareStop(reason);
        if (!insideUpdate) { PublishMetrics(true); FlushStop(); }
    }

    private bool ReleaseClassificationGate()
    {
        using (Measure(MeasuredOperation.NativeGateRelease)) return classificationGate == null || classificationGate.Release();
    }

    private void PrepareStop(string reason)
    {
        try
        {
            if (ownedTask != null && ownedRoot != null)
            {
                using (Measure(MeasuredOperation.NativeTaskCancel)) ownedRoot.GetType().GetMethod("DeleteTask", All)!.Invoke(ownedRoot, new[] { ownedTask });
                if (TaskPresent(ownedRoot, ownedTask)) throw new InvalidOperationException("owned-task-removal-not-confirmed");
            }
            ownedTask = null;
        }
        catch (Exception exception) { reason += ";task-release:" + exception.GetType().Name; }
        try { reason += ReleaseClassificationGate() ? ";classification-gate-restored-or-unleased" : ";external-transition-preserved"; }
        catch (Exception exception) { reason += ";classification-release:" + exception.GetType().Name; }
        try
        {
            using (Measure(MeasuredOperation.NativeProfileLease))
                reason += lease != null && lease.Release() ? ";flag-restored-or-unleased" : ";external-flag-change-preserved";
        }
        catch (Exception exception) { reason += ";flag-release:" + exception.GetType().Name; }
        bool restoredFlag = dm != null && (bool)dm.GetField("_subAIAppliesToPlayer", All)!.GetValue(null);
        pendingStop = new Sample { Event = "stop", Mode = mode, Detail = reason, NativeFlag = restoredFlag,
            Wall = Time.realtimeSinceStartupAsDouble - started, Simulation = lastSimulation };
    }
    private void OnDestroy() { Finish("plugin-destroyed"); }
    private void OnDisable() { if (writer != null) Finish("plugin-disabled"); }

    private void WriteLoop()
    {
        try
        {
            string hash;
            using (var source = File.OpenRead(game!.Location))
            using (var sha = SHA256.Create()) hash = BitConverter.ToString(sha.ComputeHash(source)).Replace("-", "").ToLowerInvariant();
            if (hash != SupportedHash) return;
            if (missionPath.Length != 0)
            {
                string original = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(game.Location)!, "..", "StreamingAssets", "original")) + Path.DirectorySeparatorChar;
                missionPath = Path.GetFullPath(missionPath);
                if (!missionPath.StartsWith(original, StringComparison.OrdinalIgnoreCase) || !missionPath.EndsWith(".ini", StringComparison.OrdinalIgnoreCase) || missionHash.Length != 64) return;
                string actual;
                using (var file = File.OpenRead(missionPath))
                using (var sha = SHA256.Create()) actual = BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "").ToLowerInvariant();
                if (actual != missionHash) return;
            }
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(output))!);
            using (var stream = new FileStream(output, FileMode.CreateNew, FileAccess.Write, FileShare.Read))
            using (var text = new StreamWriter(stream, new UTF8Encoding(false)))
            {
                healthy = true;
                text.WriteLine("{\"event\":\"verified-loader\",\"profile\":" + Quote(profile) + ",\"operation_metrics\":" +
                    Quote(operationMetrics == null ? "disabled" : OperationMetricsJson.MeasurementId) + ",\"assembly_sha256\":\"" + hash + "\",\"stopwatch_frequency\":" + Stopwatch.Frequency + "}");
                while (true)
                {
                    Sample? sample = null;
                    lock (queue) { if (queue.Count > 0) sample = queue.Dequeue(); }
                    if (sample != null) text.WriteLine(Encode(sample));
                    else { text.Flush(); if (stopping) break; wake.WaitOne(1000); }
                    if (stream.Position > 8 * 1024 * 1024) break;
                }
            }
        }
        catch { /* Main thread observes writer exit, restores its lease and stops. */ }
        finally { healthy = false; }
    }
    private static string Quote(string text)
    {
        var result = new StringBuilder("\"");
        int length = Math.Min(256, text.Length);
        for (int i = 0; i < length; i++)
        {
            char value = text[i];
            if (value == '"' || value == '\\') result.Append('\\').Append(value);
            else if (value < 32) result.Append("\\u").Append(((int)value).ToString("x4"));
            else result.Append(value);
        }
        return result.Append('"').ToString();
    }
    private static string Encode(Sample s)
    {
        if (s.Metrics != null)
            return "{\"event\":\"operation-metrics\",\"profile\":" + Quote(s.Profile) + ",\"wall_s\":" + s.Wall.ToString("R", CultureInfo.InvariantCulture) +
                ",\"sim_s\":" + s.Simulation.ToString("R", CultureInfo.InvariantCulture) + ",\"metrics\":" + OperationMetricsJson.Encode(s.Metrics) + "}";
        var b = new StringBuilder();
        b.Append("{\"event\":").Append(Quote(s.Event)).Append(",\"mode\":").Append(Quote(s.Mode)).Append(",\"detail\":").Append(Quote(s.Detail));
        b.Append(",\"owned_task_status\":").Append(Quote(s.OwnedTaskStatus));
        b.Append(",\"profile\":").Append(Quote(s.Profile)).Append(",\"handoff_result\":").Append(Quote(s.HandoffResult));
        b.Append(",\"classification_gate_active\":").Append(s.ClassificationGate ? "true" : "false");
        b.Append(",\"owned_task_present\":").Append(s.OwnedTaskPresent ? "true" : "false");
        b.Append(",\"command_position_matches\":").Append(s.CommandPositionMatches ? "true" : "false");
        b.Append(",\"external_course_command\":").Append(s.ExternalCourseCommand ? "true" : "false");
        void N(string key, double value) => b.Append(",\"").Append(key).Append("\":").Append(double.IsNaN(value) || double.IsInfinity(value) ? "null" : value.ToString("R", CultureInfo.InvariantCulture));
        if (s.TargetLatitude.HasValue) N("target_latitude_deg", s.TargetLatitude.Value);
        if (s.TargetLongitude.HasValue) N("target_longitude_deg", s.TargetLongitude.Value);
        N("wall_s", s.Wall); N("sim_s", s.Simulation); N("compression", s.Compression); N("frames", s.Frames); N("p95_frame_ms_bucket", s.P95FrameMs);
        N("main_ticks_total", s.MainTicks); N("main_max_ms", s.MaxMainMs); N("heap_bytes", s.Heap); N("gc0", s.Gc0); N("gc1", s.Gc1); N("gc2", s.Gc2); N("dropped", s.Dropped); N("own_count", s.OwnCount);
        N("screen_width", s.ScreenWidth); N("screen_height", s.ScreenHeight);
        N("native_task_count", s.NativeTaskCount);
        b.Append(",\"frame_buckets_ms\":[");
        bool firstBucket = true;
        for (int i = 0; i < s.FrameBins.Length; i++)
        {
            if (s.FrameBins[i] == 0) continue;
            if (!firstBucket) b.Append(','); firstBucket = false;
            b.Append('[').Append(i).Append(',').Append(s.FrameBins[i]).Append(']');
        }
        b.Append("],\"native_flag\":").Append(s.NativeFlag ? "true" : "false").Append(",\"lease_active\":").Append(s.Lease ? "true" : "false").Append(",\"units\":[");
        for (int i = 0; i < s.Units.Length; i++)
        {
            Unit u = s.Units[i]; if (i > 0) b.Append(',');
            b.Append("{\"id\":").Append(Quote(u.Id)).Append(",\"kind\":").Append(Quote(u.Kind)).Append(",\"state\":").Append(Quote(u.State)).Append(",\"order\":").Append(Quote(u.Order));
            b.Append(",\"weapons\":").Append(Quote(u.Weapons)).Append(",\"emcon\":").Append(Quote(u.Emcon));
            N("x", u.X); N("y", u.Y); N("z", u.Z); N("speed_knots", u.Speed); N("unity_heading", u.Heading);
            if (u.Rudder.HasValue) N("rudder_angle_deg", u.Rudder.Value);
            b.Append(",\"torpedo_alert\":").Append(u.Torpedo ? "true" : "false").Append(",\"missile_alert\":").Append(u.Missile ? "true" : "false").Append('}');
        }
        return b.Append("]}").ToString();
    }
}
