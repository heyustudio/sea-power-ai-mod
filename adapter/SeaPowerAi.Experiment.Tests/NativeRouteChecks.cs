using System;
using System.Reflection;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.Experiment.Tests;

internal static class NativeRouteChecks
{
    private static void Check(bool ok,string why) {if(!ok)throw new Exception("Native route invariant: "+why);}
    public static void Run()
    {
        var side=PlayerObservationChecks.World();side._taskforceUnits.Clear();var group=new SeaPower.UnitFormation();
        var ship=new SeaPower.Vessel {Formation=group};var wing=new SeaPower.Vessel {Formation=group};
        var lead=new SeaPower.Station {UnitObject=ship};group.LeaderStation=lead;group.Stations.Add(lead);group.Stations.Add(new SeaPower.Station {UnitObject=wing});
        side._taskforceUnits.Add(ship);side._taskforceUnits.Add(wing);
        ship.AmmunitionNameToAmmunitionDictionary.Add("fitted",new SeaPower.Ammunition());ship.AmmunitionAmountDictionary.Add("fitted",4);
        var vehicle=(SeaPower.Vehicle)side.PlottingTable.Vehicles[0]!;vehicle.AllowExecutionTargetRead=true;vehicle.ExecutionTarget=new SeaPower.Vessel {Owned=false};
        var old=new SeaPower.GoToWaypointTask {_baseObject=ship};old._waypointGeoPos.value=new SeaPower.GeoPosition(31,41);
        old._setCourse.value=old._setTurn.value=old._toCurrentPosition.value=false;ship._userRoot.AddTaskNow(old);
        var game=Assembly.GetExecutingAssembly();var source=new NativePlayerObservationSource(game,"native-route-test",allowSurfaceCommands:true,
            surfaceEngagementMode:NativeSurfaceEngagement.PlatformMode,companionIdentity:new CompanionMatchIdentity());
        var nav=new NativeSurfaceNavigation(game,source,true);var stores=new NativeSurfaceEngagement(game,source);var controls=new NativePlatformControls(game,source);
        Check(nav.TrySelectOwnedPlatform(source.Capture().Observation!,(_,_)=>true),"formation profile armed");
        var broker=new SurfaceCommandBroker(nav,stores,controls:controls);long wall=1000;
        ObservationEnvelope Capture()
        {
            var s=source.Capture(wall).Observation!;controls.ProjectCapabilities(s);nav.ProjectCapabilities(s);stores.ProjectCapabilities(s);broker.Retain(s,wall);wall+=10;return s;
        }
        CommandFeedback Apply(CommandEnvelope a)
        {
            var queued=broker.Submit(ContractJson.Encode(a),wall-9);if(queued.Stage==FeedbackStage.Rejected)return queued;
            Check(broker.ApplyNext(wall-8),"apply queued command");broker.TryTakeFeedback(out var reply);return reply!;
        }
        var s=Capture();string leader=s.OwnUnits[0].ActorId,member=s.OwnUnits[1].ActorId;
        var point=new GeoPoint{LatitudeDegrees=32,LongitudeDegrees=41};var next=new GeoPoint{LatitudeDegrees=33,LongitudeDegrees=41};
        var attack=new NativeWaypointAttack {TrackId=s.Contacts[0].TrackId,WeaponId=s.OwnUnits[0].SurfaceWeapons!.Entries[0].WeaponId,Rounds=1};
        var plan=SurfaceCommandBrokerChecks.Command(s,"route-start");plan.Waypoints=null;plan.MovementScope=MovementScope.Formation;plan.FormationRoster=new[]{leader};
        plan.RouteLegs=new[]{new NativeRouteLeg {Point=point,Speed="full",SurfaceRadar=true,Posture="free"},
            new NativeRouteLeg {Point=next,Attack=attack},new NativeRouteLeg {Point=point,Attack=new NativeWaypointAttack {Point=next,Radius=5}},new NativeRouteLeg {Point=next}};
        Check(Apply(plan).ReasonCode=="formation_changed" && ship._userRoot.outConnections.Count==1,"partial formation cannot queue work");
        plan.CommandId="route-full";plan.FormationRoster=new[]{leader,member};var accepted=Apply(plan);
        object Task(int index)=>((NodeCanvas.BehaviourTrees.ActionNode)ship._userRoot.outConnections[index].targetNode).task;
        var approach=(SeaPower.GoToWaypointTask)Task(0);var attackTask=(SeaPower.AttackAtWaypoint)Task(1);var area=(SeaPower.AttackAtWaypoint)Task(2);
        Check(accepted.Stage==FeedbackStage.TaskAdmitted && approach._setSurfaceSearchRadars==(true,true) && approach._setWeaponStatus==(true,SeaPower.ObjectBase.WeaponStatus.Free) &&
            attackTask.FormationAttack&&attackTask.DetectedOnly&&ReferenceEquals(attackTask.Target,vehicle.ExecutionTarget)&&
            area._ammunitionName=="Auto"&&area.Radius>0&&area.DetectedOnly&&ReferenceEquals(Task(4),old)&&wing._userRoot.outConnections.Count==0,
            "one native leader route with both attack modes and preserved unrelated work");
        var effect=new BattlefieldEvent{Kind="waypoint_arrived",TaskId=accepted.TaskId,WaypointActions=nav.PlannedCompletionActions(approach,false)};
        s.BattlefieldEvents=new[]{effect};
        Check(string.Join(",",ContractJson.Decode<ObservationEnvelope>(ContractJson.Encode(s)).BattlefieldEvents![0].WaypointActions!)=="surface_radar,posture" &&
            nav.PlannedCompletionActions(Task(3),false)==null,"waypoint completion tags round-trip, excluding leg-start speed and plain arrivals");
        s=Capture();approach.status=NodeCanvas.Framework.Status.Running;ship.CommandPosition=approach._waypointGeoPos.value;
        var revise=SurfaceCommandBrokerChecks.Command(s,"route-revise");revise.Waypoints=null;revise.MovementScope=MovementScope.Formation;
        revise.FormationRoster=new[]{leader,member};revise.TargetTaskId=accepted.TaskId;revise.RouteLegs=new[]{new NativeRouteLeg {Point=next,Attack=attack}};
        Check(Apply(revise).Stage==FeedbackStage.TaskAdmitted && ReferenceEquals(Task(0),approach) && ReferenceEquals(Task(2),old) &&
            nav.AllowPlannedWaypointAttack(Task(1)),"revision retains running approach and replaces only the owned suffix");
        var newcomer=new SeaPower.Vessel{Formation=group};group.Stations.Add(new SeaPower.Station{UnitObject=newcomer});
        Check(!nav.AllowPlannedWaypointAttack(Task(1)),"pending formation attack cannot enlist an unadmitted new member");
        Check(broker.PollNative() && broker.TryTakeFeedback(out var stopped) && stopped!.Stage==FeedbackStage.Interrupted &&
            ship._userRoot.outConnections.Count==1 && ReferenceEquals(Task(0),old),"interruption cancels only the exact owned legs");

        group.Stations.RemoveAt(2);s=Capture();
        var mode=SurfaceCommandBrokerChecks.Command(s,"follow-mode");mode.Kind=CommandKind.SetPlatformSetting;mode.Waypoints=null;
        mode.NavigationPolicy=NavigationPolicy.Unspecified;mode.SettingId="formation-mode";mode.SettingValue="synchronized";mode.FormationRoster=new[]{leader,member};
        Check(Apply(mode).Stage==FeedbackStage.Completed && group.SelectedControlMode==SeaPower.UnitFormation.ControlMode.Synchronized &&
            ReferenceEquals(Task(0),old),"stock control mode does not rewrite the route");
        mode.CommandId="detach-wing";mode.ActorId=member;mode.SettingId="detach-formation";mode.SettingValue="start";
        Check(Apply(mode).Stage==FeedbackStage.Completed && wing.Formation==null&&ship.Formation==group,"stock detach leaves the leader bound");
        mode.CommandId="disband";mode.ActorId=leader;mode.SettingId="disband-formation";mode.FormationRoster=new[]{leader};
        Check(Apply(mode).Stage==FeedbackStage.Completed && ship.Formation==null,"stock disband leaves no formation");

        s=Capture();var finish=SurfaceCommandBrokerChecks.Command(s,"route-finish");finish.Waypoints=null;
        finish.RouteLegs=new[]{new NativeRouteLeg{Point=point,Attack=new NativeWaypointAttack{Point=next,Radius=5}},new NativeRouteLeg{Point=next}};
        var queuedFinish=Apply(finish);var auto=(SeaPower.AttackAtWaypoint)Task(1);var continuation=Task(2);
        auto._isEngageTriggered=true;
        Check(nav.ObservePlannedWaypointFinish(auto,false)==queuedFinish.TaskId && !auto.FormationAttack,"single unit supports native attack; the native trigger is not ordinary arrival");
        ship._userRoot.outConnections.RemoveAt(1);
        Check(nav.ObservePlannedWaypointFinish(continuation,true)==queuedFinish.TaskId,"ordinary arrivals identify their exact route");
        ship._userRoot.outConnections.RemoveAt(1);
        Check(broker.PollNative()&&broker.TryTakeFeedback(out var completed)&&completed!.Stage==FeedbackStage.Completed &&
            completed.ReasonCode=="native_route_finished_not_effect_proof"&&ReferenceEquals(Task(0),old),"completed native route leaves external work and does not assert a shot");
        var combined=Capture();var unit=combined.OwnUnits[0];
        unit.PlatformControls!.Waypoints=new GeoPoint[9];Array.Fill(unit.PlatformControls.Waypoints,point);
        Check(ContractValidation.Observation(combined,true)==null &&
            ContractJson.Decode<ObservationEnvelope>(ContractJson.Encode(combined)).OwnUnits[0].PlatformControls!.Waypoints!.Length==9,
            "stock plus owned queue can exceed the eight-leg command bound without disconnecting the wire");
        RecoveryAndFormation();
        Console.WriteLine("Native waypoint queue passed (authored formation, fitted attack, detected-only area, suffix edit and exact cleanup).");
    }

    private static void RecoveryAndFormation()
    {
        var world=PlayerObservationChecks.World();world._taskforceUnits.Clear();
        var cap=new SeaPower.Aircraft();cap.StateMachine.CurrentState=new AircraftStates.Loitering();
        cap._obp._aerialRefuelingEquipment=new SeaPower.AerialRefuelingEquipment{CanReceive=true};
        var tanker=new SeaPower.Aircraft();tanker._obp._aerialRefuelingEquipment=new SeaPower.AerialRefuelingEquipment{CanTanker=true};
        var a=new SeaPower.Vessel();var b=new SeaPower.Vessel();var c=new SeaPower.Vessel();var d=new SeaPower.Vessel();
        var g=new SeaPower.UnitFormation();g.AddUnit(a,true);g.AddUnit(b,false);
        var h=new SeaPower.UnitFormation();h.AddUnit(c,true);
        foreach(var x in new SeaPower.ObjectBase[]{cap,tanker,a,b,c,d})world._taskforceUnits.Add(x);
        var game=Assembly.GetExecutingAssembly();var source=new NativePlayerObservationSource(game,"new-route-ops",allowSurfaceCommands:true,
            surfaceEngagementMode:NativeSurfaceEngagement.PlatformMode,companionIdentity:new CompanionMatchIdentity());
        var nav=new NativeSurfaceNavigation(game,source,true);var controls=new NativePlatformControls(game,source);
        Check(nav.TrySelectOwnedPlatform(source.Capture().Observation!,(_,_)=>true),"new profile armed");
        var stores=new NativeSurfaceEngagement(game,source);var broker=new SurfaceCommandBroker(nav,stores,controls:controls);long wall=1000;
        ObservationEnvelope Grab(){var s=source.Capture(wall).Observation!;controls.ProjectCapabilities(s);nav.ProjectCapabilities(s);stores.ProjectCapabilities(s);broker.Retain(s,wall);wall+=10;return s;}
        CommandFeedback Apply(CommandEnvelope x){var q=broker.Submit(ContractJson.Encode(x),wall-9);if(q.Stage==FeedbackStage.Rejected)return q;
            Check(broker.ApplyNext(wall-8)&&broker.TryTakeFeedback(out _),"command crosses broker");return broker.Submit(ContractJson.Encode(x),wall-7);}
        var row=Grab();var ids=Array.ConvertAll(row.OwnUnits,u=>u.ActorId);
        var p=new GeoPoint{LatitudeDegrees=41,LongitudeDegrees=20};var q=new GeoPoint{LatitudeDegrees=42,LongitudeDegrees=20};
        var loop=SurfaceCommandBrokerChecks.Command(row,"cap-loop");loop.Waypoints=null;loop.RouteLoop=true;loop.RouteLegs=new[]{new NativeRouteLeg{Point=p},new NativeRouteLeg{Point=q}};
        var receipt=Apply(loop);Check(receipt.Stage==FeedbackStage.TaskAdmitted&&cap.CommandPosition?.Latitude==41,"loitering CAP receives stock command position");
        cap.StateMachine.CurrentState=new VesselStates.Default();
        foreach(var link in cap._userRoot.outConnections)nav.ObservePlannedWaypointFinish(((NodeCanvas.BehaviourTrees.ActionNode)link.targetNode).task,true);
        cap._userRoot.outConnections.Clear();cap.CommandPosition=null;
        Check(broker.PollNative()&&cap._userRoot.outConnections.Count==2&&nav.Inspect(ids[0]).TaskId==receipt.TaskId,"verified circuit repeats under same ID");
        row=Grab();var replace=SurfaceCommandBrokerChecks.Command(row,"cap-refuel");replace.Waypoints=null;replace.TargetTaskId=receipt.TaskId;
        replace.RouteLegs=new[]{new NativeRouteLeg{Point=p,Finish="refuel",TankerId=ids[1]}};
        Check(Apply(replace).Stage==FeedbackStage.TaskAdmitted&&cap._userRoot.outConnections.Count==1,"replace the loop with a tanker rendezvous");
        var task=((NodeCanvas.BehaviourTrees.ActionNode)cap._userRoot.outConnections[0].targetNode).task;
        Check(nav.PlannedCompletionActions(task,false)==null,"pending refuel is not a completion action");
        nav.ObservePlannedWaypointFinish(task,true);
        Check(nav.FinishPlannedRefuel(task)&&cap.CurrentOrder.Value?.OrderType==SeaPower.Order.Type.Refuel&&
            string.Join(",",nav.PlannedCompletionActions(task,true)!)=="refuel"&&!nav.FinishPlannedRefuel(task),"waypoint reports stock refuel once the order starts");
        CommandEnvelope Change(string id,string setting,int actor,int leader,string[]? origin,string[] target)
        {
            var cmd=SurfaceCommandBrokerChecks.Command(row,id);cmd.ActorId=ids[actor];cmd.Kind=CommandKind.SetPlatformSetting;cmd.Waypoints=null;
            cmd.NavigationPolicy=NavigationPolicy.Unspecified;cmd.SettingId=setting;cmd.SettingValue="start";cmd.FormationRoster=origin;
            cmd.TargetActorId=ids[leader];cmd.TargetFormationRoster=target;return cmd;
        }
        var join=Change("join","join-formation",5,4,null,new[]{ids[4]});Check(Apply(join).Stage==FeedbackStage.Completed&&d.Formation==h,"independent unit joins destination");
        var merge=Change("merge","merge-formation",4,2,new[]{ids[4],ids[5]},new[]{ids[2],ids[3]});
        Check(Apply(merge).Stage==FeedbackStage.Completed&&c.Formation==g&&d.Formation==g,"stock merge moves both source members");
        var detach=Change("detach-leader","detach-formation",2,2,new[]{ids[2],ids[3],ids[4],ids[5]},Array.Empty<string>());
        detach.TargetActorId=null;detach.TargetFormationRoster=null;
        Check(Apply(detach).Stage==FeedbackStage.Completed&&a.Formation==null&&g.LeaderStation?.UnitObject==b,"leader can detach, leaving a native successor");
    }
}
