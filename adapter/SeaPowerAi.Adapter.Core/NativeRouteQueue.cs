using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.Adapter.Core;

public sealed partial class NativeSurfaceNavigation
{
    private readonly NativeRouteBinding? routeBinding;
    private readonly NativeRouteTerrain? routeTerrain;
    private readonly Dictionary<string,QueuedRoute> nativeRoutes=new Dictionary<string,QueuedRoute>(StringComparer.Ordinal);
    private readonly Dictionary<object,(QueuedRoute Route,QueuedLeg Leg)> plannedTasks=new Dictionary<object,(QueuedRoute,QueuedLeg)>(NativePlayerObservationSource.IdentityComparer.Instance);
    private sealed class QueuedRoute
    {
        public NativePlayerObservationSource.ActorCleanupAuthority Authority=null!;
        public object Root=null!;
        public string Id="",ActorId="";
        public long Scene;
        public object? Formation;
        public HashSet<object>? Roster;
        public bool FormationScope,Interrupted,Unconfirmed;
        public NativeRouteLeg[]? Loop;
        public readonly List<QueuedLeg> Legs=new List<QueuedLeg>();
    }
    private sealed class QueuedLeg
    {
        public object Task=null!;
        public NativeRouteLeg Order=null!;
        public NativePlayerObservationSource.ActorCleanupAuthority? Anchor;
        public object? Target;
        public bool RefuelRequested;
        public bool Started,Finished,OutcomeSeen;
    }

    private bool BindFormationRoster(QueuedRoute route,string[]? roster,bool requireLeader=true)
    {
        if (roster==null) return route.Formation==null;
        if (route.Formation==null) return false;
        if (requireLeader && MovementRole(route.Authority.Actor,route.Formation,route.Scene).Role!=FormationControl.Leader) return false;
        var ids=new HashSet<string>(roster,StringComparer.Ordinal);var members=new HashSet<object>(NativePlayerObservationSource.IdentityComparer.Instance);
        foreach (var station in routeBinding!.Stations(route.Formation!))
        {
            object? member=routeBinding.StationUnit(station);if (member==null || !platformMovement!.IsAlive(member)) continue;
            if (source.OwnActorId(member) is not string id || !ids.Remove(id) ||
                !ReferenceEquals(source.ResolveControlledActor(route.Scene,id),member)) return false;
            members.Add(member);
        }
        if(ids.Count!=0)return false;
        route.Roster=members;return true;
    }

    internal bool TryFormationOrder(CommandEnvelope command,out string reason)
    {
        AssertThread();reason="native_formation_unavailable";
        if(routeBinding==null || !source.CommandsOwnedPlatform(command.SceneGeneration)) return false;
        var authority=source.RetainCleanupAuthority(command.SceneGeneration,command.ActorId);
        if(authority==null || (bool)manual.Read(authority.Actor)!) return false;
        if(command.SettingId is "join-formation" or "merge-formation")return CombineFormations(command,authority,out reason);
        if(formation.Read(authority.Actor) is not object group) return false;
        var route=new QueuedRoute {Authority=authority,Formation=group,Scene=command.SceneGeneration};
        if(!BindFormationRoster(route,command.FormationRoster,command.SettingId!="detach-formation")) {reason="formation_changed";return false;}
        if(command.SettingId=="formation-mode")
        {
            routeBinding.SetMode(group,command.SettingValue!);
            if(routeBinding.Mode(group)!=command.SettingValue) return false;
            reason="native_setting_order_returned_check_observation";return true;
        }
        bool leader=ReferenceEquals(routeBinding.Leader(group),authority.Actor);
        if((leader||command.SettingId=="disband-formation")&&!StopFormationRoutes(route.Roster!,out reason))return false;
        if(command.SettingId=="detach-formation") routeBinding.Detach(group,authority.Actor);else routeBinding.Disband(group);
        if(ReferenceEquals(formation.Read(authority.Actor),group)) {reason="native_formation_change_unconfirmed";return false;}
        reason="native_setting_order_returned_check_observation";return true;
    }

    public string? FormationMode(object? group)=>routeBinding?.Mode(group);

    private bool CeaseFireReady(object actor)=>platformMovement!.Ready(actor) && (bool)controllable.Read(actor)! && (bool)hasControl.Read(actor)! &&
        !(bool)manual.Read(actor)! && !routeBinding!.Refueling(actor) &&
        !(stateMachine.Read(actor) is object machine && currentState.Read(machine)?.GetType().FullName=="AircraftStates.AdvancedMissileEvasion");

    private bool CanOrderCeaseFire(long scene,object actor)=>source.CommandsOwnedPlatform(scene)&&routeBinding!=null&&CeaseFireReady(actor);

    private bool CanOrderFormationCeaseFire(long scene,object actor)=>
        formation.Read(actor) is object group&&CeaseFireFormationRoster(scene,actor,group)!=null;

    private List<object>? CeaseFireFormationRoster(long scene,object leader,object group)
    {
        if(routeBinding==null || !ReferenceEquals(routeBinding.Leader(group),leader))return null;
        var members=new List<object>();
        foreach(var station in routeBinding.Stations(group))
        {
            if(routeBinding.StationUnit(station) is not object member)continue;
            // Stock can recurse from an air leader to station members. Don't admit mixed or inconsistent membership.
            if(source.OwnActorId(member) is not string id || !ReferenceEquals(source.ResolveControlledActor(scene,id),member) ||
                !ReferenceEquals(formation.Read(member),group))return null;
            if(!platformMovement!.IsAlive(member))continue;
            if(!CeaseFireReady(member)||members.Count>=ContractValidation.MaximumOwnUnits)return null;
            members.Add(member);
        }
        return members.Exists(m=>ReferenceEquals(m,leader))?members:null;
    }

    internal bool TryCeaseFire(CommandEnvelope command,out string reason)
    {
        AssertThread();reason="native_cease_fire_unavailable";
        long scene=command.SceneGeneration;
        if(!source.CommandsOwnedPlatform(scene)||source.ResolveControlledActor(scene,command.ActorId) is not object actor)return false;
        bool formationScope=command.SettingId=="formation-cease-fire";
        object? group=null;List<object> members;
        if(formationScope)
        {
            group=formation.Read(actor);
            if(group==null||CeaseFireFormationRoster(scene,actor,group) is not { } roster)return false;
            var cited=new HashSet<string>(command.FormationRoster!,StringComparer.Ordinal);
            if(!roster.TrueForAll(member=>cited.Remove(source.OwnActorId(member)!))||cited.Count!=0){reason="formation_changed";return false;}
            // A nested stock aircraft call reads Shift to recall members even in the no-recall path.
            if(source.IsAircraft(actor)&&routeBinding!.ShiftHeld()){reason="native_cease_fire_shift_modifier_active";return false;}
            members=roster;
        }
        else
        {
            if(!CanOrderCeaseFire(scene,actor))return false;
            members=new List<object>{actor};
        }
        var attackLegs=new List<(QueuedRoute Route,QueuedLeg Leg)>();
        foreach(var member in members)
            if(source.OwnActorId(member) is string id&&nativeRoutes.TryGetValue(id,out var route))
                foreach(var leg in PresentLegs(route))if(routeBinding!.IsAttack(leg.Task))attackLegs.Add((route,leg));
        try
        {
            if(formationScope)routeBinding!.CeaseFormationFire(group!);else routeBinding!.CeaseUnitFire(actor);
        }
        finally
        {
            // Native Cease Fire can delete attack legs. Forget just those observed removed so a
            // retained navigation leg is not treated as an interrupted route and cleaned up too.
            foreach(var (route,leg) in attackLegs)
                if(SameRoot(route)&&IndexOf(RootConnections(route.Root),leg.Task)<0)
                {route.Legs.Remove(leg);plannedTasks.Remove(leg.Task);}
        }
        reason="native_cease_fire_order_returned_check_observation";return true;
    }

    private bool StopFormationRoutes(IEnumerable<object> members,out string reason)
    {
        foreach(var member in members)
            if(source.OwnActorId(member) is string id&&nativeRoutes.TryGetValue(id,out var route)&&!StopRoute(route,out reason))return false;
        reason="exact_native_route_absence_confirmed";return true;
    }

    private bool CombineFormations(CommandEnvelope command,NativePlayerObservationSource.ActorCleanupAuthority actor,out string reason)
    {
        reason="native_formation_join_unavailable";
        var target=source.RetainCleanupAuthority(command.SceneGeneration,command.TargetActorId!);
        if(target==null || formation.Read(target.Actor) is not object group || !platformMovement!.Ready(target.Actor) ||
            (bool)manual.Read(target.Actor)!)return false;
        var destination=new QueuedRoute{Authority=target,Formation=group,Scene=command.SceneGeneration};
        var origin=new QueuedRoute{Authority=actor,Formation=formation.Read(actor.Actor),Scene=command.SceneGeneration};
        bool merge=command.SettingId=="merge-formation";
        if(ReferenceEquals(origin.Formation,group)||!BindFormationRoster(destination,command.TargetFormationRoster)||
           (merge ? !BindFormationRoster(origin,command.FormationRoster) : origin.Formation!=null))return false;
        var moving=new List<object>{actor.Actor};
        if(merge)foreach(var member in origin.Roster!)if(!ReferenceEquals(member,actor.Actor))moving.Add(member);
        foreach(var member in moving)
            if(!platformMovement.Ready(member)||(bool)manual.Read(member)!||!routeBinding!.CanJoin(member,target.Actor))return false;
        if(!StopFormationRoutes(moving,out reason))return false; // Stock merge disbands the source and may copy its legacy waypoints.
        foreach(var member in moving)
        {
            routeBinding!.Join(group,member);
            if(!ReferenceEquals(formation.Read(member),group)){reason="native_formation_join_unconfirmed";return false;}
        }
        reason="native_setting_order_returned_check_observation";return true;
    }

    internal bool TryRefuel(long scene,string receiverId,string tankerId,out string reason)
    {
        reason="native_refuel_unavailable";
        if(routeBinding==null||!source.CommandsOwnedPlatform(scene)||receiverId==tankerId ||
            source.ResolveControlledActor(scene,receiverId) is not object receiver || source.ResolveControlledActor(scene,tankerId) is not object tanker)return false;
        if(RefuelReceiverBlock(receiver) is string blocked){reason=blocked;return false;}
        if(!platformMovement!.Ready(tanker)||!routeBinding.IsTanker(tanker)||!routeBinding.Compatible(tanker,receiver))return false;
        routeBinding.Refuel(receiver,tanker);
        if(!routeBinding.Refueling(receiver)){reason="native_refuel_order_unconfirmed";return false;}
        reason="native_setting_order_returned_check_observation";return true;
    }

    public bool CanTanker(object actor)=>routeBinding?.IsTanker(actor)==true;
    public bool CanReceiveFuel(object actor)=>routeBinding?.CanReceive(actor)==true;
    internal bool CanOrderRefuel(long scene,object actor)=>source.CommandsOwnedPlatform(scene)&&RefuelReceiverBlock(actor)==null;

    private string? RefuelReceiverBlock(object receiver)
    {
        if(routeBinding?.CanReceive(receiver)!=true)return "native_refuel_unavailable";
        if(!platformMovement!.Ready(receiver)||!(bool)controllable.Read(receiver)!||!(bool)hasControl.Read(receiver)!||(bool)manual.Read(receiver)!)
            return stateMachine.Read(receiver) is object machine && currentState.Read(machine)?.GetType().FullName=="AircraftStates.BingoFuel"
                ? "receiver_in_bingo_recovery" : "native_refuel_unavailable";
        return routeBinding.Refueling(receiver) ? "native_refuel_already_ordered" : null;
    }

    private object? RouteTarget(long scene,string id,out GeoPoint? destination)
    {
        destination=null;
        return source.TryResolveReportedContact(scene,id,out var vehicle,out destination,out _) ? routeBinding!.Target(vehicle!) : null;
    }

    private static bool SubDepth(string vertical)=>vertical is "surface" or "periscope" or "shallow" or "above_layer" or "below_layer" or "deep" or "very_deep";

    internal bool TryQueueRoute(CommandEnvelope command,NativeSurfaceEngagement? stores,out string taskId,out string reason,out RouteLandIntersection? land)
    {
        AssertThread();taskId="";reason="native_route_unavailable";land=null;
        if (routeBinding==null || !source.CommandsOwnedPlatform(command.SceneGeneration) || selectedScene!=command.SceneGeneration || owned.ContainsKey(command.ActorId)) return false;
        var authority=source.RetainCleanupAuthority(command.SceneGeneration,command.ActorId);if (authority==null) return false;
        object actor=authority.Actor;object? group=formation.Read(actor);
        var binding=MovementRole(actor,group,command.SceneGeneration);
        var legs=command.RouteLegs!;
        nativeRoutes.TryGetValue(command.ActorId,out var previous);
        if (previous?.Id!=command.TargetTaskId) {reason="native_route_identity_changed";return false;}
        if (previous!=null && (!CanEditRoute(previous)||previous.Interrupted&&(command.RouteLegs?.Length??0)>0)) {reason="native_route_not_editable";return false;}
        var item=new QueuedRoute {ActorId=command.ActorId,Scene=command.SceneGeneration,Authority=authority,Formation=group,FormationScope=command.MovementScope==MovementScope.Formation};
        item.Loop=command.RouteLoop?legs:null;
        if (legs.Length>0 && (!MoveScopeAllowed(binding.Role,command.MovementScope) || !BindFormationRoster(item,command.FormationRoster,item.FormationScope)))
        {reason="formation_changed";return false;}
        if(legs.Length==0&&previous!=null) {item.Formation=previous.Formation;item.Roster=previous.Roster;item.FormationScope=previous.FormationScope;}
        object? nativeRoot;
        if (previous==null)
        {
            if (Preflight(actor,out nativeRoot,true) is string blocked) {reason=blocked;return false;}
            if (!ReadPreservableRoute(actor,nativeRoot!,out _,out _,true)) {reason="unsupported_existing_native_work";return false;}
        }
        else nativeRoot=previous.Root;
        item.Root=nativeRoot!;
        var links=RootConnections(item.Root);
        var pending=previous==null ? new List<QueuedLeg>() : PresentLegs(previous);
        // Keep a running leg. Replace only our not-yet-started suffix by exact task identity.
        var replaceable=pending.FindAll(x=>!x.Started && Status(x.Task)=="Resting");
        foreach (var leg in pending) if (!replaceable.Contains(leg)) item.Legs.Add(leg);
        bool keepHold=item.Legs.Exists(x=>!x.Finished&&(x.Order.Relative?.HoldStation==true || x.Order.Finish!=null));
        if (legs.Length+item.Legs.Count>ContractValidation.MaximumWaypoints || links.Count-replaceable.Count+legs.Length>MaximumRootConnections ||
            (keepHold && legs.Length>0)) {reason="native_route_capacity_or_terminal_leg";return false;}
        if (previous!=null && legs.Length>0 && item.Legs.Count>0 &&
            (!ReferenceEquals(previous.Formation,item.Formation) || previous.FormationScope!=item.FormationScope ||
             !(previous.Roster==null ? item.Roster==null : item.Roster!=null && previous.Roster.SetEquals(item.Roster))))
        {reason="native_running_leg_scope_changed";return false;}

        var prepared=new List<(NativeRouteLeg Leg,object? Absolute,NativePlayerObservationSource.ActorCleanupAuthority? Anchor,object? Target,object? TargetPoint,object? Visual,string? Ammo)>();
        Dictionary<string,int>? buoyRemaining=null;
        foreach (var leg in legs)
        {
            if ((leg.Vertical!=null && (leg.Relative!=null || (SubDepth(leg.Vertical) ? !submarine.IsInstanceOfType(actor) : !source.IsAircraft(actor)))) ||
                leg.AltitudeFeet!=null&&!source.IsAircraft(actor) || leg.DepthFeet!=null&&!submarine.IsInstanceOfType(actor) ||
                (leg.Finish=="return_to_base" && !source.IsAircraft(actor)) || (leg.Finish=="return_to_station" && binding.Role!=FormationControl.Follower) ||
                !routeBinding.Fits(actor,leg)) {reason="native_route_setting_not_fitted";return false;}
            if(leg.TankerId is string tankerId && (!routeBinding.CanReceive(actor)||
                source.ResolveControlledActor(command.SceneGeneration,tankerId) is not object tanker||!routeBinding.IsTanker(tanker)||!routeBinding.Compatible(tanker,actor)))
            {reason="native_refuel_unavailable";return false;}
            object? absolute=leg.Point==null?null:MakePoint(leg.Point,leg.AltitudeFeet??-leg.DepthFeet??0d);
            var anchor=leg.Relative==null?null:source.RetainCleanupAuthority(command.SceneGeneration,leg.Relative.ReferenceActorId);
            if (leg.Relative!=null && (anchor==null || !platformMovement!.IsAlive(anchor.Actor))) {reason="relative_anchor_unavailable";return false;}
            object? target=null,targetPoint=absolute,visual=null;string? ammo=null;
            if (leg.VisualTrackId is string visualId && (visual=RouteTarget(command.SceneGeneration,visualId,out _))==null)
            {reason="route_visual_track_unavailable";return false;}
            if (leg.Attack is NativeWaypointAttack attack)
            {
                if (command.MovementScope==MovementScope.Formation && attack.WeaponId!=null && routeBinding.IsLocal(group!))
                {reason="native_formation_attack_requires_nonlocal_mode";return false;}
                if (attack.TrackId is string track)
                {
                    target=RouteTarget(command.SceneGeneration,track,out var estimate);
                    if (target==null || estimate==null) {reason="route_attack_track_unavailable";return false;}
                    targetPoint=MakePoint(estimate);
                }
                else if (attack.Point!=null) targetPoint=MakePoint(attack.Point);
                if (attack.WeaponId is string weapon)
                {
                    if (stores==null || !stores.TryResolveWaypointWeapon(command.SceneGeneration,command.ActorId,weapon,attack.Rounds!.Value,target!=null,out ammo,out var stock))
                    {reason="route_weapon_unavailable";return false;}
                    if (stock is int onBoard)
                    {
                        buoyRemaining??=new Dictionary<string,int>(StringComparer.Ordinal);
                        if (!buoyRemaining.TryGetValue(ammo!,out int remaining))
                        {
                            remaining=onBoard;
                            for (int j=0;j<links.Count;j++)
                                if (TaskAt(links,j) is object existing && !replaceable.Exists(x=>ReferenceEquals(x.Task,existing)))
                                    remaining-=routeBinding.PendingDrops(existing,ammo!);
                        }
                        remaining-=attack.Rounds.Value;
                        if (remaining<0) {reason="route_sonobuoy_stock_exceeded";return false;}
                        buoyRemaining[ammo!]=remaining;
                    }
                }
                else ammo="Auto";
            }
            prepared.Add((leg,absolute,anchor,target,targetPoint,visual,ammo));
        }

        if (prepared.Count>0 && (source.Kind(actor) is UnitKind.Surface or UnitKind.Submarine) && routeTerrain!.Available())
        {
            object? FixedDestination(object? task)=>task!=null && (task.GetType()==waypointType || routeBinding.IsAttack(task))
                ? routeBinding.WaypointPosition(task) : null;
            object? origin=item.Legs.Count>0 ? FixedDestination(item.Legs[item.Legs.Count-1].Task) : routeTerrain.Position(actor);
            // A leading attack appends after retained stock work, unlike an ordinary first leg.
            if (item.Legs.Count==0 && legs[0].Attack!=null)
                for (int i=links.Count-1;i>=0;i--)
                {
                    var task=TaskAt(links,i);
                    if (replaceable.Exists(leg=>ReferenceEquals(leg.Task,task))) continue;
                    origin=FixedDestination(task);break;
                }
            for (int i=0;i<prepared.Count;i++)
            {
                var destination=prepared[i].Absolute;
                if (destination!=null && routeTerrain.FirstLand(origin,destination) is GeoPoint hit)
                {land=new RouteLandIntersection {LegNumber=i+1,Point=hit};reason="native_route_crosses_land";return false;}
                origin=destination; // A moving leg gives the next leg no fixed origin.
            }
            if (command.RouteLoop && routeTerrain.FirstLand(origin,prepared[0].Absolute!) is GeoPoint closure)
            {land=new RouteLandIntersection {LegNumber=1,Point=closure};reason="native_route_crosses_land";return false;}
        }

        item.Id=previous?.Id??"route-"+(++nextTask).ToString(CultureInfo.InvariantCulture);
        if (previous!=null && !RemoveLegs(previous,replaceable,out reason)) return false;
        if (previous!=null) ForgetRoute(previous);
        if (legs.Length==0 && item.Legs.Count==0) {taskId=item.Id;reason="native_route_future_cleared";return true;}
        nativeRoutes[command.ActorId]=item;taskId=item.Id;
        foreach (var leg in item.Legs) plannedTasks[leg.Task]=(item,leg);
        foreach (var p in prepared)
        {
            object? task=null;int index=0,countBefore=links.Count;
            object? after=item.Legs.Count==0?null:item.Legs[item.Legs.Count-1].Task;
            // Insert the plan before unrelated queued work, leaving a running owned leg alone on revision.
            try
            {
                if (p.Leg.Attack!=null)
                {
                    if (after==null && links.Count>0)
                    {
                        // Native attack insertion can only append or insert after an anchor. A new
                        // route starting with attack must not jump ahead of existing scenario orders.
                        after=TaskAt(links,links.Count-1);index=links.Count;
                    }
                    else if (after!=null) index=IndexOf(links,after)+1;
                    task=routeBinding.Attack(actor,after,p.Absolute!,p.TargetPoint!,p.Target,p.Ammo!,p.Leg.Attack,item.FormationScope);
                    if (task==null) throw new InvalidOperationException("native_attack_waypoint_refused");
                }
                else
                {
                    task=p.Anchor==null?create.Invoke(null,new[]{graph.Read(item.Root)})!:platformMovement!.CreateRelative(graph.Read(item.Root)!,p.Anchor.Actor,p.Leg.Relative!);
                    if (p.Anchor==null) {point.Set(task,p.Absolute!);name.Set(task,"Commander waypoint");}
                    InitializeLeg(task,actor,p.Leg,p.Visual);
                    if (after==null) add.Invoke(item.Root,new[]{task});else {index=IndexOf(links,after)+1;routeBinding.Append(item.Root,task,after);}
                }
                if (p.Leg.Attack!=null)
                {
                    if(p.Leg.AltitudeFeet!=null||p.Leg.DepthFeet!=null)
                    {
                        // The stock factory inherits height from design-time selection; only replace
                        // height, not its chosen horizontal release/approach point.
                        var where=source.Point(point.Read(task));point.Set(task,MakePoint(where,p.Leg.AltitudeFeet??-p.Leg.DepthFeet??0d));
                    }
                    InitializeLeg(task,actor,p.Leg,p.Visual);
                }
                if (!ReferenceEquals(TaskAt(links,index),task)) throw new InvalidOperationException("native_route_insertion_unconfirmed");
                TrackLeg(item,new QueuedLeg {Task=task,Order=p.Leg,Anchor=p.Anchor,Target=p.Target});
            }
            catch (Exception ex) when (!(ex is OutOfMemoryException))
            {
                // Stock insertion may succeed before a view-model notification throws.
                if (links.Count==countBefore+1 && index>=0 && index<links.Count && TaskAt(links,index) is object candidate &&
                    (ReferenceEquals(candidate,task) || (task==null && routeBinding.IsAttack(candidate) && !KnownTask(item,candidate) &&
                        ReferenceEquals(baseObject.GetValue(candidate),actor))))
                    TrackLeg(item,new QueuedLeg {Task=candidate,Order=p.Leg,Anchor=p.Anchor,Target=p.Target});
                item.Interrupted=true;reason="native_route_partial_admission";
                if (StopRoute(item,out _)) taskId="";
                return false;
            }
        }
        try
        {
            // Stock move-to publishes CommandPosition after inserting the first leg. The
            // aircraft's exact Loitering -> Default predicate needs it to leave orbit.
            if(previous==null && AircraftLoitering(actor) && commandPosition.Read(actor)==null &&
                item.Legs.Count>0 && ReferenceEquals(TaskAt(links,0),item.Legs[0].Task) &&
                routeBinding.WaypointPosition(item.Legs[0].Task) is object destination)
                commandPosition.Write(actor,destination);
            if (previous==null && binding.Role==FormationControl.Follower && platformMovement!.Following(binding.Station!))
            {
                platformMovement.Maneuver(group!,actor);
                if (platformMovement.Following(binding.Station!)) throw new InvalidOperationException("native_independent_maneuver_unconfirmed");
            }
        }
        catch (Exception ex) when (!(ex is OutOfMemoryException))
        {item.Interrupted=true;reason="native_independent_maneuver_unconfirmed";if (StopRoute(item,out _)) taskId="";return false;}
        reason=previous==null?"native_route_queued":"native_route_future_revised";return true;
    }

    private object MakePoint(GeoPoint p,double feet=0)=>makePoint.Invoke(new object[]{p.LatitudeDegrees,p.LongitudeDegrees,feet==0?0d:routeBinding!.Height(feet)});

    // Keep one circuit in the native queue at a time. Re-enqueue only after verified
    // completion, never after disappearance or an interrupted leg.
    internal bool TryContinueRouteLoop(string actorId)
    {
        if(!nativeRoutes.TryGetValue(actorId,out var r)||r.Loop==null||!FormationMatchesAtTrigger(r)||
            !platformMovement!.Ready(r.Authority.Actor)||(bool)manual.Read(r.Authority.Actor)!||
            !RouteController(r.Authority.Actor,true)||courseValue.Read(course.Read(r.Authority.Actor))!=null)return false;
        var old=new List<QueuedLeg>(r.Legs);r.Legs.Clear();foreach(var leg in old)plannedTasks.Remove(leg.Task);
        try
        {
            var links=RootConnections(r.Root);if(links.Count+r.Loop.Length>MaximumRootConnections){r.Interrupted=true;return false;}
            object? after=null;
            foreach(var order in r.Loop)
            {
                var task=create.Invoke(null,new[]{graph.Read(r.Root)})!;
                point.Set(task,MakePoint(order.Point!,order.AltitudeFeet??-order.DepthFeet??0d));name.Set(task,"Commander patrol waypoint");
                InitializeLeg(task,r.Authority.Actor,order,null);TrackLeg(r,new QueuedLeg{Task=task,Order=order});
                if(after==null)add.Invoke(r.Root,new[]{task});else routeBinding!.Append(r.Root,task,after);
                int index=after==null?0:IndexOf(links,after)+1;
                if(!ReferenceEquals(TaskAt(links,index),task))throw new InvalidOperationException("native_loop_insertion_unconfirmed");
                after=task;
            }
            if(AircraftLoitering(r.Authority.Actor)&&commandPosition.Read(r.Authority.Actor)==null&&routeBinding!.WaypointPosition(r.Legs[0].Task) is object next)
                commandPosition.Write(r.Authority.Actor,next);
            return true;
        }
        catch(Exception ex) when(!(ex is OutOfMemoryException)){r.Interrupted=true;return false;}
    }
    private void InitializeLeg(object task,object actor,NativeRouteLeg leg,object? visual)
    {
        baseObject.SetValue(task,actor);reachable.SetValue(task,leg.Relative?.HoldStation!=true);
        if (leg.Relative==null)
        {
            setCourse.Set(task,false);setTurn.Set(task,false);toCurrent.Set(task,false);formationManeuver.Set(task,false);presetAttack.SetValue(task,null);
        }
        string? heightState=leg.Vertical switch {"shallow" or "very_low"=>"VeryLow","above_layer"=>"Low","below_layer"=>"Medium",
            "deep"=>"High","very_deep" or "very_high"=>"VeryHigh",_=>leg.Vertical};
        if(leg.AltitudeFeet!=null||leg.DepthFeet!=null)heightState="Number";
        height.Set(task,heightState==null?noHeightChange:Enum.Parse(height.ValueType,heightState,true));
        setSpeed.Set(task,leg.Speed!=null);
        setEmcon.SetValue(task,leg.Emcon==true);returnToFormation.SetValue(task,leg.Finish=="return_to_station");
        completionOrder.SetValue(task,Enum.Parse(completionOrder.FieldType,leg.Finish=="return_to_base"?"ReturnToBase":"None"));
        completionTarget.SetValue(task,"");
        foreach (var field in listEffects) ((IList)field.GetValue(task)!).Clear();
        if (visual!=null) ((IList)listEffects[0].GetValue(task)!).Add(visual);
        foreach (var field in tupleEffects) field.SetValue(task,Activator.CreateInstance(field.FieldType));
        if (leg.Emcon==true && leg.Relative==null)
        {
            // Stock absolute waypoint EMCON is encoded as explicit sensor-off tuples.
            foreach (var field in tupleEffects) if (field!=tupleEffects[0]) field.SetValue(task,(true,false));
        }
        routeBinding!.Configure(task,leg);
    }

    private int IndexOf(IList links,object task)
    {for(int i=0;i<links.Count;i++) if(ReferenceEquals(TaskAt(links,i),task))return i;return -1;}
    private string Status(object task)=>Convert.ToString(status.Read(task),CultureInfo.InvariantCulture)??"";
    private static bool KnownTask(QueuedRoute r,object task)=>r.Legs.Exists(l=>ReferenceEquals(l.Task,task));
    private List<QueuedLeg> PresentLegs(QueuedRoute r)
    {
        if(!SameRoot(r))return new List<QueuedLeg>();
        var links=RootConnections(r.Root);
        return r.Legs.FindAll(l=>IndexOf(links,l.Task)>=0);
    }
    private NativeRouteLeg[] PendingLegs(QueuedRoute r)=>PresentLegs(r).ConvertAll(l=>l.Order.Project(l.Started||Status(l.Task)=="Running")).ToArray();
    private void TrackLeg(QueuedRoute r,QueuedLeg l) {r.Legs.Add(l);plannedTasks[l.Task]=(r,l);}
    private void ForgetRoute(QueuedRoute r) {foreach(var leg in r.Legs) plannedTasks.Remove(leg.Task);nativeRoutes.Remove(r.ActorId);}
    private bool SameRoot(QueuedRoute r)=>ReferenceEquals(root.Read(r.Authority.Actor),r.Root) &&
        !(bool)graphDestroyed.Read(r.Root)! && ReferenceEquals(rootActor.Read(r.Root),r.Authority.Actor);
    private bool CanEditRoute(QueuedRoute r)=>!r.Unconfirmed && SameRoot(r) && source.CanCleanUpOwnedActor(r.Authority);
    private bool CanRemoveLeg(QueuedRoute r,QueuedLeg leg)
    {
        if (Status(leg.Task)!="Running") return true;
        object? current=commandPosition.Read(r.Authority.Actor);
        return current==null || PointMatches(current,leg.Anchor!=null?platformMovement!.LastRelativePosition.Read(leg.Task):point.Read(leg.Task));
    }
    private bool RemoveLegs(QueuedRoute r,List<QueuedLeg> legs,out string reason)
    {
        reason="unsafe_or_unconfirmed_exact_cleanup";
        if (!CanEditRoute(r) || legs.Exists(l=>!CanRemoveLeg(r,l))) return false;
        object? before=commandPosition.Read(r.Authority.Actor);
        bool preserve=before!=null&&legs.TrueForAll(l=>Status(l.Task)!="Running");
        try
        {
            for(int i=legs.Count-1;i>=0;i--)
            {
                var task=legs[i].Task;if (IndexOf(RootConnections(r.Root),task)<0)continue;
                delete.Invoke(r.Root,new[]{task});
                if (IndexOf(RootConnections(r.Root),task)>=0) {r.Unconfirmed=true;return false;}
            }
            if(preserve&&!PointMatches(before,commandPosition.Read(r.Authority.Actor))) {r.Unconfirmed=true;return false;}
        }
        catch (Exception ex) when (!(ex is OutOfMemoryException)) {r.Unconfirmed=true;return false;}
        reason="exact_native_route_absence_confirmed";return true;
    }
    private bool StopRoute(QueuedRoute r,out string reason)
    {
        r.Interrupted=true;
        if (!CanEditRoute(r)) {reason="unsafe_or_unconfirmed_exact_cleanup";return false;}
        var present=PresentLegs(r);
        var future=present.FindAll(l=>Status(l.Task)!="Running");
        if(future.Count>0&&!RemoveLegs(r,future,out reason))return false;
        if (!RemoveLegs(r,present.FindAll(l=>!future.Contains(l)),out reason)) return false;
        ForgetRoute(r);return true;
    }
    private SurfaceNavigationStatus InspectRoute(QueuedRoute r)
    {
        var s=new SurfaceNavigationStatus {ActorId=r.ActorId,TaskId=r.Id,SceneGeneration=r.Scene,State=OwnedTaskState.Interrupted,ReasonCode="native_route_unavailable"};
        if (!SameRoot(r) || !source.CanCleanUpOwnedActor(r.Authority)) return s;
        var present=PresentLegs(r);s.NativeTaskPresenceKnown=true;s.NativeTaskPresent=present.Count>0;
        s.RetainedRouteIntact=FormationMatchesAtTrigger(r);s.NativeRouteFinished=!s.NativeTaskPresent&&!r.Interrupted&&r.Legs.Count>0&&r.Legs.TrueForAll(l=>l.Finished);
        s.CanCancelSafely=!r.Unconfirmed&&present.Count>0&&!present.Exists(l=>!CanRemoveLeg(r,l));
        if (!s.NativeTaskPresent || r.Interrupted || !s.RetainedRouteIntact || r.Legs.Exists(l=>!present.Contains(l)&&!l.OutcomeSeen)) return s;
        s.MovementOwner=(bool)manual.Read(r.Authority.Actor)!?MovementOwner.HumanOverride:MovementOwner.NativeRoute;
        var first=present[0];
        s.State=Status(first.Task)=="Running"?OwnedTaskState.NativeRunning:OwnedTaskState.Admitted;
        s.CommandPositionMatches=s.State!=OwnedTaskState.NativeRunning || commandPosition.Read(r.Authority.Actor)==null || CanRemoveLeg(r,first);
        s.RelativeAnchorUnavailable=present.Exists(l=>l.Anchor!=null && (!source.CanCleanUpOwnedActor(l.Anchor) || !platformMovement!.IsAlive(l.Anchor.Actor)));
        s.ReasonCode="native_route_pending";return s;
    }

    private (QueuedRoute Route,QueuedLeg Leg)? FindLeg(object task)=>plannedTasks.TryGetValue(task,out var work)?work:((QueuedRoute,QueuedLeg)?)null;
    public bool IsPlannedWaypoint(object task)=>plannedTasks.ContainsKey(task);
    public bool AllowPlannedWaypointUpdate(object task,bool starting=false)
    {
        if (FindLeg(task) is not { } work) return true; // Never gate stock or human work.
        if (work.Route.Interrupted) return false;
        // Native effects can run between observations. Recheck the exact formation and
        // explicit target at this boundary, not only when the model submitted the route.
        var actor=work.Route.Authority.Actor;
        if (!ReferenceEquals(source.ControlledSide,work.Route.Authority.Side) || !platformMovement!.Ready(actor) ||
            !(bool)hasControl.Read(actor)! || (bool)manual.Read(actor)! || !FormationMatchesAtTrigger(work.Route) ||
            work.Leg.Order.Attack?.WeaponId!=null && work.Route.FormationScope && routeBinding!.IsLocal(work.Route.Formation!) ||
            work.Leg.Anchor is { } anchor && !platformMovement.IsAlive(anchor.Actor))
        {work.Route.Interrupted=true;return false;}
        if(starting)work.Leg.Started=true;
        return true;
    }
    private bool FormationMatchesAtTrigger(QueuedRoute route)
    {
        if (!ReferenceEquals(formation.Read(route.Authority.Actor),route.Formation)) return false;
        if (route.Roster==null) return true;
        if (route.FormationScope&&platformMovement!.Read(route.Authority.Actor,route.Formation).Role!=FormationControl.Leader) return false;
        foreach(var station in routeBinding!.Stations(route.Formation!))
        {
            var member=routeBinding.StationUnit(station);if(member==null || !platformMovement!.IsAlive(member))continue;
            if(!route.Roster.Contains(member))return false;
        }
        return true; // Losing a follower does not widen the authorized participant set.
    }
    public bool AllowPlannedWaypointAttack(object task)
    {
        if (!AllowPlannedWaypointUpdate(task)) return false;
        if (FindLeg(task) is not { } work || work.Leg.Order.Attack?.TrackId is not string track || routeBinding!.Triggered(task)) return true;
        // Use the last captured, side-admitted handle here. Do not enumerate the plot on
        // every native waypoint update; full target validation already ran on admission.
        if (source.AdmittedVehicle(track) is object vehicle && ReferenceEquals(routeBinding!.Target(vehicle),work.Leg.Target)) return true;
        work.Route.Interrupted=true;return false;
    }
    public bool PlannedAttackTriggered(object task)=>routeBinding?.IsAttack(task)==true&&routeBinding.Triggered(task);
    public bool IsPlannedAttack(object task)=>routeBinding?.IsAttack(task)==true;
    public string? ObservePlannedWaypointFinish(object task,bool arrived)
    {
        if (FindLeg(task) is not { } work) return null;
        work.Leg.OutcomeSeen=true;
        work.Leg.Finished=IsPlannedAttack(task)?PlannedAttackTriggered(task)&&!work.Route.Interrupted:arrived;
        return work.Route.Id;
    }

    public string[]? PlannedCompletionActions(object task,bool refuelOrdered)
    {
        if(FindLeg(task) is not { } work)return null;
        // These settings are invoked by the native completion callback, not at leg start.
        var order=work.Leg.Order;var actions=new List<string>();
        if(order.Emcon==true)actions.Add("emcon");
        if(order.AirRadar!=null)actions.Add("air_radar");
        if(order.SurfaceRadar!=null)actions.Add("surface_radar");
        if(order.ActiveSonar!=null)actions.Add("active_sonar");
        if(order.TowedSonar!=null)actions.Add("towed_sonar");
        if(order.Posture!=null)actions.Add("posture");
        if(order.VisualTrackId!=null)actions.Add("visual_identify");
        if(order.Finish is "return_to_base" or "return_to_station")actions.Add(order.Finish);
        if(refuelOrdered)actions.Add("refuel");
        return actions.Count==0?null:actions.ToArray();
    }

    public bool FinishPlannedRefuel(object task)
    {
        if(FindLeg(task) is not { } work||!work.Leg.Finished||work.Leg.RefuelRequested||work.Leg.Order.TankerId is not string tanker)return false;
        work.Leg.RefuelRequested=true;
        if(TryRefuel(work.Route.Scene,work.Route.ActorId,tanker,out _))return true;
        work.Route.Interrupted=true;return false;
    }
}
