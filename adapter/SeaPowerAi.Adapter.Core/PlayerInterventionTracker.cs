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
    private readonly HashSet<string> transitionActors=new HashSet<string>(StringComparer.Ordinal);
    private readonly HashSet<string> destroyedActors=new HashSet<string>(StringComparer.Ordinal);
    private readonly HashSet<string> scratchOwnedPending=new HashSet<string>(StringComparer.Ordinal);
    private readonly List<string> scratchKeys=new List<string>();
    private readonly List<string> scratchActions=new List<string>(8);

    private struct WaypointBaseline
    {
        public string LegId;
        public string Source;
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
        {
            if (commanderDeckLaunches.Count>=MaximumTrackedLaunches) commanderDeckLaunches.Clear();
            commanderDeckLaunches.Add(command.SettingValue!);
            playerDeckLaunches.Remove(command.SettingValue!);
        }
    }

    public bool TryGetCooldownRemaining(CommandEnvelope command,out double remainingSeconds)
    {
        remainingSeconds=0;
        if (command==null || cooldownUntil.Count==0) return false;
        // Contact marking is a plot label, not an order to a unit.
        if (command.Kind==CommandKind.SetPlatformSetting && command.SettingId=="mark-contact") return false;
        double max=Remaining(command.ActorId);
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
        foreach (var unit in observation.OwnUnits)
        {
            if (unit.TacticalState?.DamageState=="destroyed")
            {
                previousUnits.Remove(unit.ActorId);
                cooldownUntil.Remove(unit.ActorId);
                pendingNotices.Remove(unit.ActorId);
                continue;
            }
            bool recentBridge=bridgeCommandAtMs.TryGetValue(unit.ActorId,out long bridgeMs) && nowMs-bridgeMs<=BridgeCommandGraceMs;
            TagDeckGroups(unit,seedScenario:false,out bool newPlayerDeckLaunch,out bool playerAuthorizedDeck);

            if (previousUnits.TryGetValue(unit.ActorId,out var prev))
            {
                if (!recentBridge)
                {
                    scratchActions.Clear();
                    string? engagedTrack=null;
                    bool deckAction=false,maneuverOrCombatAction=false;
                    void Add(string action,bool isDeck=false)
                    {
                        if (!scratchActions.Contains(action)) scratchActions.Add(action);
                        if (isDeck) deckAction=true;else maneuverOrCombatAction=true;
                    }

                    DetectWaypointChanges(unit,prev,recentInput,Add);
                    if (unit.MovementOwner==MovementOwner.HumanOverride && !prev.HumanOverride) Add("manual_override");
                    if (newPlayerDeckLaunch) Add("deck_launch_queued",isDeck:true);
                    if (playerAuthorizedDeck) Add("deck_launch_authorized",isDeck:true);
                    if (recentInput && DetectCancelledDeckLaunch(unit,prev)) Add("deck_launch_cancelled",isDeck:true);

                    if (recentInput)
                    {
                        if (DetectNewPlayerEngagement(unit,prev,out string? track)) {Add("engagement_ordered");engagedTrack=track;}
                        DetectPlatformChanges(unit,prev,Add);
                    }

                    if (scratchActions.Count>0)
                    {
                        ApplyCooldown(unit,maneuverOrCombatAction);
                        RecordPendingNotice(unit.ActorId,scratchActions,engagedTrack,deckAction);
                    }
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
        destroyedActors.Clear();
        foreach (var unit in observation.OwnUnits)
        {
            if (unit.TacticalState?.DamageState=="destroyed") {destroyedActors.Add(unit.ActorId);continue;}
            string? fid=unit.TacticalState?.FormationId;
            if (string.IsNullOrEmpty(fid)) continue;
            actorFormation[unit.ActorId]=fid!;
            if (!formationMembers.TryGetValue(fid!,out var list)) {list=new List<string>(4);formationMembers[fid!]=list;}
            list.Add(unit.ActorId);
        }
    }

    private void CollectSnapshotContext(ObservationEnvelope observation)
    {
        missileTracks.Clear();
        foreach (var c in observation.Contacts)
            if (c.Details?.ReportedType=="missile") missileTracks.Add(c.TrackId);
        transitionActors.Clear();
        if (observation.BattlefieldEvents==null) return;
        long maxSeq=lastBattlefieldSequence;
        foreach (var ev in observation.BattlefieldEvents)
        {
            if (ev.Sequence<=lastBattlefieldSequence) continue;
            if (ev.Sequence>maxSeq) maxSeq=ev.Sequence;
            if (ev.ActorId!=null && ev.Kind is "waypoint_arrived" or "final_waypoint_reached" or "waypoint_finished_unconfirmed" or "attack_waypoint_triggered" or "own_aircraft_took_off" or "own_aircraft_landed")
                transitionActors.Add(ev.ActorId);
            if (ev.ActorId!=null && ev.Kind=="own_unit_destroyed") destroyedActors.Add(ev.ActorId);
        }
        lastBattlefieldSequence=maxSeq;
    }

    private void TagDeckGroups(OwnUnitObservation unit,bool seedScenario,out bool newPlayerLaunch,out bool playerAuthorized)
    {
        newPlayerLaunch=false;playerAuthorized=false;
        var deck=unit.TacticalState?.FlightDeck;
        if (deck?.PendingGroups==null || deck.PendingGroups.Length==0) return;
        scratchOwnedPending.Clear();
        if (deck.OwnedPending!=null)
            foreach (var p in deck.OwnedPending) scratchOwnedPending.Add(p.LaunchId);
        previousUnits.TryGetValue(unit.ActorId,out var prev);
        foreach (var group in deck.PendingGroups)
        {
            string id=group.LaunchId;
            bool isCommander=scratchOwnedPending.Contains(id) || commanderDeckLaunches.Contains(id);
            if (isCommander) {group.Source="commander";continue;}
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

    private static bool DetectCancelledDeckLaunch(OwnUnitObservation unit,UnitBaseline prev)
    {
        if (prev.DeckGroups.Count==0) return false;
        var groups=unit.TacticalState?.FlightDeck?.PendingGroups;
        foreach (var item in prev.DeckGroups)
        {
            if (item.Value.Phase is not ("awaiting_deck_space" or "awaiting_ground_crew" or "preparing" or "ready")) continue;
            bool present=groups!=null && Array.Exists(groups,g=>g.LaunchId==item.Key);
            if (!present) return true;
        }
        return false;
    }

    private void DetectWaypointChanges(OwnUnitObservation unit,UnitBaseline prev,bool recentInput,Action<string,bool> add)
    {
        var current=unit.WaypointQueue;
        var prior=prev.Waypoints;
        int currentLen=current?.Length ?? 0,priorLen=prior.Count;
        if (currentLen==0 && priorLen==0) return;

        bool addedPlayer=false,moved=false;
        if (current!=null)
        {
            for (int i=0;i<current.Length;i++)
            {
                var leg=current[i];
                int idx=FindWaypoint(prior,leg.LegId);
                if (idx<0)
                {
                    if (leg.Source=="player") addedPlayer=true;
                }
                else if (recentInput && leg.Point!=null && prior[idx].Lat is double olat && prior[idx].Lon is double olon &&
                         (Math.Abs(leg.Point.LatitudeDegrees-olat)>WaypointMoveThresholdDeg ||
                          Math.Abs(leg.Point.LongitudeDegrees-olon)>WaypointMoveThresholdDeg))
                {
                    moved=true;
                }
            }
        }
        if (addedPlayer) add("waypoint_added",false);
        if (moved) add("waypoint_edited",false);

        if (recentInput && !addedPlayer && priorLen>currentLen)
        {
            // Ignore natural front-leg completion where current is simply a suffix of prior after arrival.
            bool naturalPrefixDrop=transitionActors.Contains(unit.ActorId) && IsSuffix(prior,current);
            if (!naturalPrefixDrop) add("route_cleared",false);
        }
    }

    private static int FindWaypoint(List<WaypointBaseline> list,string legId)
    {
        for (int i=0;i<list.Count;i++) if (list[i].LegId==legId) return i;
        return -1;
    }

    private static bool IsSuffix(List<WaypointBaseline> prior,QueuedWaypoint[]? current)
    {
        int curLen=current?.Length ?? 0;
        if (curLen==0) return prior.Count==1;
        int offset=prior.Count-curLen;
        if (offset<=0) return false;
        for (int i=0;i<curLen;i++) if (prior[offset+i].LegId!=current![i].LegId) return false;
        return true;
    }

    private bool DetectNewPlayerEngagement(OwnUnitObservation unit,UnitBaseline prev,out string? trackId)
    {
        trackId=null;
        var current=unit.NativeEngagements;
        if (current==null || current.Length==0) return false;
        bool autoDefense=unit.TacticalState?.Doctrine!="hold" && unit.AirDefenseBusy==true;
        foreach (var e in current)
        {
            if (e.Phase!="queued" && e.Phase!="mount") continue;
            if (prev.Engagements.Contains(e.TrackId)) continue;
            if (autoDefense && missileTracks.Contains(e.TrackId)) continue;
            trackId=e.TrackId;
            return true;
        }
        return false;
    }

    private void DetectPlatformChanges(OwnUnitObservation unit,UnitBaseline prev,Action<string,bool> add)
    {
        var controls=unit.PlatformControls;
        var state=unit.TacticalState;
        string? act=controls?.Activity ?? state?.Activity;
        bool nativeCombatSprint=act!=prev.Activity && act is "EngageAirContact" or "EngageSurfaceContact" or "EngageSubsurfaceContact" or "EvadingTorpedo" or "EvadingMissile";
        if (controls?.CommandSpeedKnots is double speed && prev.CommandSpeedKnots is double oldSpeed &&
            Math.Abs(speed-oldSpeed)>0.5 && !transitionActors.Contains(unit.ActorId) && !nativeCombatSprint &&
            unit.MovementOwner is MovementOwner.NativeRoute or MovementOwner.HumanOverride)
            add("speed_changed",false);

        if (state?.Doctrine!=null && prev.Doctrine!=null && state.Doctrine!=prev.Doctrine) add("doctrine_changed",false);
        if (state?.SilentRunning!=null && prev.SilentRunning!=null && state.SilentRunning!=prev.SilentRunning) add("silent_running_changed",false);
        if (state?.SonobuoyMode!=null && prev.SonobuoyMode!=null && state.SonobuoyMode!=prev.SonobuoyMode) add("sonobuoy_mode_changed",false);

        if (controls?.Settings!=null && prev.Settings.Count>0)
        {
            foreach (var s in controls.Settings)
            {
                if (!prev.Settings.TryGetValue(s.SettingId,out string? oldVal) || oldVal==s.Value) continue;
                add(s.SettingId=="emcon" ? "emcon_changed" : "sensor_changed",false);
            }
        }

        if (act!=null && prev.Activity!=null && act!=prev.Activity)
        {
            if (act=="ReturnToBase") add("rtb_ordered",false);
            else if (prev.Activity=="ReturnToBase" && !transitionActors.Contains(unit.ActorId)) add("rtb_cancelled",false);
            else if (act=="CeaseFire") add("cease_fire",false);
            else if (act=="ReturnToStation") add("return_to_station",false);
            else if (act=="Refuel") add("refuel_ordered",false);
        }

        bool leaderDied=prev.FormationLeaderId!=null && destroyedActors.Contains(prev.FormationLeaderId);
        if (!leaderDied && (state?.FormationId!=prev.FormationId || (state?.FormationMode!=null && prev.FormationMode!=null && state.FormationMode!=prev.FormationMode)))
            add("formation_changed",false);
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

        baseline.Waypoints.Clear();
        if (unit.WaypointQueue is {Length:>0} queue)
            for (int i=0;i<queue.Length;i++)
                baseline.Waypoints.Add(new WaypointBaseline {LegId=queue[i].LegId,Source=queue[i].Source,Lat=queue[i].Point?.LatitudeDegrees,Lon=queue[i].Point?.LongitudeDegrees});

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
