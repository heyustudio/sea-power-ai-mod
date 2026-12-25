using System;
using System.Collections.Generic;
using System.Reflection;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.Experiment.Tests;

/// <summary>Focused offline regressions for dual-build (0.9.3/261116 + 0.9.3/261216) native compatibility.</summary>
internal static class DualBuildCompatibilityChecks
{
    private static void Check(bool condition,string message)
    {
        if (!condition) throw new Exception(message);
    }

    private sealed class MappedAssembly : Assembly
    {
        private readonly Dictionary<string,Type> map;
        public MappedAssembly(Dictionary<string,Type> map)=>this.map=map;
        public override Module ManifestModule => typeof(DualBuildCompatibilityChecks).Assembly.ManifestModule;
        public override Type? GetType(string name,bool throwOnError,bool ignoreCase)
        {
            if (map.TryGetValue(name,out var found)) return found;
            return typeof(DualBuildCompatibilityChecks).Assembly.GetType(name,throwOnError,ignoreCase);
        }
    }

    // Plain C# doubles mirroring Sea Power 0.9.3 build 261216 additions/changes.
    private static class Beta261216
    {
        public enum AutoEngageShooterDomain {Aircraft=0,Helicopter=1,Ship=2,Submarine=3,Land=4}
        public enum AutoEngageWeaponClass {Guns=0,CIWS=1,Rockets=2,Bombs=3,SAM=4,AAM=5,ASM=6,ARM=7,LightTorpedoes=8,HeavyTorpedoes=9,DepthWeapons=10,ASWMissiles=11}
        public enum AutoEngageTargetCategory {LargeAircraft=0,MediumAircraft=1,SmallAircraft=2,Helicopter=3,AntiShipMissile=4,IncomingWeapon=5,Ship=6,SurfacedSubmarine=7,Submarine=8,Land=9}
        public enum AutoEngagePolicy {Never=0,WeaponsFree=1,WeaponsTight=2,Always=3}
        public enum AutoEngageSaturationMode {Default=0,Count=1,HitProbability=2}

        public sealed class AutoEngageRule
        {
            public int DomainMask,WeaponMask,TargetMask;
            public AutoEngagePolicy Policy;
            public float MaxRangeNm;
            public bool OnlyIfTargetingUs,OnlyIfClosing,OnlyInWeaponRange;
            public HashSet<string> IncludeAmmo=new(StringComparer.OrdinalIgnoreCase);
            public HashSet<string> ExcludeAmmo=new(StringComparer.OrdinalIgnoreCase);
            public Dictionary<AutoEngageWeaponClass,(float,float)> RangeLimits=new();
            public AutoEngageSaturationMode SaturationMode;
            public float SaturationValue;
            public bool HasSaturation => SaturationMode!=AutoEngageSaturationMode.Default && SaturationValue>0f;
            public bool HasConditions => MaxRangeNm>0f || OnlyIfTargetingUs || OnlyIfClosing || OnlyInWeaponRange;
            public bool HasAmmoFilters => IncludeAmmo.Count>0 || ExcludeAmmo.Count>0;
            public bool NeedsRoundDetail => HasAmmoFilters || RangeLimits.Count>0;
            public bool HasInvalidRangeLimit => false;
            public AutoEngageRule Clone() => new() {
                DomainMask=DomainMask,WeaponMask=WeaponMask,TargetMask=TargetMask,Policy=Policy,
                MaxRangeNm=MaxRangeNm,OnlyIfTargetingUs=OnlyIfTargetingUs,OnlyIfClosing=OnlyIfClosing,OnlyInWeaponRange=OnlyInWeaponRange,
                IncludeAmmo=new(IncludeAmmo,StringComparer.OrdinalIgnoreCase),ExcludeAmmo=new(ExcludeAmmo,StringComparer.OrdinalIgnoreCase),
                RangeLimits=new(RangeLimits),SaturationMode=SaturationMode,SaturationValue=SaturationValue};
        }

        public static class AutoEngageRules
        {
            public static bool IsValidCell(AutoEngageShooterDomain d,AutoEngageWeaponClass w,AutoEngageTargetCategory t)=>true;
            public static AutoEngageShooterDomain DomainOf(ObjectBase unit)=>
                unit.DomainOverride;
            public static List<AutoEngageRule> PlayerDefaults()
            {
                int allDomains=0x1F,allWeapons=0xFFF,airAndMissiles=0x3F;
                return new() {
                    new AutoEngageRule {DomainMask=1<<(int)AutoEngageShooterDomain.Aircraft,WeaponMask=allWeapons,TargetMask=1<<(int)AutoEngageTargetCategory.AntiShipMissile,Policy=AutoEngagePolicy.Never},
                    new AutoEngageRule {DomainMask=allDomains,WeaponMask=1<<(int)AutoEngageWeaponClass.ASM,TargetMask=1<<(int)AutoEngageTargetCategory.SurfacedSubmarine,Policy=AutoEngagePolicy.Never},
                    new AutoEngageRule {DomainMask=allDomains,WeaponMask=allWeapons,TargetMask=airAndMissiles,Policy=AutoEngagePolicy.WeaponsFree},
                };
            }
            public static List<AutoEngageRule> EnemyDefaults()
            {
                int allDomains=0x1F,allWeapons=0xFFF,allTargets=0x3FF;
                return new() {
                    new AutoEngageRule {DomainMask=allDomains,WeaponMask=1<<(int)AutoEngageWeaponClass.ASM,TargetMask=1<<(int)AutoEngageTargetCategory.SurfacedSubmarine,Policy=AutoEngagePolicy.Never},
                    new AutoEngageRule {DomainMask=allDomains,WeaponMask=allWeapons,TargetMask=allTargets,Policy=AutoEngagePolicy.WeaponsFree},
                };
            }
        }

        public sealed class TacticalDoctrineAutoEngageRuleSet
        {
            private readonly TacticalDoctrineAutoEngageRuleSet? parent;
            private bool isSet;
            private List<AutoEngageRule> rules;
            public TacticalDoctrineAutoEngageRuleSet(TacticalDoctrineAutoEngageRuleSet? parent,List<AutoEngageRule> initial)
            {this.parent=parent;rules=initial;}
            public bool IsSet
            {
                get=>isSet;
                set
                {
                    if (isSet==value) return;
                    isSet=value;
                    // Mirror stock OnIsSetChanged(false->true): cloning parent rules overwrites _rules!
                    if (value && parent!=null)
                    {
                        var cloned=new List<AutoEngageRule>(parent.ResolvedRules.Count);
                        foreach (var r in parent.ResolvedRules) cloned.Add(r.Clone());
                        rules=cloned;
                    }
                }
            }
            public List<AutoEngageRule> Rules => rules;
            public IReadOnlyList<AutoEngageRule> ResolvedRules => !isSet && parent!=null ? parent.ResolvedRules : rules;
            public void ReplaceRules(List<AutoEngageRule> next) => rules=next ?? new List<AutoEngageRule>();
        }

        public sealed class TacticalDoctrine
        {
            public SeaPower.TacticalDoctrineToggleViewModel AllowAlignment {get;}=new() {ResolvedValue=true};
            public TacticalDoctrineAutoEngageRuleSet AutoEngageRuleSet {get;set;}
            public TacticalDoctrine(TacticalDoctrineAutoEngageRuleSet? parent,List<AutoEngageRule> initial)
                =>AutoEngageRuleSet=new TacticalDoctrineAutoEngageRuleSet(parent,initial);
        }

        public sealed class ReactiveBool { public bool Value {get;set;} }

        public sealed class EngageTask
        {
            public bool _isAutoAttack;
            public ObjectBase? _targetObject;
            public int _uid;
        }

        public sealed class WeaponSystem
        {
            public bool _executingEngageTask;
            public bool _isAutoEngaging;
            public EngageTask? _takenEngageTask;
            public ObjectBase? _targetObject;
            public int EndCalls;
            public void EndEngageTask(bool _)
            {
                EndCalls++;
                _executingEngageTask=false;
                _isAutoEngaging=false;
                _takenEngageTask=null;
                _targetObject=null;
            }
        }

        public sealed class ObjectBaseParameters
        {
            public enum UnitRoles {Fighter=1}
            public List<UnitRoles> _unitRoles=new();
            public List<WeaponSystem> _weaponSystems=new();
        }

        public sealed class ObjectBase
        {
            public enum WeaponStatus {Tight=0,Free=1,Hold=2}
            public bool IsPlayerObject {get;set;}=true;
            public bool AirTarget,WeaponTarget;
            public AutoEngageShooterDomain DomainOverride {get;set;}=AutoEngageShooterDomain.Ship;
            public ObjectBaseParameters _obp {get;}=new();
            public TacticalDoctrine TacticalDoctrine {get;set;}
            public ReactiveBool SprintAndDriftDoctrine {get;}=new();
            public WeaponStatus _weaponStatus=WeaponStatus.Tight;
            public List<EngageTask> _currentEngageTasks=new();
            public List<int> EndedAlignments=new();
            public void SetWeaponStatus(WeaponStatus status,bool _)=>_weaponStatus=status;
            public void RemoveEngageTask(int index)=>_currentEngageTasks.RemoveAt(index);
            public void EndAlignment(int uid,string _)=>EndedAlignments.Add(uid);
            public bool isAirTarget()=>AirTarget;
            public bool isWeapon()=>WeaponTarget;
            public ObjectBase(TacticalDoctrine doctrine)=>TacticalDoctrine=doctrine;
        }

        // 261216 8-arg FlightDeck.createLaunchTask
        public sealed class FlightDeck
        {
            public List<object> FlightDeckTasks {get;}=new();
            public List<object> _flightDeckTasksToRemove=new();
            public bool LandingInProgress {get;set;}
            public List<SeaPower.VehicleTypeOnBoard> _vehiclesOnBoard=new();
            public bool LaunchesDisabled {get;set;}
            public bool DisabledByMission {get;set;}
            public ReactiveBool Inoperable {get;}=new();
            public bool IsDestroyed {get;set;}
            public float _currentAmmo=100f;
            public Dictionary<string,int> _accountableAmmunition=new();
            public bool LastMissionPreparation=true;
            public bool CanLaunchVehicle(SeaPower.Loadout _,int count)=>!LaunchesDisabled && !DisabledByMission && count>0;
            public SeaPower.PendingLaunchTask createLaunchTask(SeaPower.VehicleTypeOnBoard v,SeaPower.Loadout fit,SeaPower.Squadron sq,string cs,
                SeaPower.LaunchTaskParameters ltp,bool allowLaunch,float readyUpTime,bool missionPreparation)
            {
                LastMissionPreparation=missionPreparation;
                var task=new SeaPower.PendingLaunchTask(v,ltp._launchCount,"HandleReadyUpTask") {_loadoutIndex=ltp._loadoutIndex,launchAllowed=allowLaunch};
                FlightDeckTasks.Add(task);
                return task;
            }
            public void abortLaunchTask(Guid _,bool __) {}
            public bool CanForceRecover(SeaPower.ObjectBase _) => false;
            public bool TryForceRecover(SeaPower.ObjectBase _) => false;
        }

        // 261216 MapContent doubles
        public enum MapViews {None=0,Mission=1,Briefing=2,Campaign=4,All=7}
        public enum MapSymbolKind {Label=0,UnitIcon=1,ThreatArrow=2,Marker=3,Line=4,Circle=5,Oval=6,Rectangle=7,Polygon=8}
        public enum MapZoneType {Deployment=0,Patrol=1,Spawn=2}
        public enum MapShape {Point=0,Circle=1,Oval=2,Rectangle=3,Polygon=4,Polyline=5}
        public struct MapGeoPoint { public double Latitude,Longitude; }
        public sealed class MapGeometry
        {
            public MapShape Shape {get;set;}
            public MapGeoPoint? Centre {get;set;}
            public float? RadiusNm {get;set;}
            public float? RadiusXNm {get;set;}
            public float? RadiusYNm {get;set;}
            public float? WidthNm {get;set;}
            public float? HeightNm {get;set;}
            public double? BearingDeg {get;set;}
            public List<MapGeoPoint>? Points {get;set;}
            public List<MapGeoPoint>? CurvePoints {get;set;}
        }
        public sealed class MapStyle { public string? Color {get;set;} }
        public sealed class MapSymbol
        {
            public string Id {get;set;}="";
            public MapSymbolKind Kind {get;set;}
            public string? LabelKey {get;set;}
            public string? UnitSide {get;set;}
            public MapViews Views {get;set;}
            public MapGeometry? Geometry {get;set;}
            public MapStyle? Style {get;set;}
        }
        public sealed class MapZone
        {
            public string Id {get;set;}="";
            public MapZoneType Type {get;set;}
            public string? Side {get;set;}
            public string? LabelKey {get;set;}
            public string? NameKey {get;set;}
            public MapViews Views {get;set;}
            public MapGeometry? Geometry {get;set;}
            public MapStyle? Style {get;set;}
        }
        public sealed class MapContent
        {
            public List<MapSymbol> Symbols {get;set;}=new();
            public List<MapZone> Zones {get;set;}=new();
        }
        public sealed class MissionMapContentResult
        {
            public MapContent MapContent {get;}=new();
            public Dictionary<string,string> Texts=new();
            public string? Text(SeaPower.IniHandler _,string key,string lang)=>Texts.TryGetValue(key,out var v)?v:null;
        }
        public sealed class Singleton<T> where T : class
        {
            public static T? _instance;
            public static bool InstanceExists(bool log) => _instance!=null;
            public static T Instance => _instance ?? throw new InvalidOperationException("singleton_unset");
        }
        public sealed class SceneCreator
        {
            public SeaPower.IniHandler MissionIni {get;set;}=new();
            public string PlayerSideName {get;set;}="Taskforce1";
            public string EnemySideName {get;set;}="Taskforce2";
            public MissionMapContentResult? MapContent {get;set;}
        }
    }

    public static void Run()
    {
        CheckSupportedFingerprints();
        CheckRuleSetDoctrine();
        CheckEightArgCreateLaunchTask();
        CheckMapContentAnnotations();
        Console.WriteLine("Dual-build (0.9.3/261116 + 0.9.3/261216) compatibility checks passed (offline).");
    }

    private static void CheckSupportedFingerprints()
    {
        Check(NativePlayerObservationSource.IsSupportedAssembly(
            NativePlayerObservationSource.SupportedAssemblySha256,
            NativePlayerObservationSource.SupportedModuleVersionId),"0.9.3/261116 fingerprint accepted");
        Check(NativePlayerObservationSource.IsSupportedAssembly(
            NativePlayerObservationSource.SupportedBetaAssemblySha256,
            NativePlayerObservationSource.SupportedBetaModuleVersionId),"0.9.3/261216 beta fingerprint accepted");
        Check(!NativePlayerObservationSource.IsSupportedAssembly(
            NativePlayerObservationSource.SupportedAssemblySha256,
            NativePlayerObservationSource.SupportedBetaModuleVersionId),"mismatched sha/mvid rejected");
        Check(!NativePlayerObservationSource.IsSupportedAssembly(
            NativePlayerObservationSource.SupportedBetaAssemblySha256,
            NativePlayerObservationSource.SupportedModuleVersionId),"reversed mismatched sha/mvid rejected");
        Check(!NativePlayerObservationSource.IsSupportedAssembly("0000","0000"),"unknown fingerprint rejected");
    }

    private static void CheckRuleSetDoctrine()
    {
        var asm=new MappedAssembly(new Dictionary<string,Type> {
            ["SeaPower.ObjectBase"]=typeof(Beta261216.ObjectBase),
            ["SeaPower.EngageTask"]=typeof(Beta261216.EngageTask),
            ["SeaPower.WeaponSystem"]=typeof(Beta261216.WeaponSystem),
            ["SeaPower.AutoEngageRule"]=typeof(Beta261216.AutoEngageRule),
            ["SeaPower.AutoEngageRules"]=typeof(Beta261216.AutoEngageRules),
            ["SeaPower.AutoEngageShooterDomain"]=typeof(Beta261216.AutoEngageShooterDomain),
            ["SeaPower.AutoEngageWeaponClass"]=typeof(Beta261216.AutoEngageWeaponClass),
            ["SeaPower.AutoEngageTargetCategory"]=typeof(Beta261216.AutoEngageTargetCategory),
            ["SeaPower.AutoEngagePolicy"]=typeof(Beta261216.AutoEngagePolicy),
            ["SeaPower.AutoEngageSaturationMode"]=typeof(Beta261216.AutoEngageSaturationMode),
        });
        var adapter=new NativeTacticalDoctrine(asm);
        Check(adapter.UsesRuleSet && adapter.HasAutoEngageCleanupBindings,"RuleSet mode and auto-engage cleanup bindings detected for 261216 TacticalDoctrine");

        var setPosture=typeof(Beta261216.ObjectBase).GetMethod("SetWeaponStatus")!;
        var wsType=typeof(Beta261216.ObjectBase.WeaponStatus);

        // Player ship inheriting from taskforce root rule set
        var playerRoot=new Beta261216.TacticalDoctrineAutoEngageRuleSet(null,Beta261216.AutoEngageRules.PlayerDefaults()) {IsSet=true};
        var ship=new Beta261216.ObjectBase(new Beta261216.TacticalDoctrine(playerRoot,new())) {IsPlayerObject=true,DomainOverride=Beta261216.AutoEngageShooterDomain.Ship};
        var d0=adapter.ReadResolved(ship,UnitKind.Surface)!;
        Check(d0.AutoAttackSurface==false && d0.AaSalvoSize=="saturation" && d0.WeaponsTightHostileAircraft==false &&
            d0.AutoUseSamsAgainstSurface==false && d0.AutoUseAntiShipMissilesAgainstSurface==false,"261216 player ship defaults read cleanly");

        // Enable free_air_surface + aa_salvo_size="one" + allow_alignment=false + sprint_and_drift=true in one call
        var cmd=new CommandEnvelope {SettingValue="free_air_surface",AaSalvoSize="one",AllowAlignment=false,SprintAndDrift=true};
        Check(adapter.TryApply(ship,UnitKind.Surface,cmd,setPosture,wsType),"261216 ship set_doctrine succeeds");
        Check(ship._weaponStatus==Beta261216.ObjectBase.WeaponStatus.Free,"posture updated to Free");
        Check(ship.TacticalDoctrine.AutoEngageRuleSet.IsSet,"override marked IsSet");
        var d1=adapter.ReadResolved(ship,UnitKind.Surface)!;
        Check(d1.AutoAttackSurface==true && d1.AaSalvoSize=="one" && d1.AllowAlignment==false && d1.SprintAndDrift==true &&
            d1.AutoUseAntiShipMissilesAgainstSurface==true,"261216 ship override reads back (IsSet before ReplaceRules preserved rules)");
        Check(playerRoot.ResolvedRules.Count==3,"parent root rule set was not mutated");

        // Switch salvo to two then back to saturation, and back to free_air
        Check(adapter.TryApply(ship,UnitKind.Surface,new CommandEnvelope {SettingValue="update",AaSalvoSize="two"},setPosture,wsType),"salvo=two");
        Check(adapter.ReadResolved(ship,UnitKind.Surface)!.AaSalvoSize=="two","salvo=two readback");
        Check(adapter.TryApply(ship,UnitKind.Surface,new CommandEnvelope {SettingValue="free_air",AaSalvoSize="saturation"},setPosture,wsType),"free_air + saturation");
        var d2=adapter.ReadResolved(ship,UnitKind.Surface)!;
        Check(d2.AutoAttackSurface==false && d2.AaSalvoSize=="saturation","free_air + saturation readback");

        // Player fighter ASHM toggle
        var fighter=new Beta261216.ObjectBase(new Beta261216.TacticalDoctrine(playerRoot,new())) {IsPlayerObject=true,DomainOverride=Beta261216.AutoEngageShooterDomain.Aircraft};
        fighter._obp._unitRoles.Add(Beta261216.ObjectBaseParameters.UnitRoles.Fighter);
        Check(adapter.ReadResolved(fighter,UnitKind.Aircraft)!.FightersEngageAshm==false,"261216 player fighter default ASHM=false");
        Check(adapter.TryApply(fighter,UnitKind.Aircraft,new CommandEnvelope {SettingValue="update",FightersEngageAshm=true},setPosture,wsType),"fighter ASHM=true");
        Check(adapter.ReadResolved(fighter,UnitKind.Aircraft)!.FightersEngageAshm==true,"fighter ASHM=true readback");
        Check(adapter.TryApply(fighter,UnitKind.Aircraft,new CommandEnvelope {SettingValue="update",FightersEngageAshm=false},setPosture,wsType),"fighter ASHM=false");
        Check(adapter.ReadResolved(fighter,UnitKind.Aircraft)!.FightersEngageAshm==false,"fighter ASHM=false readback");

        // Opponent launched aircraft surface auto-attack suppression
        var enemyRoot=new Beta261216.TacticalDoctrineAutoEngageRuleSet(null,Beta261216.AutoEngageRules.EnemyDefaults()) {IsSet=true};
        var enemyAir=new Beta261216.ObjectBase(new Beta261216.TacticalDoctrine(enemyRoot,new())) {IsPlayerObject=false,DomainOverride=Beta261216.AutoEngageShooterDomain.Aircraft};
        Check(adapter.ReadResolved(enemyAir,UnitKind.Aircraft)!.AutoAttackSurface==true,"enemy aircraft starts with AutoAttackSurface=true");
        Check(adapter.TryDisableSurfaceAutoAttack(enemyAir),"TryDisableSurfaceAutoAttack succeeds on 261216");
        Check(adapter.ReadResolved(enemyAir,UnitKind.Aircraft)!.AutoAttackSurface==false,"enemy aircraft surface auto-attack suppressed");
        Check(enemyRoot.ResolvedRules.Count==2,"enemy root rules untouched");

        // Switching free_air_surface -> free_air drops surface auto-engage queue and mount tasks
        // while leaving explicit commander surface tasks and air-defense auto-engage tasks intact.
        var enemyShip=new Beta261216.ObjectBase(new Beta261216.TacticalDoctrine(enemyRoot,new())) {IsPlayerObject=false,DomainOverride=Beta261216.AutoEngageShooterDomain.Ship,_weaponStatus=Beta261216.ObjectBase.WeaponStatus.Free};
        var surfaceTarget=new Beta261216.ObjectBase(new Beta261216.TacticalDoctrine(playerRoot,new()));
        var airTarget=new Beta261216.ObjectBase(new Beta261216.TacticalDoctrine(playerRoot,new())) {AirTarget=true};
        var missileTarget=new Beta261216.ObjectBase(new Beta261216.TacticalDoctrine(playerRoot,new())) {WeaponTarget=true};
        var autoSurfaceQueued=new Beta261216.EngageTask {_isAutoAttack=true,_targetObject=surfaceTarget,_uid=11};
        var manualSurfaceQueued=new Beta261216.EngageTask {_isAutoAttack=false,_targetObject=surfaceTarget,_uid=12};
        var autoAirQueued=new Beta261216.EngageTask {_isAutoAttack=true,_targetObject=airTarget,_uid=13};
        enemyShip._currentEngageTasks.AddRange(new[]{autoSurfaceQueued,manualSurfaceQueued,autoAirQueued});
        var autoSurfaceMount=new Beta261216.WeaponSystem {_executingEngageTask=true,_isAutoEngaging=true,_targetObject=surfaceTarget};
        var manualSurfaceMount=new Beta261216.WeaponSystem {_executingEngageTask=true,_isAutoEngaging=false,_targetObject=surfaceTarget};
        var autoAirMount=new Beta261216.WeaponSystem {_executingEngageTask=true,_isAutoEngaging=true,_targetObject=airTarget};
        enemyShip._obp._weaponSystems.AddRange(new[]{autoSurfaceMount,manualSurfaceMount,autoAirMount});
        Check(adapter.TryApply(enemyShip,UnitKind.Surface,new CommandEnvelope {SettingValue="free_air"},setPosture,wsType),"enemy ship free_air succeeds");
        Check(enemyShip._currentEngageTasks.Count==2 && !enemyShip._currentEngageTasks.Contains(autoSurfaceQueued) &&
            enemyShip._currentEngageTasks.Contains(manualSurfaceQueued) && enemyShip._currentEngageTasks.Contains(autoAirQueued) &&
            enemyShip.EndedAlignments.Contains(11),"free_air drops queued surface auto-engage only");
        Check(autoSurfaceMount.EndCalls==1 && !autoSurfaceMount._executingEngageTask &&
            manualSurfaceMount.EndCalls==0 && manualSurfaceMount._executingEngageTask &&
            autoAirMount.EndCalls==0 && autoAirMount._executingEngageTask,
            "free_air stops surface auto-engage mount while preserving explicit surface and air-defense mounts");

        // Disabling fighters_engage_ashm drops fighter auto-engage against incoming missiles only.
        var autoAshmMount=new Beta261216.WeaponSystem {_executingEngageTask=true,_isAutoEngaging=true,_targetObject=missileTarget};
        var autoFighterAirMount=new Beta261216.WeaponSystem {_executingEngageTask=true,_isAutoEngaging=true,_targetObject=airTarget};
        fighter._obp._weaponSystems.AddRange(new[]{autoAshmMount,autoFighterAirMount});
        Check(adapter.TryApply(fighter,UnitKind.Aircraft,new CommandEnvelope {SettingValue="update",FightersEngageAshm=false},setPosture,wsType),"fighter ASHM=false drops auto ASHM mount");
        Check(autoAshmMount.EndCalls==1 && autoFighterAirMount.EndCalls==0,"fighters_engage_ashm=false drops only auto incoming-weapon mount");
    }

    private static void CheckEightArgCreateLaunchTask()
    {
        var queue=new NativeFlightDeckQueue(typeof(DualBuildCompatibilityChecks).Assembly,typeof(Beta261216.FlightDeck),
            typeof(SeaPower.VehicleTypeOnBoard),typeof(SeaPower.Loadout),typeof(SeaPower.Squadron),typeof(SeaPower.LaunchTaskParameters));
        var deck=new Beta261216.FlightDeck();
        var vt=new SeaPower.VehicleTypeOnBoard("f14a","F-14A",2);
        deck._vehiclesOnBoard.Add(vt);
        var cmd=new CommandEnvelope {AircraftId="f14a",LoadoutId="loadout-0",AircraftCount=1,SettingValue="start"};
        Check(queue.Launch(deck,cmd) && !deck.LastMissionPreparation && deck.FlightDeckTasks.Count==1,
            "8-arg 261216 FlightDeck.createLaunchTask invoked with missionPreparation=false");
    }

    private static void CheckMapContentAnnotations()
    {
        var creator=new Beta261216.SceneCreator {MapContent=new Beta261216.MissionMapContentResult()};
        creator.MapContent.Texts["RectLabel"]="Patrol Box";
        creator.MapContent.Texts["ZoneLabel"]="Blue Deployment";
        creator.MapContent.MapContent.Symbols.Add(new Beta261216.MapSymbol {
            Id="S1",Kind=Beta261216.MapSymbolKind.Rectangle,LabelKey="RectLabel",Views=Beta261216.MapViews.All,
            Style=new Beta261216.MapStyle {Color="Blue"},
            Geometry=new Beta261216.MapGeometry {Shape=Beta261216.MapShape.Rectangle,Centre=new Beta261216.MapGeoPoint {Latitude=24.5,Longitude=56.25},WidthNm=10,HeightNm=20,BearingDeg=45},
        });
        // Briefing-only symbol must be filtered out
        creator.MapContent.MapContent.Symbols.Add(new Beta261216.MapSymbol {
            Id="S2",Kind=Beta261216.MapSymbolKind.Circle,LabelKey="RectLabel",Views=Beta261216.MapViews.Briefing,
            Geometry=new Beta261216.MapGeometry {Shape=Beta261216.MapShape.Circle,Centre=new Beta261216.MapGeoPoint {Latitude=25,Longitude=57},RadiusNm=5},
        });
        // Enemy-only zone must be filtered out for player, visible for opposing
        creator.MapContent.MapContent.Zones.Add(new Beta261216.MapZone {
            Id="Z1",Type=Beta261216.MapZoneType.Deployment,Side="Taskforce2",LabelKey="ZoneLabel",Views=Beta261216.MapViews.Mission,
            Geometry=new Beta261216.MapGeometry {Shape=Beta261216.MapShape.Circle,Centre=new Beta261216.MapGeoPoint {Latitude=26,Longitude=58},RadiusNm=12},
        });
        Beta261216.Singleton<Beta261216.SceneCreator>._instance=creator;
        Beta261216.Singleton<SeaPower.MissionManager>._instance=new SeaPower.MissionManager();
        Beta261216.Singleton<SeaPower.LanguageResourceHandler>._instance=new SeaPower.LanguageResourceHandler {Language="en"};

        var asm=new MappedAssembly(new Dictionary<string,Type> {
            ["SeaPower.Singleton`1"]=typeof(Beta261216.Singleton<>),
            ["SeaPower.SceneCreator"]=typeof(Beta261216.SceneCreator),
            ["Seapower.MapContent.MapSymbol"]=typeof(Beta261216.MapSymbol),
            ["Seapower.MapContent.MapZone"]=typeof(Beta261216.MapZone),
            ["Seapower.MapContent.MapGeometry"]=typeof(Beta261216.MapGeometry),
            ["Seapower.MapContent.MapGeoPoint"]=typeof(Beta261216.MapGeoPoint),
            ["Seapower.MapContent.MapStyle"]=typeof(Beta261216.MapStyle),
        });
        var playerReader=new NativeMapAnnotationsReader(asm,opposing:false,strictBindings:true);
        var playerAnns=playerReader.Capture(null);
        Check(playerAnns.Known && playerAnns.Entries.Length==1 && playerAnns.Entries[0].AnnotationId=="sym-S1" &&
            playerAnns.Entries[0].Label=="Patrol Box" && playerAnns.Entries[0].Kind=="rectangle" &&
            playerAnns.Entries[0].WidthNauticalMiles==10 && playerAnns.Entries[0].Color=="blue",
            "261216 MapContent player authored symbol captured and briefing/enemy entries excluded");

        var oppReader=new NativeMapAnnotationsReader(asm,opposing:true,strictBindings:true);
        var oppAnns=oppReader.Capture(null);
        Check(oppAnns.Known && oppAnns.Entries.Length==2 && oppAnns.Entries[1].AnnotationId=="zone-Z1" &&
            oppAnns.Entries[1].Kind=="circle" && oppAnns.Entries[1].RadiusNauticalMiles==12,
            "261216 MapContent opposing zone captured");
    }
}
