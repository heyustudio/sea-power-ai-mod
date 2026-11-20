using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;
using System.Threading;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

public sealed class SurfaceNavigationStatus
{
    public string TaskId {get;internal set;}="";
    public string ActorId {get;internal set;}="";
    public long SceneGeneration {get;internal set;}
    public OwnedTaskState State {get;internal set;}
    public string ReasonCode {get;internal set;}="unverified";
    public bool NativeTaskPresent {get;internal set;}
    public bool NativeTaskPresenceKnown {get;internal set;}
    public bool CommandPositionMatches {get;internal set;}
    public bool CanCancelSafely {get;internal set;}
    public bool RetainedRouteIntact {get;internal set;}
    public MovementOwner MovementOwner {get;internal set;}
}

/// <summary>
/// Fingerprint-specific bounded independent-surface-actor native task primitives. Bind on a worker;
/// all other methods on the source's main thread. NOT a wire command handler or admission broker.
/// No profile/AI/state/rudder/selection setters, speed commands or automatic deployment/arming.
/// The caller must validate command stamps, freshness, expiry, capabilities and idempotency first.
/// </summary>
public sealed class NativeSurfaceNavigation
{
    public const string BackendCode="surface-navigation-v0";
    public const string GroupBackendCode="surface-group-navigation-v1";
    public const string OwnedPlatformBackendCode="owned-platform-v1";
    public const int MaximumCommandActors=2;
    public const int MaximumRootConnections=64;
    private readonly NativePlayerObservationSource source;
    private readonly Type vessel,submarine,defaultState,actionNodeType,actionListType,waypointType;
    private readonly Member controllable,hasControl,formation,manual,stateMachine,currentState,course,courseValue,root,graph,connections,nodeTask,
        graphDestroyed,rootActor,commandPosition,latitude,longitude,status;
    private readonly FieldInfo baseObject,reachable,setEmcon,returnToFormation,completionOrder,completionTarget,presetAttack;
    private readonly FieldInfo[] listEffects;
    private readonly FieldInfo[] tupleEffects;
    private readonly Parameter point,name,height,setSpeed,setCourse,setTurn,toCurrent,formationManeuver;
    private readonly object noHeightChange;
    private readonly ConstructorInfo makePoint;
    private readonly MethodInfo create,add,delete;
    private readonly Dictionary<string,Owned> owned=new Dictionary<string,Owned>(StringComparer.Ordinal);
    private long nextTask;
    private int thread;
    private readonly bool explicitSelectionRequired;
    private string[] selectedActors=Array.Empty<string>();
    private long selectedScene;

    private sealed class Owned
    {
        public object Actor=null!,Root=null!,Task=null!;
        public NativePlayerObservationSource.ActorCleanupAuthority Authority=null!;
        public string Id="",ActorId="";
        public long Scene;
        public double Latitude,Longitude;
        public bool CleanupAttempted;
        public object[] PriorConnections=Array.Empty<object>(),PriorTasks=Array.Empty<object>();
    }
    private sealed class Parameter
    {
        private readonly FieldInfo field;
        private readonly ConstructorInfo constructor;
        private readonly PropertyInfo value;
        public Type ValueType {get;}
        public Parameter(Type task,string name)
        {
            field=Field(task,name);ValueType=field.FieldType.GetGenericArguments()[0];
            constructor=field.FieldType.GetConstructor(Type.EmptyTypes) ?? throw new MissingMethodException("native_parameter_constructor");
            value=field.FieldType.GetProperty("value",BindingFlags.Public|BindingFlags.Instance,null,ValueType,Type.EmptyTypes,null)
                ?? throw new MissingMemberException("native_parameter_value");
        }
        public void Set(object task,object data)
        {
            object parameter=field.GetValue(task) ?? constructor.Invoke(null);
            value.SetValue(parameter,data,null);field.SetValue(task,parameter);
        }
        public object? Read(object task)
        {object? parameter=field.GetValue(task);return parameter==null ? null : value.GetValue(parameter,null);}
    }

    public NativeSurfaceNavigation(Assembly game,NativePlayerObservationSource source,bool requireExplicitSelection=false)
    {
        this.source=source;
        explicitSelectionRequired=requireExplicitSelection;
        Type actor=game.GetType("SeaPower.ObjectBase",true)!,task=game.GetType("SeaPower.GoToWaypointTask",true)!;
        waypointType=task;
        vessel=game.GetType("SeaPower.Vessel",true)!;submarine=game.GetType("SeaPower.Submarine",true)!;defaultState=game.GetType("VesselStates.Default",true)!;
        controllable=Bind(actor,"IsControllable");hasControl=Bind(actor,"HasControl");formation=Bind(actor,"Formation");manual=Bind(actor,"_playerCommandOverride");
        stateMachine=Bind(actor,"StateMachine");currentState=Bind(stateMachine.ValueType,"CurrentState");
        course=Bind(actor,"CourseCommand");courseValue=Bind(course.ValueType,"Value");root=Bind(actor,"_userRoot");
        graph=Bind(root.ValueType,"graph");connections=Bind(root.ValueType,"outConnections");graphDestroyed=Bind(root.ValueType,"IsGraphDestroyed");
        // TargetObject is a write-only native initialization property in this build. Read
        // its cached actor identity, never invoke that setter or assume metadata implies a getter.
        rootActor=Bind(root.ValueType,"_target");
        commandPosition=Bind(actor,"CommandPosition");
        Type geo=game.GetType("SeaPower.GeoPosition",true)!;
        latitude=Bind(geo,"Latitude");longitude=Bind(geo,"Longitude");
        makePoint=geo.GetConstructor(new[] {typeof(double),typeof(double),typeof(double)}) ?? throw new MissingMethodException("native_geographic_point");
        point=new Parameter(task,"_waypointGeoPos");name=new Parameter(task,"wpName");height=new Parameter(task,"_heightState");
        setSpeed=new Parameter(task,"_setSpeed");setCourse=new Parameter(task,"_setCourse");setTurn=new Parameter(task,"_setTurn");
        toCurrent=new Parameter(task,"_toCurrentPosition");formationManeuver=new Parameter(task,"_allowFormationManeuver");
        noHeightChange=Enum.Parse(height.ValueType,"NoChange");
        baseObject=Field(task,"_baseObject");reachable=Field(task,"_isReachable");
        setEmcon=Field(task,"_setEmcon");returnToFormation=Field(task,"_returnToFormation");
        completionOrder=Field(task,"_completionOrder");completionTarget=Field(task,"_completionTargetKey");presetAttack=Field(task,"_presetAttackData");
        listEffects=new[] {Field(task,"_objectsToVIDList"),Field(task,"_waypointsData")};
        tupleEffects=new[] {Field(task,"_setWeaponStatus"),Field(task,"_setAirSearchRadars"),Field(task,"_setSurfaceSearchRadars"),Field(task,"_setActiveSonars"),Field(task,"_setTowedSonars")};
        Type? taskBase=task;
        while (taskBase!=null && taskBase.FullName!="NodeCanvas.Framework.Task") taskBase=taskBase.BaseType;
        if (taskBase==null) throw new InvalidOperationException("native_task_base_missing");
        MethodInfo? factory=null;
        foreach (var method in taskBase.GetMethods(BindingFlags.Public|BindingFlags.Static))
            if (method.Name=="Create" && method.IsGenericMethodDefinition && method.GetGenericArguments().Length==1 && method.GetParameters().Length==1 &&
                method.GetParameters()[0].ParameterType.IsAssignableFrom(graph.ValueType)) factory=method.MakeGenericMethod(task);
        create=factory ?? throw new MissingMethodException("native_task_factory");
        Type action=task.BaseType!;
        while (action.FullName!="NodeCanvas.Framework.ActionTask") action=action.BaseType ?? throw new InvalidOperationException("native_action_base_missing");
        status=Bind(action,"status");
        actionListType=action.Assembly.GetType("NodeCanvas.Framework.ActionList",true)!;
        add=root.ValueType.GetMethod("AddTaskNow",BindingFlags.Public|BindingFlags.Instance,null,new[] {action},null) ?? throw new MissingMethodException("native_add_exact_task");
        delete=root.ValueType.GetMethod("DeleteTask",BindingFlags.Public|BindingFlags.Instance,null,new[] {baseObject.DeclaringType!},null) ?? throw new MissingMethodException("native_delete_exact_task");
        actionNodeType=root.ValueType.BaseType!.Assembly.GetType("NodeCanvas.BehaviourTrees.ActionNode",true)!;
        nodeTask=Bind(actionNodeType,"task");
        Type connection=connections.ValueType.GetGenericArguments()[0];
        connectionTarget=Bind(connection,"targetNode");
    }
    internal bool CheckCommandBoundary(CommandEnvelope command,out double simulation,out string reason)=>source.CheckCommandBoundary(command,out simulation,out reason);
    internal bool TryReadOwnedClock(string actorId,out double simulation)
    {
        AssertThread();simulation=0;return owned.TryGetValue(actorId,out var item) && source.TryReadOwnedClock(item.Authority,out simulation);
    }
    private readonly Member connectionTarget;
    private static Member Bind(Type type,string name)=>NativePlayerObservationSource.Bind(type,name);
    private static FieldInfo Field(Type type,string name)
    {
        for (Type? current=type;current!=null;current=current.BaseType)
        {
            var value=current.GetField(name,BindingFlags.DeclaredOnly|BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance);
            if (value!=null) return value;
        }
        throw new MissingFieldException("native_surface_task_field");
    }
    private void AssertThread()
    {
        int current=Thread.CurrentThread.ManagedThreadId;Interlocked.CompareExchange(ref thread,current,0);
        if (thread!=current) throw new InvalidOperationException("surface_navigation_thread_changed");
    }
    private string? Preflight(object actor,out object? nativeRoot)
    {
        nativeRoot=null;
        if (!vessel.IsInstanceOfType(actor) || submarine.IsInstanceOfType(actor)) return "surface_actor_required";
        if (!(bool)controllable.Read(actor)! || !(bool)hasControl.Read(actor)!) return "actor_not_controllable";
        // Even independently acting formation members remain unsupported initially. No detach/group effects.
        if (formation.Read(actor)!=null) return "unsupported_formation_control";
        if ((bool)manual.Read(actor)!) return "human_override";
        object? machine=stateMachine.Read(actor);
        if (machine==null || currentState.Read(machine)?.GetType()!=defaultState) return "unmapped_or_competing_controller";
        if (courseValue.Read(course.Read(actor))!=null) return "external_course_command";
        nativeRoot=root.Read(actor);
        if (nativeRoot==null || (bool)graphDestroyed.Read(nativeRoot)! || !ReferenceEquals(rootActor.Read(nativeRoot),actor)) return "native_root_unavailable";
        return null;
    }
    private IList RootConnections(object nativeRoot)
    {
        var list=connections.Read(nativeRoot) as IList ?? throw new InvalidOperationException("native_root_connection_shape");
        if (list.Count>MaximumRootConnections) throw new InvalidOperationException("native_root_connection_limit");
        return list;
    }
    private bool Present(Owned item)
    {
        bool found=false;
        foreach (object connection in RootConnections(item.Root))
        {
            object? node=connectionTarget.Read(connection);
            if (node==null || !actionNodeType.IsInstanceOfType(node)) throw new InvalidOperationException("unsupported_native_task_graph");
            object? task=nodeTask.Read(node);
            if (task==null || actionListType.IsInstanceOfType(task)) throw new InvalidOperationException("unsupported_native_task_graph");
            if (ReferenceEquals(task,item.Task)) found=true;
        }
        return found;
    }
    private bool PointMatches(object? left,object? right)=>left!=null && right!=null &&
        Math.Abs(Convert.ToDouble(latitude.Read(left),CultureInfo.InvariantCulture)-Convert.ToDouble(latitude.Read(right),CultureInfo.InvariantCulture))<1e-8 &&
        Math.Abs(Convert.ToDouble(longitude.Read(left),CultureInfo.InvariantCulture)-Convert.ToDouble(longitude.Read(right),CultureInfo.InvariantCulture))<1e-8;
    private bool ReadPreservableRoute(object actor,object nativeRoot,out object[] links,out object[] tasks)
    {
        var existing=RootConnections(nativeRoot);links=Array.Empty<object>();tasks=Array.Empty<object>();
        if (existing.Count>=MaximumRootConnections) return false; // Reserve one connection for our exact task.
        var savedLinks=new object[existing.Count];var savedTasks=new object[existing.Count];
        for (int i=0;i<existing.Count;i++)
        {
            object link=existing[i]!;object? node=connectionTarget.Read(link);
            if (node==null || !actionNodeType.IsInstanceOfType(node)) return false;
            object? task=nodeTask.Read(node);
            if (task==null || task.GetType()!=waypointType || !ReferenceEquals(baseObject.GetValue(task),actor) ||
                (bool)setCourse.Read(task)! || (bool)setTurn.Read(task)! || (bool)toCurrent.Read(task)!) return false;
            string taskState=Convert.ToString(status.Read(task),CultureInfo.InvariantCulture) ?? "";
            if (i==0 ? taskState!="Resting" && taskState!="Running" : taskState!="Resting") return false;
            savedLinks[i]=link;savedTasks[i]=task;
        }
        object? current=commandPosition.Read(actor);
        if (current!=null && (savedTasks.Length==0 || !PointMatches(current,point.Read(savedTasks[0])))) return false;
        links=savedLinks;tasks=savedTasks;return true;
    }
    private bool RetainedRouteMatches(Owned item,bool containsOwned)
    {
        var current=RootConnections(item.Root);int offset=containsOwned ? 1 : 0;
        if (current.Count!=item.PriorConnections.Length+offset) return false;
        if (containsOwned)
        {
            object? first=connectionTarget.Read(current[0]);
            if (first==null || !actionNodeType.IsInstanceOfType(first) || !ReferenceEquals(nodeTask.Read(first),item.Task)) return false;
        }
        for (int i=0;i<item.PriorConnections.Length;i++)
        {
            if (!ReferenceEquals(current[i+offset],item.PriorConnections[i])) return false;
            object? node=connectionTarget.Read(current[i+offset]);
            if (node==null || !actionNodeType.IsInstanceOfType(node) || !ReferenceEquals(nodeTask.Read(node),item.PriorTasks[i])) return false;
        }
        return true;
    }
    private bool CanRemoveWithoutOverwriting(Owned item)
    {
        object? current=commandPosition.Read(item.Actor);
        if (current==null || Matches(item)) return true;
        // Native ActionTask.EndAction only invokes waypoint OnStop while Running. Removing
        // our never-started Resting node must leave the still-running original route intact.
        return Convert.ToString(status.Read(item.Task),CultureInfo.InvariantCulture)=="Resting" && item.PriorTasks.Length>0 &&
            PointMatches(current,point.Read(item.PriorTasks[0]));
    }
    public bool CanSelectActor(long sceneGeneration,string actorId,out string reason)
    {
        AssertThread();
        object? actor=source.ResolveControlledActor(sceneGeneration,actorId);
        if (actor==null) {reason="stale_or_foreign_actor";return false;}
        string? blocked=Preflight(actor,out object? nativeRoot);
        if (blocked!=null) {reason=blocked;return false;}
        if (!ReadPreservableRoute(actor,nativeRoot!,out _,out _)) {reason="unsupported_existing_native_work";return false;}
        reason="independent_surface_actor_eligible";return true;
    }
    public bool TrySelectActor(long sceneGeneration,string actorId,out string reason)=>TrySelectActors(sceneGeneration,new[] {actorId},out reason);
    public bool TrySelectOwnedPlatform(ObservationEnvelope observation,Func<long,string,bool> canBootstrap)
    {
        AssertThread();
        foreach (var actor in observation.OwnUnits)
            if (canBootstrap(observation.SceneGeneration,actor.ActorId) && source.ConfigureOwnedPlatform(observation.SceneGeneration))
            {selectedScene=observation.SceneGeneration;return true;}
        return false;
    }
    public bool TrySelectFromObservation(ObservationEnvelope observation,int count,string? displayName,out string reason,Func<long,string,bool>? alternate=null)
    {
        AssertThread();reason="command_actor_unavailable";
        if (count<1 || count>MaximumCommandActors || (displayName!=null && (count!=1 || !ContractValidation.DisplayText(displayName)))) return false;
        var candidates=new List<string>(count);
        if (displayName!=null)
        {
            foreach (var actor in observation.OwnUnits)
                if (string.Equals(actor.Identity?.DisplayName,displayName,StringComparison.Ordinal)) candidates.Add(actor.ActorId);
            if (candidates.Count!=1) {reason="requested_actor_missing_or_ambiguous";return false;}
        }
        else
            foreach (var actor in observation.OwnUnits)
                if (actor.Kind==UnitKind.Surface && CanSelectActor(observation.SceneGeneration,actor.ActorId,out _))
                {candidates.Add(actor.ActorId);if (candidates.Count==count) break;}
        if (candidates.Count==0 && displayName==null && count==1 && alternate!=null)
            foreach (var actor in observation.OwnUnits)
                if (alternate(observation.SceneGeneration,actor.ActorId)) {candidates.Add(actor.ActorId);break;}
        return candidates.Count==count && TrySelectActors(observation.SceneGeneration,candidates.ToArray(),out reason,alternate);
    }
    public bool TrySelectActors(long sceneGeneration,string[] actors,out string reason,Func<long,string,bool>? alternate=null)
    {
        AssertThread();reason="command_actors_already_selected_or_invalid";
        if (!explicitSelectionRequired || selectedActors.Length!=0 || owned.Count!=0 || actors.Length<1 || actors.Length>MaximumCommandActors) return false;
        foreach (string actor in actors) if (!CanSelectActor(sceneGeneration,actor,out reason) && !(alternate?.Invoke(sceneGeneration,actor) ?? false)) return false;
        if (!source.ConfigureSurfaceCommandActors(sceneGeneration,actors)) {reason="command_profile_not_configured";return false;}
        selectedActors=(string[])actors.Clone();selectedScene=sceneGeneration;reason="explicit_surface_actor_profile_selected";return true;
    }

    private GeoPoint[]? ProjectWaypoints(object actor)
    {
        object? nativeRoot=root.Read(actor);
        if (nativeRoot==null || (bool)graphDestroyed.Read(nativeRoot)! || !ReferenceEquals(rootActor.Read(nativeRoot),actor)) return null;
        var route=new List<GeoPoint>();
        if (!(connections.Read(nativeRoot) is IList links) || links.Count>MaximumRootConnections) return null;
        foreach (object link in links)
        {
            object? node=connectionTarget.Read(link);
            if (node==null || !actionNodeType.IsInstanceOfType(node)) return null;
            object? task=nodeTask.Read(node);
            if (task==null || task.GetType()!=waypointType || !ReferenceEquals(baseObject.GetValue(task),actor)) return null;
            if ((bool)setCourse.Read(task)! || (bool)setTurn.Read(task)! || (bool)toCurrent.Read(task)!) return null;
            object? destination=point.Read(task);
            if (destination==null) return null;
            var geo=new GeoPoint {LatitudeDegrees=Convert.ToDouble(latitude.Read(destination),CultureInfo.InvariantCulture),
                LongitudeDegrees=Convert.ToDouble(longitude.Read(destination),CultureInfo.InvariantCulture)};
            if (double.IsNaN(geo.LatitudeDegrees) || geo.LatitudeDegrees< -90 || geo.LatitudeDegrees>90 ||
                double.IsNaN(geo.LongitudeDegrees) || geo.LongitudeDegrees< -180 || geo.LongitudeDegrees>180) return null;
            route.Add(geo);
        }
        return route.ToArray();
    }

    // Main-thread projection for the separately armed command plugin only. The read-only
    // observer never calls this or configures a command profile. No native state is mutated.
    public void ProjectCapabilities(ObservationEnvelope observation)
    {
        AssertThread();
        if (!explicitSelectionRequired || observation.SceneGeneration!=selectedScene) return;
        foreach (var actor in observation.OwnUnits)
        {
            if (actor.Kind!=UnitKind.Surface || (!source.CommandsOwnedPlatform(observation.SceneGeneration) && Array.IndexOf(selectedActors,actor.ActorId)<0)) continue;
            object? nativeActor=source.ResolveControlledActor(observation.SceneGeneration,actor.ActorId);
            if (nativeActor==null) continue;
            actor.FormationControl=formation.Read(nativeActor)==null ? FormationControl.Independent : FormationControl.Unknown;
            if (actor.FormationControl!=FormationControl.Independent && actor.Speed.Availability==Availability.Eligible)
                actor.Speed=new ActionCapability {Availability=Availability.Unavailable,Reason=CapabilityReason.ActorUnavailable};
            bool human=(bool)manual.Read(nativeActor)!;
            object? machine=stateMachine.Read(nativeActor);
            Type? state=machine==null ? null : currentState.Read(machine)?.GetType();
            bool route=!human && state==defaultState && courseValue.Read(course.Read(nativeActor))==null;
            if (actor.PlatformControls is PlatformControls platform)
            {
                platform.Waypoints=ProjectWaypoints(nativeActor);
                platform.Activity=human ? "Manual override" : route && platform.Waypoints?.Length>0 && commandPosition.Read(nativeActor)!=null ?
                    "Heading to waypoint" : state?.Name;
            }
            actor.MovementOwner=human ? MovementOwner.HumanOverride : route ? MovementOwner.NativeRoute : MovementOwner.Unknown;
            actor.MovementOwnerReasonCode=human ? "human_override" : route ? "surface_default_route_controller" : "unmapped_or_competing_controller";
            string? blocked=Preflight(nativeActor,out object? nativeRoot);
            bool eligible=blocked==null && !owned.ContainsKey(actor.ActorId) && ReadPreservableRoute(nativeActor,nativeRoot!,out _,out _);
            actor.Navigation=new ActionCapability {Availability=eligible ? Availability.Eligible : Availability.Unavailable,
                Reason=eligible ? CapabilityReason.Supported : CapabilityReason.ActorUnavailable};
            actor.MaximumWaypoints=eligible ? 1 : 0;
            var inspection=Inspect(actor.ActorId);
            actor.CancelOwnTask=new ActionCapability {Availability=inspection.CanCancelSafely ? Availability.Eligible : Availability.Unavailable,
                Reason=inspection.CanCancelSafely ? CapabilityReason.Supported : CapabilityReason.ActorUnavailable};
            if (inspection.TaskId.Length>0)
                actor.OwnedTasks=new[] {new OwnedTaskObservation {TaskId=inspection.TaskId,Kind=CommandKind.Navigate,State=inspection.State,
                    LastUpdateSimulationSeconds=observation.SimulationSeconds,ReasonCode=inspection.ReasonCode}};
        }
    }

    public bool TryStart(long sceneGeneration,string actorId,GeoPoint waypoint,out string taskId,out string reason)
    {
        AssertThread();taskId="";reason="unverified";
        bool platform=source.CommandsOwnedPlatform(sceneGeneration);
        if (explicitSelectionRequired && (selectedScene!=sceneGeneration || (!platform && Array.IndexOf(selectedActors,actorId)<0))) {reason="actor_outside_command_profile";return false;}
        if (owned.ContainsKey(actorId)) {reason="owned_navigation_already_present";return false;}
        if (owned.Count>=(platform ? ContractValidation.MaximumOwnUnits : MaximumCommandActors)) {reason="owned_navigation_actor_limit";return false;}
        if (waypoint==null || waypoint.ExtensionData!=null || double.IsNaN(waypoint.LatitudeDegrees) || double.IsNaN(waypoint.LongitudeDegrees) ||
            waypoint.LatitudeDegrees< -90 || waypoint.LatitudeDegrees>90 || waypoint.LongitudeDegrees< -180 || waypoint.LongitudeDegrees>180)
        {reason="invalid_waypoint";return false;}
        var authority=source.RetainCleanupAuthority(sceneGeneration,actorId);
        if (authority==null) {reason="stale_or_foreign_actor";return false;}
        object actor=authority.Actor;
        string? blocked=Preflight(actor,out object? nativeRoot);
        if (blocked!=null) {reason=blocked;return false;}
        // Ordinary immediate native insertion preserves a simple unfinished waypoint queue;
        // never clear it or preempt engagement/other tasks or a competing movement controller.
        if (!ReadPreservableRoute(actor,nativeRoot!,out var priorLinks,out var priorTasks)) {reason="unsupported_existing_native_work";return false;}
        object task=create.Invoke(null,new[] {graph.Read(nativeRoot)})!;
        baseObject.SetValue(task,actor);reachable.SetValue(task,true);
        object destination=makePoint.Invoke(new object[] {waypoint.LatitudeDegrees,waypoint.LongitudeDegrees,0d});
        point.Set(task,destination);
        name.Set(task,"Commander navigation");height.Set(task,noHeightChange);setSpeed.Set(task,false);
        setCourse.Set(task,false);setTurn.Set(task,false);toCurrent.Set(task,false);formationManeuver.Set(task,false);
        setEmcon.SetValue(task,false);returnToFormation.SetValue(task,false);
        completionOrder.SetValue(task,Enum.Parse(completionOrder.FieldType,"None"));completionTarget.SetValue(task,"");presetAttack.SetValue(task,null);
        foreach (var listField in listEffects)
        {
            var list=listField.GetValue(task) as IList;
            if (list==null || list.Count>8) throw new InvalidOperationException("unexpected_native_waypoint_side_effect_list");
            list.Clear();
        }
        foreach (var effect in tupleEffects) effect.SetValue(task,Activator.CreateInstance(effect.FieldType));
        var item=new Owned {Actor=actor,Root=nativeRoot!,Task=task,ActorId=actorId,Scene=sceneGeneration,Authority=authority,PriorConnections=priorLinks,PriorTasks=priorTasks,
            Latitude=Convert.ToDouble(latitude.Read(destination),CultureInfo.InvariantCulture),Longitude=Convert.ToDouble(longitude.Read(destination),CultureInfo.InvariantCulture),
            Id="navigation-"+(nextTask=checked(nextTask+1)).ToString(CultureInfo.InvariantCulture)};
        owned.Add(actorId,item);taskId=item.Id; // Record exact resource BEFORE a native call can partially admit/throw.
        try
        {
            add.Invoke(nativeRoot,new[] {task});
            if (!Present(item) || !RetainedRouteMatches(item,true)) {reason="native_task_admission_not_confirmed";return false;}
        }
        catch (Exception exception) when (!(exception is OutOfMemoryException)) {reason="native_admission_fault_cleanup_required";return false;}
        reason="native_task_admitted_not_applied";return true;
    }

    private bool Matches(Owned item)
    {
        object? position=commandPosition.Read(item.Actor);
        return position!=null && Math.Abs(Convert.ToDouble(latitude.Read(position),CultureInfo.InvariantCulture)-item.Latitude)<1e-8 &&
            Math.Abs(Convert.ToDouble(longitude.Read(position),CultureInfo.InvariantCulture)-item.Longitude)<1e-8;
    }
    // Legacy single-actor probes must not silently inspect an arbitrary group member.
    private string SingleOwnedActor()
    {
        if (owned.Count>1) throw new InvalidOperationException("explicit_actor_required_for_group_inspection");
        foreach (string actor in owned.Keys) return actor;
        return "";
    }
    public SurfaceNavigationStatus Inspect()=>Inspect(SingleOwnedActor());
    public SurfaceNavigationStatus Inspect(string actorId)
    {
        AssertThread();var result=new SurfaceNavigationStatus();
        if (!owned.TryGetValue(actorId,out var item)) return result;
        result.TaskId=item.Id;result.ActorId=item.ActorId;result.SceneGeneration=item.Scene;result.State=OwnedTaskState.Interrupted;
        if (!ReferenceEquals(source.ResolveControlledActor(item.Scene,item.ActorId),item.Actor)) {result.ReasonCode="actor_or_lifecycle_changed";return result;}
        if (!ReferenceEquals(root.Read(item.Actor),item.Root)) {result.ReasonCode="native_root_changed";return result;}
        if (!(bool)hasControl.Read(item.Actor)! || !(bool)controllable.Read(item.Actor)! || (bool)graphDestroyed.Read(item.Root)! ||
            !ReferenceEquals(rootActor.Read(item.Root),item.Actor)) {result.ReasonCode="native_actor_or_root_unavailable";return result;}
        try {result.NativeTaskPresent=Present(item);result.NativeTaskPresenceKnown=true;}
        catch (Exception exception) when (!(exception is OutOfMemoryException)) {result.ReasonCode="native_task_membership_unavailable";return result;}
        result.CommandPositionMatches=Matches(item);
        result.RetainedRouteIntact=RetainedRouteMatches(item,result.NativeTaskPresent);
        result.CanCancelSafely=result.NativeTaskPresent && result.RetainedRouteIntact && CanRemoveWithoutOverwriting(item) && !item.CleanupAttempted;
        if (!result.NativeTaskPresent) {result.ReasonCode="owned_task_absent_not_completion_proof";return result;}
        string nativeStatus=Convert.ToString(status.Read(item.Task),CultureInfo.InvariantCulture) ?? "";
        object? machine=stateMachine.Read(item.Actor);
        bool human=(bool)manual.Read(item.Actor)!;
        result.MovementOwner=human ? MovementOwner.HumanOverride : machine!=null && currentState.Read(machine)?.GetType()==defaultState && courseValue.Read(course.Read(item.Actor))==null ? MovementOwner.NativeRoute : MovementOwner.Unknown;
        if (nativeStatus=="Running") {result.State=OwnedTaskState.NativeRunning;result.ReasonCode=result.CommandPositionMatches && result.MovementOwner==MovementOwner.NativeRoute ? "native_running_target_matches" : "native_running_not_actuator_proof";}
        else if (nativeStatus=="Resting") {result.State=OwnedTaskState.Admitted;result.ReasonCode="native_task_waiting";}
        else result.ReasonCode="native_task_terminal_requires_observation";
        return result;
    }

    public bool TryCancel(string taskId,out string reason)
    {
        AssertThread();
        foreach (var item in owned.Values)
            if (item.Id==taskId)
            {
                if (!Inspect(item.ActorId).CanCancelSafely) {reason="unsafe_or_unconfirmed_exact_cleanup";return false;}
                return CleanUp(item,out reason);
            }
        reason="foreign_or_unknown_task";return false;
    }
    private bool CleanUp(Owned item,out string reason)
    {
        if (item.CleanupAttempted || !source.CanCleanUpOwnedActor(item.Authority) || !ReferenceEquals(root.Read(item.Actor),item.Root) ||
            !ReferenceEquals(rootActor.Read(item.Root),item.Actor) || (bool)graphDestroyed.Read(item.Root)! ||
            !(bool)hasControl.Read(item.Actor)! || !(bool)controllable.Read(item.Actor)! ||
            !CanRemoveWithoutOverwriting(item)) {reason="unsafe_or_unconfirmed_exact_cleanup";return false;}
        if (!Present(item)) {owned.Remove(item.ActorId);reason="recorded_native_task_already_absent";return true;}
        if (!RetainedRouteMatches(item,true)) {reason="native_root_contains_external_work";return false;}
        object? before=commandPosition.Read(item.Actor);
        bool preserveBefore=before!=null && !Matches(item);
        item.CleanupAttempted=true; // No blind per-tick retries after partial/failed native cleanup.
        try
        {
            delete.Invoke(item.Root,new[] {item.Task});
            if (Present(item) || !RetainedRouteMatches(item,false) || (preserveBefore && !PointMatches(before,commandPosition.Read(item.Actor))))
                {reason="native_cleanup_not_confirmed";return false;}
        }
        catch (Exception exception) when (!(exception is OutOfMemoryException)) {reason="native_cleanup_fault_unconfirmed";return false;}
        owned.Remove(item.ActorId);reason="exact_native_task_absence_confirmed";return true;
    }
    // Trusted lifecycle/stop path only, not a way for caller JSON to regain invalidated handles.
    // May clean a pre-retained exact resource after a contact-capture fault, but cannot mutate an
    // actor that left the original player registry/side or overwrite a newer command position.
    public bool TryStopOwned(out string reason)=>TryStopOwned(SingleOwnedActor(),out reason);
    public bool TryStopOwned(string actorId,out string reason)
    {
        AssertThread();
        if (!owned.TryGetValue(actorId,out var item)) {reason="no_owned_native_resource";return true;}
        try {return CleanUp(item,out reason);}
        catch (Exception exception) when (!(exception is OutOfMemoryException)) {reason="native_cleanup_fault_unconfirmed";return false;}
    }
    public bool TryRetireAbsent(out string reason)=>TryRetireAbsent(SingleOwnedActor(),out reason);
    public bool TryRetireAbsent(string actorId,out string reason)
    {
        AssertThread();var inspection=Inspect(actorId);
        if (!owned.ContainsKey(actorId) || !inspection.NativeTaskPresenceKnown || inspection.NativeTaskPresent) {reason="native_task_absence_unconfirmed";return false;}
        owned.Remove(actorId);reason="native_task_absent_not_arrival_proof";return true;
    }
}
