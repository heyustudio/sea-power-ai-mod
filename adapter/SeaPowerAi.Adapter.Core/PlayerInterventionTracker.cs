using System;
using System.Collections.Generic;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.Adapter.Core;

/// <summary>
/// Tracks player-issued in-game orders on player units, enforces the 30-second unpaused wall-clock
/// AI command grace window per unit/formation, tags persistent player provenance on flight deck
/// groups, and emits coalesced player_intervention events so commanders can support player decisions.
/// </summary>
public sealed class PlayerInterventionTracker
{
    public const double CooldownSeconds=30.0;
    public const double CoalesceQuietSeconds=4.0;
    public const double CoalesceMaxSeconds=8.0;
    public const long BridgeCommandGraceMs=3500;
    public const long PlayerInputWindowMs=2500;
    private const double WaypointMoveThresholdDeg=0.0005;
    private const int MaximumTrackedLaunches=256;

    private long currentScene=-1;
    private long lastClockWallMs=-1;
    private long lastBattlefieldSequence;
    private long fallbackEventSequence;
    private double unpausedWallSeconds;

    private readonly Dictionary<string,double> cooldownUntil=new Dictionary<string,double>(StringComparer.Ordinal);
    private readonly Dictionary<string,long> bridgeCommandAtMs=new Dictionary<string,long>(StringComparer.Ordinal);
    private readonly Dictionary<string,UnitBaseline> previousUnits=new Dictionary<string,UnitBaseline>(StringComparer.Ordinal);
    private readonly Dictionary<string,PendingNotice> pendingNotices=new Dictionary<string,PendingNotice>(StringComparer.Ordinal);
    private readonly Dictionary<string,string> actorFormation=new Dictionary<string,string>(StringComparer.Ordinal);
    private readonly Dictionary<string,List<string>> formationMembers=new Dictionary<string,List<string>>(StringComparer.Ordinal);
    private readonly HashSet<string> playerDeckLaunches=new HashSet<string>(StringComparer.Ordinal);
    private readonly HashSet<string> scenarioDeckLaunches=new HashSet<string>(StringComparer.Ordinal);
    private readonly HashSet<string> commanderDeckLaunches=new HashSet<string>(StringComparer.Ordinal);
    private readonly HashSet<string> missileTracks=new HashSet<string>(StringComparer.Ordinal);
    private readonly HashSet<string> aircraftTracks=new HashSet<string>(StringComparer.Ordinal);
    private readonly HashSet<string> transitionActors=new HashSet<string>(StringComparer.Ordinal);
    private readonly HashSet<string> departedActors=new HashSet<string>(StringComparer.Ordinal);
    private readonly HashSet<string> presentActors=new HashSet<string>(StringComparer.Ordinal);
    private readonly List<string> scratchKeys=new List<string>();
    private readonly List<string> scratchActions=new List<string>(8);

    private struct WaypointBaseline
    {
        public string LegId;
        public string Source;
        public string Kind;
        public double? Lat,Lon;
    }

    private struct DeckGroupBaseline
    {
        public string Phase;
        public bool LaunchAllowed;
    }

    private sealed class UnitBaseline
    {
        public readonly List<WaypointBaseline> Waypoints=new List<WaypointBaseline>();
        public readonly Dictionary<string,string> Settings=new Dictionary<string,string>(StringComparer.Ordinal);
        public readonly HashSet<string> Engagements=new HashSet<string>(StringComparer.Ordinal);
        public readonly Dictionary<string,DeckGroupBaseline> DeckGroups=new Dictionary<string,DeckGroupBaseline>(StringComparer.Ordinal);
        public int LaunchTaskCount;
        public bool HumanOverride;
        public double? CommandSpeedKnots;
        public string? Doctrine,SonobuoyMode,Activity,FormationId,FormationLeaderId,FormationMode;
        public bool? SilentRunning,FollowingFormation;
    }

    private sealed class PendingNotice
    {
        public readonly List<string> Actions=new List<string>(4);
        public string? TrackId;
        public double FirstAt,LastAt;
        public bool DeckAction;
    }

    public double UnpausedWallSeconds=>unpausedWallSeconds;

    public void Tick(long nowMs,double simulationRate)
    {
        if (lastClockWallMs<0) {lastClockWallMs=nowMs;return;}
        if (nowMs>lastClockWallMs)
        {
            if (simulationRate>0) unpausedWallSeconds+=Math.Min(5.0,(nowMs-lastClockWallMs)/1000.0);
            lastClockWallMs=nowMs;
        }
        ExpireCooldowns();
    }

    public void RecordCommanderDeckLaunch(string launchId)
    {
        if (string.IsNullOrEmpty(launchId)) return;
        if (commanderDeckLaunches.Count>=MaximumTrackedLaunches) commanderDeckLaunches.Clear();
        commanderDeckLaunches.Add(launchId);
        playerDeckLaunches.Remove(launchId);
    }

    public void RecordBridgeCommand(CommandEnvelope command,long nowMs)
    {
        if (command==null) return;
        StampBridge(command.ActorId,nowMs);
        if (command.TargetActorId!=null) StampBridge(command.TargetActorId,nowMs);
        if (command.FormationRoster!=null) foreach (string id in command.FormationRoster) StampBridge(id,nowMs);
        if (command.TargetFormationRoster!=null) foreach (string id in command.TargetFormationRoster) StampBridge(id,nowMs);
        if ((command.MovementScope==MovementScope.Formation ||
             command.Kind==CommandKind.SetPlatformSetting && command.SettingId is "formation-mode" or "formation-cease-fire" or "disband-formation" or "formation-reform") &&
            actorFormation.TryGetValue(command.ActorId,out string? fid) &&
            formationMembers.TryGetValue(fid,out var members))
        {
            foreach (string id in members) StampBridge(id,nowMs);
        }
        if (command.Kind==CommandKind.SetPlatformSetting && command.SettingId=="launch-prepared-aircraft" && !string.IsNullOrEmpty(command.SettingValue))
            RecordCommanderDeckLaunch(command.SettingValue!);
    }

    public bool TryGetCooldownRemaining(CommandEnvelope command,out double remainingSeconds)
    {
        remainingSeconds=0;
        if (command==null || cooldownUntil.Count==0) return false;
        // Contact marking is a plot label, not an order to a unit.
        if (command.Kind==CommandKind.SetPlatformSetting && command.SettingId=="mark-contact") return false;
        double max=Remaining(command.ActorId);
        if (command.TargetActorId!=null && command.SettingId is "force-recover-launch" or "join-formation" or "merge-formation")
            max=Math.Max(max,Remaining(command.TargetActorId));
        if (command.FormationRoster!=null)
            foreach (string id in command.FormationRoster) max=Math.Max(max,Remaining(id));
        if (command.TargetFormationRoster!=null)
            foreach (string id in command.TargetFormationRoster) max=Math.Max(max,Remaining(id));
        if (command.MovementScope==MovementScope.Formation &&
            actorFormation.TryGetValue(command.ActorId,out string? fid) &&
            formationMembers.TryGetValue(fid,out var members))
        {
            foreach (string id in members) max=Math.Max(max,Remaining(id));
        }
        if (max<=0) return false;
        remainingSeconds=max;
        return true;
    }

    public double Remaining(string actorId)=>cooldownUntil.TryGetValue(actorId,out double until) && until>unpausedWallSeconds ? until-unpausedWallSeconds : 0;

    public void Observe(ObservationEnvelope observation,long nowMs,long lastPlayerInputWallMs,Action<BattlefieldEvent>? enqueueEvent=null)
    {
        if (observation==null) return;
        bool first=currentScene!=observation.SceneGeneration;
        if (first) Reset(observation.SceneGeneration,nowMs);
        else Tick(nowMs,observation.SimulationRate);

        RebuildFormations(observation);
        bool recentInput=lastPlayerInputWallMs>=0 && nowMs>=lastPlayerInputWallMs && (nowMs-lastPlayerInputWallMs)<=PlayerInputWindowMs;

        if (first)
        {
            foreach (var unit in observation.OwnUnits)
            {
                TagDeckGroups(unit,seedScenario:true,out _,out _);
                var baseline=new UnitBaseline();
                UpdateBaseline(baseline,unit);
                previousUnits[unit.ActorId]=baseline;
            }
            if (observation.BattlefieldEvents!=null)
                foreach (var ev in observation.BattlefieldEvents)
                    if (ev.Sequence>lastBattlefieldSequence) lastBattlefieldSequence=ev.Sequence;
            return;
        }

        CollectSnapshotContext(observation);
        PruneDepartedActors();

        foreach (var unit in observation.OwnUnits)
        {
            if (unit.TacticalState?.DamageState=="destroyed") continue;
            bool recentBridge=bridgeCommandAtMs.TryGetValue(unit.ActorId,out long bridgeMs) && nowMs-bridgeMs<=BridgeCommandGraceMs;
            TagDeckGroups(unit,seedScenario:false,out bool newPlayerDeckLaunch,out bool playerAuthorizedDeck);

            if (previousUnits.TryGetValue(unit.ActorId,out var prev))
            {
                scratchActions.Clear();
                string? engagedTrack=null;
                bool deckAction=false,maneuverOrCombatAction=false;

                // Unambiguous player-provenance signals always apply, even immediately after an AI order.
                bool addedPlayerWaypoint=DetectPlayerWaypointAdded(unit,prev);
                if (addedPlayerWaypoint) AddAction("waypoint_added",false,ref deckAction,ref maneuverOrCombatAction);
                if (unit.MovementOwner==MovementOwner.HumanOverride && !prev.HumanOverride)
                    AddAction("manual_override",false,ref deckAction,ref maneuverOrCombatAction);
                if (newPlayerDeckLaunch) AddAction("deck_launch_queued",true,ref deckAction,ref maneuverOrCombatAction);
                if (playerAuthorizedDeck) AddAction("deck_launch_authorized",true,ref deckAction,ref maneuverOrCombatAction);

                // Ambiguous state diffs are gated on recent user input and absence of a recent bridge command.
                if (!recentBridge && recentInput)
                {
                    DetectAmbiguousWaypointChanges(unit,prev,addedPlayerWaypoint,ref deckAction,ref maneuverOrCombatAction);
                    if (DetectCancelledDeckLaunch(unit,prev)) AddAction("deck_launch_cancelled",true,ref deckAction,ref maneuverOrCombatAction);
                    if (DetectNewPlayerEngagement(unit,prev,out string? track))
                    {
                        AddAction("engagement_ordered",false,ref deckAction,ref maneuverOrCombatAction);
                        engagedTrack=track;
                    }
                    DetectPlatformChanges(unit,prev,ref deckAction,ref maneuverOrCombatAction);
                }

                if (scratchActions.Count>0)
                {
                    ApplyCooldown(unit,maneuverOrCombatAction);
                    RecordPendingNotice(unit.ActorId,scratchActions,engagedTrack,deckAction);
                }
                UpdateBaseline(prev,unit);
            }
            else
            {
                var baseline=new UnitBaseline();
                UpdateBaseline(baseline,unit);
                previousUnits[unit.ActorId]=baseline;
            }
        }

        FlushPendingNotices(observation,enqueueEvent);
        foreach (var unit in observation.OwnUnits)
        {
            double rem=Remaining(unit.ActorId);
            unit.PlayerCommandCooldownSeconds=rem>0 ? Math.Min(CooldownSeconds,Math.Max(0.1,Math.Round(rem,1))) : null;
        }
    }

    private void AddAction(string action,bool isDeck,ref bool deckAction,ref bool maneuverOrCombatAction)
    {
        if (!scratchActions.Contains(action)) scratchActions.Add(action);
        if (isDeck) deckAction=true;else maneuverOrCombatAction=true;
    }

    private void Reset(long scene,long nowMs)
    {
        currentScene=scene;lastClockWallMs=nowMs;unpausedWallSeconds=0;lastBattlefieldSequence=0;
        cooldownUntil.Clear();bridgeCommandAtMs.Clear();previousUnits.Clear();pendingNotices.Clear();
        actorFormation.Clear();formationMembers.Clear();playerDeckLaunches.Clear();scenarioDeckLaunches.Clear();commanderDeckLaunches.Clear();
    }

    private void StampBridge(string actorId,long nowMs)
    {
        if (bridgeCommandAtMs.Count>=512 && !bridgeCommandAtMs.ContainsKey(actorId)) bridgeCommandAtMs.Clear();
        bridgeCommandAtMs[actorId]=nowMs;
    }

    private void ExpireCooldowns()
    {
        if (cooldownUntil.Count==0) return;
        scratchKeys.Clear();
        foreach (var item in cooldownUntil) if (item.Value<=unpausedWallSeconds) scratchKeys.Add(item.Key);
        foreach (string key in scratchKeys) cooldownUntil.Remove(key);
        scratchKeys.Clear();
    }

    private void RebuildFormations(ObservationEnvelope observation)
    {
        actorFormation.Clear();
        foreach (var list in formationMembers.Values) list.Clear();
        departedActors.Clear();
        presentActors.Clear();
        foreach (var unit in observation.OwnUnits)
        {
            if (unit.TacticalState?.DamageState=="destroyed") {departedActors.Add(unit.ActorId);continue;}
            presentActors.Add(unit.ActorId);
            string? fid=unit.TacticalState?.FormationId;
            if (string.IsNullOrEmpty(fid)) continue;
            actorFormation[unit.ActorId]=fid!;
            if (!formationMembers.TryGetValue(fid!,out var list)) {list=new List<string>(4);formationMembers[fid!]=list;}
            list.Add(unit.ActorId);
        }
    }

    private void PruneDepartedActors()
    {
        if (previousUnits.Count>0)
        {
            scratchKeys.Clear();
            foreach (string id in previousUnits.Keys) if (!presentActors.Contains(id)) scratchKeys.Add(id);
            foreach (string id in scratchKeys)
            {
                departedActors.Add(id);
                previousUnits.Remove(id);
                cooldownUntil.Remove(id);
                pendingNotices.Remove(id);
            }
            scratchKeys.Clear();
        }
        if (pendingNotices.Count>0)
        {
            scratchKeys.Clear();
            foreach (string id in pendingNotices.Keys) if (!presentActors.Contains(id)) scratchKeys.Add(id);
            foreach (string id in scratchKeys) pendingNotices.Remove(id);
            scratchKeys.Clear();
        }
    }

    private void CollectSnapshotContext(ObservationEnvelope observation)
    {
        missileTracks.Clear();
        aircraftTracks.Clear();
        foreach (var c in observation.Contacts)
        {
            string? type=c.Details?.ReportedType;
            if (type=="missile") missileTracks.Add(c.TrackId);
            else if (type is "aircraft" or "helicopter") aircraftTracks.Add(c.TrackId);
        }
        transitionActors.Clear();
        if (observation.BattlefieldEvents==null) return;
        long maxSeq=lastBattlefieldSequence;
        foreach (var ev in observation.BattlefieldEvents)
        {
            if (ev.Sequence<=lastBattlefieldSequence) continue;
            if (ev.Sequence>maxSeq) maxSeq=ev.Sequence;
            if (ev.Kind is "waypoint_arrived" or "final_waypoint_reached" or "waypoint_finished_unconfirmed" or "attack_waypoint_triggered" or "own_aircraft_took_off" or "own_aircraft_landed")
            {
                if (ev.ActorId!=null) transitionActors.Add(ev.ActorId);
                if (ev.DeckActorId!=null) transitionActors.Add(ev.DeckActorId);
            }
            if (ev.ActorId!=null && ev.Kind is "own_unit_destroyed" or "own_aircraft_landed") departedActors.Add(ev.ActorId);
        }
        lastBattlefieldSequence=maxSeq;
    }

    private void TagDeckGroups(OwnUnitObservation unit,bool seedScenario,out bool newPlayerLaunch,out bool playerAuthorized)
    {
        newPlayerLaunch=false;playerAuthorized=false;
        var deck=unit.TacticalState?.FlightDeck;
        if (deck?.PendingGroups==null || deck.PendingGroups.Length==0) return;
        previousUnits.TryGetValue(unit.ActorId,out var prev);
        foreach (var group in deck.PendingGroups)
        {
            string id=group.LaunchId;
            if (commanderDeckLaunches.Contains(id)) {group.Source="commander";continue;}
            if (seedScenario)
            {
                if (scenarioDeckLaunches.Count<MaximumTrackedLaunches) scenarioDeckLaunches.Add(id);
                group.Source="scenario";continue;
            }
            if (prev!=null && prev.DeckGroups.TryGetValue(id,out var prevGroup))
            {
                if (!prevGroup.LaunchAllowed && group.LaunchAllowed)
                {
                    if (playerDeckLaunches.Count>=MaximumTrackedLaunches) playerDeckLaunches.Clear();
                    playerDeckLaunches.Add(id);
                    playerAuthorized=true;
                }
            }
            else if (!scenarioDeckLaunches.Contains(id) && !playerDeckLaunches.Contains(id))
            {
                if (playerDeckLaunches.Count>=MaximumTrackedLaunches) playerDeckLaunches.Clear();
                playerDeckLaunches.Add(id);
                newPlayerLaunch=true;
            }
            group.Source=playerDeckLaunches.Contains(id) ? "player" : scenarioDeckLaunches.Contains(id) ? "scenario" : "player";
        }
    }

    private bool DetectCancelledDeckLaunch(OwnUnitObservation unit,UnitBaseline prev)
    {
        if (prev.DeckGroups.Count==0) return false;
        var deck=unit.TacticalState?.FlightDeck;
        if (deck==null) return false;
        if (deck.LaunchTaskCount>prev.LaunchTaskCount || transitionActors.Contains(unit.ActorId)) return false;
        var groups=deck.PendingGroups;
        foreach (var item in prev.DeckGroups)
        {
            // A ready + authorized group can transition past spawning into a LaunchTask between 1 Hz snapshots.
            if (item.Value.Phase is not ("awaiting_deck_space" or "awaiting_ground_crew" or "preparing" or "ready")) continue;
            if (item.Value.Phase=="ready" && item.Value.LaunchAllowed) continue;
            bool present=false;
            if (groups!=null)
            {
                for (int i=0;i<groups.Length;i++)
                    if (groups[i].LaunchId==item.Key) {present=true;break;}
            }
            if (!present) return true;
        }
        return false;
    }

    private static bool DetectPlayerWaypointAdded(OwnUnitObservation unit,UnitBaseline prev)
    {
        var current=unit.WaypointQueue;
        if (current==null || current.Length==0) return false;
        for (int i=0;i<current.Length;i++)
        {
            var leg=current[i];
            if (leg.Source=="player" && FindWaypoint(prev.Waypoints,leg.LegId)<0) return true;
        }
        return false;
    }

    private void DetectAmbiguousWaypointChanges(OwnUnitObservation unit,UnitBaseline prev,bool addedPlayer,ref bool deckAction,ref bool maneuverOrCombatAction)
    {
        var current=unit.WaypointQueue;
        if (current==null) return; // Non-waypoint user task in root; do not treat null as route cleared.
        var prior=prev.Waypoints;
        int currentLen=current.Length,priorLen=prior.Count;
        if (currentLen==0 && priorLen==0) return;

        for (int i=0;i<currentLen;i++)
        {
            var leg=current[i];
            int idx=FindWaypoint(prior,leg.LegId);
            if (idx>=0 && leg.Point!=null && prior[idx].Lat is double olat && prior[idx].Lon is double olon &&
                (Math.Abs(leg.Point.LatitudeDegrees-olat)>WaypointMoveThresholdDeg ||
                 Math.Abs(leg.Point.LongitudeDegrees-olon)>WaypointMoveThresholdDeg))
            {
                AddAction("waypoint_edited",false,ref deckAction,ref maneuverOrCombatAction);
                break;
            }
        }

        if (!addedPlayer && priorLen>currentLen)
        {
            // Ignore natural front-leg completion (reported arrival, or 1-leg drop of a relative/attack leg).
            bool suffix=IsSuffix(prior,current);
            bool naturalPrefixDrop=suffix && (transitionActors.Contains(unit.ActorId) || (priorLen-currentLen==1 && prior[0].Kind is "relative" or "attack"));
            if (!naturalPrefixDrop) AddAction("route_cleared",false,ref deckAction,ref maneuverOrCombatAction);
        }
    }

    private static int FindWaypoint(List<WaypointBaseline> list,string legId)
    {
        for (int i=0;i<list.Count;i++) if (list[i].LegId==legId) return i;
        return -1;
    }

    private static bool IsSuffix(List<WaypointBaseline> prior,QueuedWaypoint[] current)
    {
        int curLen=current.Length;
        if (curLen==0) return prior.Count==1;
        int offset=prior.Count-curLen;
        if (offset<=0) return false;
        for (int i=0;i<curLen;i++) if (prior[offset+i].LegId!=current[i].LegId) return false;
        return true;
    }

    private bool DetectNewPlayerEngagement(OwnUnitObservation unit,UnitBaseline prev,out string? trackId)
    {
        trackId=null;
        var current=unit.NativeEngagements;
        if (current==null || current.Length==0) return false;
        string? doctrine=unit.TacticalState?.Doctrine;
        if (doctrine is "free" or "free_air" or "free_air_surface") return false;
        bool tightAutoAir=doctrine=="tight" && unit.ResolvedAutoEngagement?.WeaponsTightHostileAircraft==true;
        bool autoDefense=doctrine!="hold" && unit.AirDefenseBusy==true;
        foreach (var e in current)
        {
            if (e.Phase!="queued" && e.Phase!="mount") continue;
            if (prev.Engagements.Contains(e.TrackId)) continue;
            if (autoDefense && missileTracks.Contains(e.TrackId)) continue;
            if (tightAutoAir && aircraftTracks.Contains(e.TrackId)) continue;
            trackId=e.TrackId;
            return true;
        }
        return false;
    }

    private static bool IsCombatSprintActivity(string? activity)=>activity is "EngageAirContact" or "EngageSurfaceContact" or "EngageSubsurfaceContact" or "EvadingTorpedo" or "EvadingMissile";

    private void DetectPlatformChanges(OwnUnitObservation unit,UnitBaseline prev,ref bool deckAction,ref bool maneuverOrCombatAction)
    {
        var controls=unit.PlatformControls;
        var state=unit.TacticalState;
        bool transitioning=transitionActors.Contains(unit.ActorId);
        string? act=controls?.Activity ?? state?.Activity;
        bool nativeCombatSprint=act!=prev.Activity && (IsCombatSprintActivity(act) || IsCombatSprintActivity(prev.Activity));
        bool formationFollower=unit.FormationControl==FormationControl.Follower && state?.FollowingFormation==true;

        if (!transitioning && !nativeCombatSprint && !formationFollower &&
            controls?.CommandSpeedKnots is double speed && prev.CommandSpeedKnots is double oldSpeed &&
            Math.Abs(speed-oldSpeed)>0.5 &&
            unit.MovementOwner is MovementOwner.NativeRoute or MovementOwner.HumanOverride)
            AddAction("speed_changed",false,ref deckAction,ref maneuverOrCombatAction);

        if (!transitioning)
        {
            if (state?.Doctrine!=null && prev.Doctrine!=null && state.Doctrine!=prev.Doctrine)
                AddAction("doctrine_changed",false,ref deckAction,ref maneuverOrCombatAction);
            if (state?.SilentRunning!=null && prev.SilentRunning!=null && state.SilentRunning!=prev.SilentRunning)
                AddAction("silent_running_changed",false,ref deckAction,ref maneuverOrCombatAction);
            if (state?.SonobuoyMode!=null && prev.SonobuoyMode!=null && state.SonobuoyMode!=prev.SonobuoyMode)
                AddAction("sonobuoy_mode_changed",false,ref deckAction,ref maneuverOrCombatAction);

            if (controls?.Settings!=null && prev.Settings.Count>0)
            {
                foreach (var s in controls.Settings)
                {
                    if (!prev.Settings.TryGetValue(s.SettingId,out string? oldVal) || oldVal==s.Value) continue;
                    AddAction(s.SettingId=="emcon" ? "emcon_changed" : "sensor_changed",false,ref deckAction,ref maneuverOrCombatAction);
                }
            }
        }

        if (act!=null && prev.Activity!=null && act!=prev.Activity)
        {
            if (act=="ReturnToBase" && !transitioning) AddAction("rtb_ordered",false,ref deckAction,ref maneuverOrCombatAction);
            else if (prev.Activity=="ReturnToBase" && !transitioning && act is not ("Approach" or "Landing" or "NoMotionController"))
                AddAction("rtb_cancelled",false,ref deckAction,ref maneuverOrCombatAction);
            else if (act=="CeaseFire") AddAction("cease_fire",false,ref deckAction,ref maneuverOrCombatAction);
            else if (act=="ReturnToStation") AddAction("return_to_station",false,ref deckAction,ref maneuverOrCombatAction);
            else if (act=="Refuel" && !transitioning) AddAction("refuel_ordered",false,ref deckAction,ref maneuverOrCombatAction);
        }

        bool leaderDeparted=prev.FormationLeaderId!=null && departedActors.Contains(prev.FormationLeaderId);
        if (!leaderDeparted && (state?.FormationId!=prev.FormationId || (state?.FormationMode!=null && prev.FormationMode!=null && state.FormationMode!=prev.FormationMode)))
            AddAction("formation_changed",false,ref deckAction,ref maneuverOrCombatAction);
    }

    private void ApplyCooldown(OwnUnitObservation unit,bool expandFormation)
    {
        double until=unpausedWallSeconds+CooldownSeconds;
        cooldownUntil[unit.ActorId]=until;
        if (expandFormation && unit.FormationControl==FormationControl.Leader &&
            unit.TacticalState?.FormationId is string fid && formationMembers.TryGetValue(fid,out var members))
        {
            foreach (string id in members) cooldownUntil[id]=until;
        }
    }

    private void RecordPendingNotice(string actorId,List<string> actions,string? trackId,bool deckAction)
    {
        if (!pendingNotices.TryGetValue(actorId,out var notice))
        {
            notice=new PendingNotice {FirstAt=unpausedWallSeconds,LastAt=unpausedWallSeconds};
            pendingNotices[actorId]=notice;
        }
        notice.LastAt=unpausedWallSeconds;
        if (trackId!=null) notice.TrackId=trackId;
        if (deckAction) notice.DeckAction=true;
        foreach (string a in actions) if (notice.Actions.Count<8 && !notice.Actions.Contains(a)) notice.Actions.Add(a);
    }

    private void FlushPendingNotices(ObservationEnvelope observation,Action<BattlefieldEvent>? enqueueEvent)
    {
        if (pendingNotices.Count==0) return;
        List<BattlefieldEvent>? emitted=null;
        scratchKeys.Clear();
        foreach (var item in pendingNotices)
        {
            var n=item.Value;
            if ((unpausedWallSeconds-n.LastAt)<CoalesceQuietSeconds && (unpausedWallSeconds-n.FirstAt)<CoalesceMaxSeconds) continue;
            scratchKeys.Add(item.Key);
            var ev=new BattlefieldEvent
            {
                Kind="player_intervention",
                SimulationSeconds=observation.SimulationSeconds,
                ActorId=item.Key,
                TrackId=n.TrackId,
                DeckActorId=n.DeckAction ? item.Key : null,
                PlayerActions=n.Actions.ToArray()
            };
            enqueueEvent?.Invoke(ev);
            if (ev.Sequence<=0) ev.Sequence=Math.Max(lastBattlefieldSequence,fallbackEventSequence)+1;
            fallbackEventSequence=Math.Max(fallbackEventSequence,ev.Sequence);
            lastBattlefieldSequence=Math.Max(lastBattlefieldSequence,ev.Sequence);
            emitted??=new List<BattlefieldEvent>(4);
            emitted.Add(ev);
        }
        foreach (string key in scratchKeys) pendingNotices.Remove(key);
        scratchKeys.Clear();
        if (emitted==null) return;
        var existing=observation.BattlefieldEvents;
        if (existing==null || existing.Length==0) observation.BattlefieldEvents=emitted.ToArray();
        else
        {
            var merged=new BattlefieldEvent[existing.Length+emitted.Count];
            Array.Copy(existing,merged,existing.Length);
            emitted.CopyTo(merged,existing.Length);
            observation.BattlefieldEvents=merged;
        }
    }

    private static void UpdateBaseline(UnitBaseline baseline,OwnUnitObservation unit)
    {
        baseline.HumanOverride=unit.MovementOwner==MovementOwner.HumanOverride;
        baseline.CommandSpeedKnots=unit.PlatformControls?.CommandSpeedKnots;
        baseline.Doctrine=unit.TacticalState?.Doctrine;
        baseline.SilentRunning=unit.TacticalState?.SilentRunning;
        baseline.SonobuoyMode=unit.TacticalState?.SonobuoyMode;
        baseline.Activity=unit.PlatformControls?.Activity ?? unit.TacticalState?.Activity;
        baseline.FormationId=unit.TacticalState?.FormationId;
        baseline.FormationLeaderId=unit.TacticalState?.FormationLeaderId;
        baseline.FormationMode=unit.TacticalState?.FormationMode;
        baseline.FollowingFormation=unit.TacticalState?.FollowingFormation;
        baseline.LaunchTaskCount=unit.TacticalState?.FlightDeck?.LaunchTaskCount ?? 0;

        if (unit.WaypointQueue!=null)
        {
            baseline.Waypoints.Clear();
            for (int i=0;i<unit.WaypointQueue.Length;i++)
            {
                var leg=unit.WaypointQueue[i];
                baseline.Waypoints.Add(new WaypointBaseline {LegId=leg.LegId,Source=leg.Source,Kind=leg.Kind,Lat=leg.Point?.LatitudeDegrees,Lon=leg.Point?.LongitudeDegrees});
            }
        }

        baseline.Settings.Clear();
        if (unit.PlatformControls?.Settings is {Length:>0} settings)
            for (int i=0;i<settings.Length;i++) baseline.Settings[settings[i].SettingId]=settings[i].Value;

        baseline.Engagements.Clear();
        if (unit.NativeEngagements is {Length:>0} engagements)
            for (int i=0;i<engagements.Length;i++) baseline.Engagements.Add(engagements[i].TrackId);

        baseline.DeckGroups.Clear();
        if (unit.TacticalState?.FlightDeck?.PendingGroups is {Length:>0} groups)
            for (int i=0;i<groups.Length;i++) baseline.DeckGroups[groups[i].LaunchId]=new DeckGroupBaseline {Phase=groups[i].Phase,LaunchAllowed=groups[i].LaunchAllowed};
    }
}
