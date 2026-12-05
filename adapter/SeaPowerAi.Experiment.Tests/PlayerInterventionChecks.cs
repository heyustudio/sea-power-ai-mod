using System;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.Experiment.Tests;

internal static class PlayerInterventionChecks
{
    internal static void Run()
    {
        static void Check(bool test,string reason){if(!test)throw new Exception(reason);}

        static OwnUnitObservation Ship(string id,bool leader,string? formation=null)=>new OwnUnitObservation
        {
            ActorId=id,Kind=UnitKind.Surface,MovementOwner=MovementOwner.NativeRoute,
            FormationControl=formation==null ? FormationControl.Independent : leader ? FormationControl.Leader : FormationControl.Follower,
            MovementOwnerReasonCode="ok",
            Navigation=new ActionCapability {Availability=Availability.Eligible,Reason=CapabilityReason.Supported},
            MaximumWaypoints=8,
            Speed=new ActionCapability {Availability=Availability.Eligible,Reason=CapabilityReason.Supported},
            MaximumSpeedKnots=30,
            ExclusiveNavigationHandoff=new ActionCapability {Availability=Availability.Unavailable,Reason=CapabilityReason.BackendNotImplemented},
            CancelOwnTask=new ActionCapability {Availability=Availability.Unavailable,Reason=CapabilityReason.TaskUnsupported},
            OwnedTasksKnown=true,OwnedTasks=Array.Empty<OwnedTaskObservation>(),
            Position=new GeoPoint {LatitudeDegrees=10,LongitudeDegrees=20},
            PlatformControls=new PlatformControls {CommandSpeedKnots=15,Activity="Default",Settings=new[]{new PlatformSetting {SettingId="emcon",Label="EMCON",Value="off",Choices=new[]{"on","off"}}}},
            TacticalState=new UnitTacticalState {DamageState="undamaged",Doctrine="tight",FormationId=formation,FormationLeaderId=formation!=null ? "actor-1" : null,FormationMode=formation!=null ? "follow_leader" : null,IsLeader=leader}
        };

        static ObservationEnvelope Snap(long seq,double sim,double rate,OwnUnitObservation[] units,ContactObservation[]? contacts=null,BattlefieldEvent[]? events=null)=>new ObservationEnvelope
        {
            SchemaVersion=ProtocolVersion.CandidateV1,SessionId="sess-1",SceneGeneration=1,ObjectiveGeneration=1,ExecutionProfileId="prof-1",
            SnapshotSequence=seq,SimulationSeconds=sim,SimulationRate=rate,Lane=ObservationLane.ControlledSideKnowledge,
            OwnUnits=units,Contacts=contacts ?? Array.Empty<ContactObservation>(),BattlefieldEvents=events
        };

        static CommandEnvelope Cmd(string actor,CommandKind kind,string? settingId=null,MovementScope scope=MovementScope.Unit)=>new CommandEnvelope
        {
            SchemaVersion=ProtocolVersion.CandidateV1,SessionId="sess-1",SceneGeneration=1,ObjectiveGeneration=1,ExecutionProfileId="prof-1",
            CommandId="cmd-"+actor+"-"+kind,SourceSnapshotSequence=1,ActorId=actor,Kind=kind,MaxSnapshotWallAgeMs=10000,ValidUntilSimulationSeconds=60,
            MovementScope=scope,SettingId=settingId
        };

        static FlightDeckStatus ScenarioDeck()=>new FlightDeckStatus
        {
            PendingCount=1,LaunchTaskCount=0,LandingInProgress=false,
            // Match NativeFlightDeckQueue.Observe: OwnedPending lists every non-cancelled pending task on the deck.
            OwnedPending=new[]{new PendingAircraftLaunch {LaunchId="launch-scen",AircraftId="f14",LoadoutId="cap",Count=2,CancelRequested=false}},
            PendingGroups=new[]{new PendingAircraftGroup {LaunchId="launch-scen",AircraftId="f14",Name="F-14A",LoadoutId="cap",LoadoutName="CAP",Count=2,Phase="ready",LaunchAllowed=false}}
        };

        // 1. Baseline & contract validation + no false intervention on unit click without command.
        var tracker=new PlayerInterventionTracker();
        var lead=Ship("actor-1",true,"tf-1");
        var escort=Ship("actor-2",false,"tf-1");
        lead.TacticalState!.FlightDeck=ScenarioDeck();
        var s1=Snap(1,0,1,new[]{lead,escort});
        tracker.Observe(s1,1000,-1);
        Check(lead.TacticalState.FlightDeck.PendingGroups![0].Source=="scenario","Initial deck groups are tagged as scenario");
        Check(lead.PlayerCommandCooldownSeconds==null && escort.PlayerCommandCooldownSeconds==null,"No cooldown on initial snapshot");
        Check(ContractValidation.Observation(s1,true)==null,"Initial observation with scenario deck source passes contract validation");

        // Player clicks around (input edge) without changing any unit order -> zero cooldown, zero intervention.
        var s2=Snap(2,1,1,new[]{Ship("actor-1",true,"tf-1"),Ship("actor-2",false,"tf-1")});
        s2.OwnUnits[0].TacticalState!.FlightDeck=ScenarioDeck();
        tracker.Observe(s2,2000,1900);
        Check(s2.OwnUnits[0].PlayerCommandCooldownSeconds==null && s2.BattlefieldEvents==null,"Selecting a unit without issuing an order does not freeze AI or emit an intervention");

        // 2. Player adds waypoint on formation leader + changes speed 1s later -> immediate 30s lock on leader & escort, coalesced after 4s quiet.
        var s3=Snap(3,2,1,new[]{Ship("actor-1",true,"tf-1"),Ship("actor-2",false,"tf-1")});
        s3.OwnUnits[0].TacticalState!.FlightDeck=ScenarioDeck();
        s3.OwnUnits[0].WaypointQueue=new[]{new QueuedWaypoint {LegId="leg-p1",Source="player",Kind="navigate",Point=new GeoPoint {LatitudeDegrees=10.5,LongitudeDegrees=20.5}}};
        tracker.Observe(s3,3000,2900);
        Check(s3.OwnUnits[0].PlayerCommandCooldownSeconds==30 && s3.OwnUnits[1].PlayerCommandCooldownSeconds==30,"Leader route command locks leader and formation followers for 30s");
        Check(tracker.TryGetCooldownRemaining(Cmd("actor-1",CommandKind.Navigate),out double rem1) && rem1>=29.9,"Broker cooldown blocks leader");
        Check(tracker.TryGetCooldownRemaining(Cmd("actor-2",CommandKind.SetSpeed),out double rem2) && rem2>=29.9,"Broker cooldown blocks formation follower");
        Check(!tracker.TryGetCooldownRemaining(Cmd("actor-1",CommandKind.SetPlatformSetting,"mark-contact"),out _),"Contact marking stays permitted during cooldown");
        Check(s3.BattlefieldEvents==null,"Burst is still coalescing before 4s quiet");
        Check(ContractValidation.Observation(s3,true)==null,"Observation with player waypoint & cooldown passes contract validation");

        var s4=Snap(4,3,1,new[]{Ship("actor-1",true,"tf-1"),Ship("actor-2",false,"tf-1")});
        s4.OwnUnits[0].TacticalState!.FlightDeck=ScenarioDeck();
        s4.OwnUnits[0].WaypointQueue=s3.OwnUnits[0].WaypointQueue;
        s4.OwnUnits[0].PlatformControls!.CommandSpeedKnots=25;
        tracker.Observe(s4,4000,3900);
        Check(s4.BattlefieldEvents==null,"Second click extends coalesce window");

        // Pause for 20 wall seconds: cooldown and coalesce MUST NOT advance while paused.
        var sPause=Snap(5,3,0,new[]{Ship("actor-1",true,"tf-1"),Ship("actor-2",false,"tf-1")});
        sPause.OwnUnits[0].TacticalState!.FlightDeck=ScenarioDeck();
        sPause.OwnUnits[0].WaypointQueue=s3.OwnUnits[0].WaypointQueue;
        sPause.OwnUnits[0].PlatformControls!.CommandSpeedKnots=25;
        tracker.Observe(sPause,24000,3900);
        Check(sPause.OwnUnits[0].PlayerCommandCooldownSeconds==30,"Cooldown stays frozen while game is paused");
        Check(sPause.BattlefieldEvents==null,"Coalesce stays frozen while paused");

        // Resume for 4 unpaused wall seconds -> emits ONE coalesced player_intervention with both actions.
        long seqCounter=10;
        var sFlush=Snap(6,7,1,new[]{Ship("actor-1",true,"tf-1"),Ship("actor-2",false,"tf-1")});
        sFlush.OwnUnits[0].TacticalState!.FlightDeck=ScenarioDeck();
        sFlush.OwnUnits[0].WaypointQueue=s3.OwnUnits[0].WaypointQueue;
        sFlush.OwnUnits[0].PlatformControls!.CommandSpeedKnots=25;
        tracker.Observe(sFlush,28000,3900,ev=>ev.Sequence=++seqCounter);
        Check(sFlush.BattlefieldEvents is {Length:1} && sFlush.BattlefieldEvents[0].Kind=="player_intervention" &&
            sFlush.BattlefieldEvents[0].ActorId=="actor-1" && sFlush.BattlefieldEvents[0].Sequence==11 &&
            sFlush.BattlefieldEvents[0].PlayerActions is {Length:2} playerActions &&
            Array.IndexOf(playerActions,"waypoint_added")>=0 &&
            Array.IndexOf(playerActions,"speed_changed")>=0,
            "Coalesced player_intervention emits both waypoint_added and speed_changed after 4s quiet");
        Check(sFlush.OwnUnits[0].PlayerCommandCooldownSeconds==26,"Cooldown ticked down by exactly 4 unpaused wall seconds");

        // Advance remaining 26 unpaused wall seconds in 5s ticks -> cooldown expires at exactly 30s.
        for (int step=1;step<=6;step++)
        {
            long t=28000+step*4500;
            tracker.Tick(t,1);
        }
        Check(!tracker.TryGetCooldownRemaining(Cmd("actor-1",CommandKind.Navigate),out _),"Cooldown expires after 30 unpaused wall seconds");

        // 3. Natural front-leg waypoint arrival does NOT trigger route_cleared; auto-defense missile engagement does NOT trigger engagement_ordered.
        var sArrive=Snap(7,40,1,new[]{Ship("actor-1",true,"tf-1"),Ship("actor-2",false,"tf-1")},
            new[]{new ContactObservation {TrackId="track-m1",AgeSimulationSeconds=0,Affiliation=ContactAffiliation.Hostile,AffiliationBasis=AffiliationBasis.SensorAssessment,LocationKind=ContactLocationKind.PositionEstimate,PositionEstimate=new GeoPoint {LatitudeDegrees=10.1,LongitudeDegrees=20.1},Details=new ContactDetails {TrackState=ContactTrackState.Tracking,Identification=ContactIdentification.Identified,ReportedType="missile",DetectionsKnown=true}}},
            new[]{new BattlefieldEvent {Sequence=12,SimulationSeconds=40,Kind="waypoint_arrived",ActorId="actor-1"}});
        sArrive.OwnUnits[0].TacticalState!.FlightDeck=ScenarioDeck();
        sArrive.OwnUnits[0].PlatformControls!.CommandSpeedKnots=25;
        sArrive.OwnUnits[0].AirDefenseBusy=true;
        sArrive.OwnUnits[0].NativeEngagements=new[]{new NativeEngagementObservation {TrackId="track-m1",Phase="queued"}};
        tracker.Observe(sArrive,56000,55500);
        Check(sArrive.OwnUnits[0].PlayerCommandCooldownSeconds==null,"Natural waypoint arrival and Weapons Tight missile defense do not falsely trigger player intervention");

        // 4. Bridge AI command suppresses ambiguous diff for that actor; player deck launch (even when listed in OwnedPending) locks ONLY deck ship; commander deck launch stays source=commander.
        tracker.RecordBridgeCommand(Cmd("actor-2",CommandKind.SetSpeed),57000);
        tracker.RecordCommanderDeckLaunch("launch-ai-1");
        var sBridge=Snap(8,41,1,new[]{Ship("actor-1",true,"tf-1"),Ship("actor-2",false,"tf-1")});
        sBridge.OwnUnits[0].PlatformControls!.CommandSpeedKnots=25;
        sBridge.OwnUnits[1].PlatformControls!.CommandSpeedKnots=28; // AI set speed on escort
        sBridge.OwnUnits[0].TacticalState!.FlightDeck=new FlightDeckStatus
        {
            PendingCount=3,LaunchTaskCount=0,LandingInProgress=false,
            OwnedPending=new[]{
                new PendingAircraftLaunch {LaunchId="launch-scen",AircraftId="f14",LoadoutId="cap",Count=2,CancelRequested=false},
                new PendingAircraftLaunch {LaunchId="launch-ai-1",AircraftId="f14",LoadoutId="cap",Count=2,CancelRequested=false},
                new PendingAircraftLaunch {LaunchId="launch-player-1",AircraftId="f14",LoadoutId="cap",Count=2,CancelRequested=false},
            },
            PendingGroups=new[]{
                new PendingAircraftGroup {LaunchId="launch-scen",AircraftId="f14",Name="F-14A",LoadoutId="cap",LoadoutName="CAP",Count=2,Phase="ready",LaunchAllowed=false},
                new PendingAircraftGroup {LaunchId="launch-ai-1",AircraftId="f14",Name="F-14A",LoadoutId="cap",LoadoutName="CAP",Count=2,Phase="preparing",LaunchAllowed=true},
                new PendingAircraftGroup {LaunchId="launch-player-1",AircraftId="f14",Name="F-14A",LoadoutId="cap",LoadoutName="CAP",Count=2,Phase="preparing",LaunchAllowed=true}
            }
        };
        tracker.Observe(sBridge,58000,57900);
        Check(sBridge.OwnUnits[1].PlayerCommandCooldownSeconds==null,"Bridge-issued AI command on escort does not trigger player cooldown, nor does carrier deck launch lock escort");
        Check(sBridge.OwnUnits[0].PlayerCommandCooldownSeconds==30,"Player-queued flight deck launch locks carrier for 30s even when present in OwnedPending");
        Check(sBridge.OwnUnits[0].TacticalState!.FlightDeck!.PendingGroups![1].Source=="commander","Commander-recorded deck launch is tagged source=commander");
        Check(sBridge.OwnUnits[0].TacticalState!.FlightDeck!.PendingGroups![2].Source=="player","Player-queued flight deck launch is tagged source=player");

        // 4b. Unambiguous player override within 3.5s of an AI command is NOT swallowed; force-recover-launch respects TargetActorId cooldown.
        var sOverride=Snap(9,42,1,new[]{Ship("actor-1",true,"tf-1"),Ship("actor-2",false,"tf-1")});
        sOverride.OwnUnits[0].PlatformControls!.CommandSpeedKnots=25;
        sOverride.OwnUnits[0].TacticalState!.FlightDeck=sBridge.OwnUnits[0].TacticalState!.FlightDeck;
        sOverride.OwnUnits[1].PlatformControls!.CommandSpeedKnots=28;
        sOverride.OwnUnits[1].WaypointQueue=new[]{new QueuedWaypoint {LegId="leg-override",Source="player",Kind="navigate",Point=new GeoPoint {LatitudeDegrees=11,LongitudeDegrees=21}}};
        tracker.Observe(sOverride,59000,58900);
        Check(sOverride.OwnUnits[1].PlayerCommandCooldownSeconds==30,"Player waypoint within recentBridge window still triggers 30s cooldown");
        var forceRecover=Cmd("actor-1",CommandKind.SetPlatformSetting,"force-recover-launch");
        forceRecover.TargetActorId="actor-2";
        Check(tracker.TryGetCooldownRemaining(forceRecover,out double targetRem) && targetRem>=29.9,"force-recover-launch respects TargetActorId cooldown");

        // 4c. False-positive hardening: ReturnToBase->Approach, follower speed adjust, null WaypointQueue, ready-group spawn, Weapons Free, and landed unit pruning.
        var fp=new PlayerInterventionTracker();
        var jet=Ship("air-1",false,null);jet.Kind=UnitKind.Aircraft;jet.PlatformControls!.Activity="ReturnToBase";jet.TacticalState!.Doctrine="free_air";
        var fol=Ship("fol-1",false,"tf-2");fol.TacticalState!.FollowingFormation=true;
        fol.WaypointQueue=new[]{new QueuedWaypoint {LegId="leg-f1",Source="commander",Kind="navigate",Point=new GeoPoint {LatitudeDegrees=10.2,LongitudeDegrees=20.2}}};
        var cvn=Ship("cvn-1",true,"tf-2");
        cvn.TacticalState!.FlightDeck=new FlightDeckStatus
        {
            PendingCount=1,LaunchTaskCount=0,LandingInProgress=false,
            OwnedPending=new[]{new PendingAircraftLaunch {LaunchId="launch-ready",AircraftId="f14",LoadoutId="cap",Count=2,CancelRequested=false}},
            PendingGroups=new[]{new PendingAircraftGroup {LaunchId="launch-ready",AircraftId="f14",Name="F-14A",LoadoutId="cap",LoadoutName="CAP",Count=2,Phase="ready",LaunchAllowed=true}}
        };
        fp.Observe(Snap(1,0,1,new[]{jet,fol,cvn}),1000,-1);

        var jet2=Ship("air-1",false,null);jet2.Kind=UnitKind.Aircraft;jet2.PlatformControls!.Activity="Approach";jet2.TacticalState!.Doctrine="free_air";
        jet2.NativeEngagements=new[]{new NativeEngagementObservation {TrackId="track-e1",Phase="queued"}};
        var fol2=Ship("fol-1",false,"tf-2");fol2.TacticalState!.FollowingFormation=true;fol2.PlatformControls!.CommandSpeedKnots=22;fol2.WaypointQueue=null;
        var cvn2=Ship("cvn-1",true,"tf-2");
        cvn2.TacticalState!.FlightDeck=new FlightDeckStatus {PendingCount=0,LaunchTaskCount=1,LandingInProgress=false,OwnedPending=Array.Empty<PendingAircraftLaunch>(),PendingGroups=Array.Empty<PendingAircraftGroup>()};
        var sFp=Snap(2,1,1,new[]{jet2,fol2,cvn2});
        fp.Observe(sFp,2000,1900);
        Check(jet2.PlayerCommandCooldownSeconds==null,"RTB->Approach and Weapons Free auto-engagement do not trigger player cooldown");
        Check(fol2.PlayerCommandCooldownSeconds==null,"Formation follower speed control and null WaypointQueue do not trigger player cooldown");
        Check(cvn2.PlayerCommandCooldownSeconds==null,"Authorized ready deck group spawning into LaunchTaskCount does not trigger deck_launch_cancelled");

        // Landed aircraft removed during coalesce window does not emit a stale player_intervention.
        var jet3=Ship("air-1",false,null);jet3.Kind=UnitKind.Aircraft;jet3.WaypointQueue=new[]{new QueuedWaypoint {LegId="leg-air-p",Source="player",Kind="navigate",Point=new GeoPoint {LatitudeDegrees=10.3,LongitudeDegrees=20.3}}};
        fp.Observe(Snap(3,2,1,new[]{jet3,fol2,cvn2}),3000,2900);
        Check(jet3.PlayerCommandCooldownSeconds==30,"Player waypoint on aircraft starts cooldown");
        var sLanded=Snap(4,7,1,new[]{fol2,cvn2});
        fp.Observe(sLanded,8000,2900);
        Check(sLanded.BattlefieldEvents==null,"Departed/landed aircraft pending notice is pruned instead of firing after disappearance");

        // 5. CommandFeedback cooldown validation & JSON roundtrip.
        var rejected=new CommandFeedback
        {
            SchemaVersion=ProtocolVersion.CandidateV1,SessionId="sess-1",SceneGeneration=1,ObjectiveGeneration=1,ExecutionProfileId="prof-1",
            CommandId="cmd-1",ActorId="actor-1",Stage=FeedbackStage.Rejected,MovementOwner=MovementOwner.Unknown,
            SimulationSeconds=10,ReasonCode="player_command_cooldown",CooldownRemainingSeconds=22
        };
        Check(ContractValidation.Feedback(rejected)==null,"Valid player_command_cooldown feedback passes validation");
        var decoded=ContractJson.Decode<CommandFeedback>(ContractJson.Encode(rejected));
        Check(decoded.CooldownRemainingSeconds==22,"CommandFeedback cooldown_remaining_s round-trips through JSON");
        rejected.ReasonCode="other_reason";
        Check(ContractValidation.Feedback(rejected)=="invalid_player_cooldown","CooldownRemainingSeconds requires player_command_cooldown rejection");

        // 6. End-to-end SurfaceCommandBroker enforcement: rejects during 30s player cooldown and accepts after expiry.
        var side=PlayerObservationChecks.World();side._taskforceUnits.Clear();var ship=new SeaPower.Vessel();side._taskforceUnits.Add(ship);
        var source=new NativePlayerObservationSource(System.Reflection.Assembly.GetExecutingAssembly(),"broker-cooldown",allowSurfaceCommands:true);
        var firstSnap=source.Capture().Observation!;
        var nav=new NativeSurfaceNavigation(System.Reflection.Assembly.GetExecutingAssembly(),source,requireExplicitSelection:true) {TrackPlayerWaypoints=true};
        Check(nav.TrySelectActor(firstSnap.SceneGeneration,firstSnap.OwnUnits[0].ActorId,out _),"Select actor for broker cooldown check");
        var brokerTracker=new PlayerInterventionTracker();
        var broker=new SurfaceCommandBroker(nav,playerInterventions:brokerTracker);

        ObservationEnvelope CaptureBrokerSnap(long wallMs,long inputMs,bool withPlayerWaypoint)
        {
            var env=source.Capture().Observation!;
            var u=env.OwnUnits[0];
            u.MovementOwner=MovementOwner.NativeRoute;u.FormationControl=FormationControl.Independent;
            u.Navigation=new ActionCapability {Availability=Availability.Eligible,Reason=CapabilityReason.Supported};u.MaximumWaypoints=1;
            u.CancelOwnTask=new ActionCapability {Availability=Availability.Eligible,Reason=CapabilityReason.Supported};
            if (withPlayerWaypoint)
                u.WaypointQueue=new[]{new QueuedWaypoint {LegId="leg-manual",Source="player",Kind="navigate",Point=new GeoPoint {LatitudeDegrees=30.5,LongitudeDegrees=40.5}}};
            brokerTracker.Observe(env,wallMs,inputMs);
            broker.Retain(env,wallMs);
            return env;
        }

        var b1=CaptureBrokerSnap(1000,-1,false);
        var b2=CaptureBrokerSnap(2000,1900,true);
        Check(b2.OwnUnits[0].PlayerCommandCooldownSeconds==30,"Broker snapshot reflects active 30s player cooldown");
        var blockedCmd=SurfaceCommandBrokerChecks.Command(b2,"blocked-during-cooldown");
        Check(broker.Submit(ContractJson.Encode(blockedCmd),2100).Stage==FeedbackStage.Queued,"Command queues before main-thread cooldown check");
        CommandFeedback? blockedFb=null;
        Check(broker.ApplyNext(2200) && broker.TryTakeFeedback(out blockedFb) && blockedFb!=null,"Broker applies/rejects queued command");
        Check(blockedFb!.Stage==FeedbackStage.Rejected && blockedFb.ReasonCode=="player_command_cooldown" && blockedFb.CooldownRemainingSeconds==30 &&
            ContractValidation.Feedback(blockedFb)==null && ship._userRoot.outConnections.Count==0,
            "Broker rejects AI command during 30s player cooldown with valid cooldown_remaining_s and leaves ship untouched");

        for (int i=1;i<=7;i++) brokerTracker.Tick(2000+i*4500,1);
        var b3=CaptureBrokerSnap(34000,1900,true);
        Check(b3.OwnUnits[0].PlayerCommandCooldownSeconds==null,"Cooldown cleared after 30 unpaused wall seconds");
        var allowedCmd=SurfaceCommandBrokerChecks.Command(b3,"allowed-after-cooldown");
        Check(broker.Submit(ContractJson.Encode(allowedCmd),34100).Stage==FeedbackStage.Queued,"Post-cooldown command queues");
        Check(broker.ApplyNext(34200) && broker.TryTakeFeedback(out var allowedFb) && allowedFb!=null && allowedFb.Stage==FeedbackStage.TaskAdmitted,
            "Broker accepts AI command once 30s player cooldown expires");

        Console.WriteLine("Player-intervention & 30s command cooldown invariants passed (authored, offline).");
    }
}
