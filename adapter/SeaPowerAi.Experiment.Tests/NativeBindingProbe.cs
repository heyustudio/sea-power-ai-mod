using System;
using System.IO;
using System.Reflection;
using System.Runtime.Loader;
using System.Security.Cryptography;
using SeaPowerAi.Adapter.Core;

namespace SeaPowerAi.Experiment.Tests;

/// <summary>Explicit local metadata-constructor audit. No Capture, task creation/application or Unity method invocation.</summary>
public static class NativeBindingProbe
{
    public static int Run(string managedDirectory)
    {
        string directory=Path.GetFullPath(managedDirectory),phase="assembly_metadata";
        Assembly? Resolve(AssemblyLoadContext context,AssemblyName name)
        {
            string path=Path.Combine(directory,name.Name+".dll");
            return File.Exists(path) ? context.LoadFromAssemblyPath(path) : null;
        }
        AssemblyLoadContext.Default.Resolving+=Resolve;
        try
        {
            string path=Path.Combine(directory,"Seapower-Scripts.dll");
            using (var stream=File.OpenRead(path))
                if (Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant()!=NativePlayerObservationSource.SupportedAssemblySha256)
                    throw new InvalidDataException("unsupported_metadata_fingerprint");
            var game=AssemblyLoadContext.Default.LoadFromAssemblyPath(path);
            if (game.ManifestModule.ModuleVersionId.ToString("D")!=NativePlayerObservationSource.SupportedModuleVersionId)
                throw new InvalidDataException("unsupported_metadata_module");
            phase="source_constructor";
            var source=new NativePlayerObservationSource(game,"local-metadata-audit",allowSurfaceCommands:true);
            phase="objective_constructor";_=new PlayerMissionObjectivesReader(game);
            phase="mission_briefing_constructor";_=new NativeMissionBriefingReader(game);
            phase="mission_popup_constructor";_=new NativeMissionPopup(game);
            phase="briefing_pause_hooks";
            foreach(var (type,method) in new[]{("SeaPower.RichMissionMessages+<>c","<CreateMissionPopupModal>b__3_0"),("SeaPower.GameTime","Pause"),
                ("SeapowerUI.WindowHost","OpenNewWindow"),("SeapowerUI.WindowHost","CloseWindow"),("SeaPower.MissionManager","BeginAcceptedExit"),
                ("SeaPower.MissionManager","DoUnload"),("SeaPower.MissionManager","SceneManager_missionUnloaded"),("SeaPower.SceneCreator","AddWaypoints")})
                _=game.GetType(type,true)!.GetMethod(method,BindingFlags.DeclaredOnly|BindingFlags.Static|BindingFlags.Instance|BindingFlags.Public|BindingFlags.NonPublic)
                    ?? throw new MissingMethodException(type,method);
            phase="mission_area_constructor";_=new NativeMissionAreasReader(game);
            phase="surface_constructor";_=new NativeSurfaceNavigation(game,source,requireExplicitSelection:true);
            phase="point_engagement_constructor";_=new NativeSurfaceEngagement(game,source);
            phase="contact_engagement_constructor";_=new NativeSurfaceEngagement(game,new NativePlayerObservationSource(game,"guided-metadata-audit",allowSurfaceCommands:true,surfaceEngagementMode:NativeSurfaceEngagement.GuidedMode));
            phase="surface_salvo_constructor";_=new NativeSurfaceEngagement(game,new NativePlayerObservationSource(game,"salvo-metadata-audit",allowSurfaceCommands:true,surfaceEngagementMode:NativeSurfaceEngagement.SalvoMode));
            phase="platform_constructor";var platform=new NativePlayerObservationSource(game,"platform-metadata-audit",allowSurfaceCommands:true,surfaceEngagementMode:NativeSurfaceEngagement.PlatformMode,companionIdentity:new CompanionMatchIdentity());var engagement=new NativeSurfaceEngagement(game,platform,observeNativeEngagements:true);_=new NativePlatformControls(game,platform);
            phase="engagement_range_metadata";_=new NativeEngagementRange(game,platform,engagement);
            phase="platform_movement_constructor";_=new NativeSurfaceNavigation(game,platform,requireExplicitSelection:true);
            phase="battlefield_metadata";_=new NativeBattlefieldTelemetry(game,platform);_=new NativeCompanionOrders(game,platform);
            if(game.GetType("SeaPower.ObjectBase",true)!.GetProperty("IsDestroyed")?.GetSetMethod(true)==null)throw new MissingMethodException("native_destroyed_flag_setter");
            phase="aircraft_landing_metadata";_=new NativeLandingObservation(game,platform);
            phase="aircraft_takeoff_metadata";_=new NativeTakeoffObservation(game,platform);
            phase="air_operations_metadata";
            var approach=game.GetType("SeaPower.Approach",true)!;
            if(approach.GetMethod("onEnter",BindingFlags.DeclaredOnly|BindingFlags.Instance|BindingFlags.Public)==null)
                throw new MissingMethodException("Approach","onEnter");
            if(approach.GetField("_flightDeckTask",BindingFlags.DeclaredOnly|BindingFlags.Instance|BindingFlags.NonPublic)?.FieldType!=game.GetType("SeaPower.FlightDeckTask",true))
                throw new MissingFieldException("Approach","_flightDeckTask");
            foreach(var (type,method) in new[]{("GroundTaxiPhysics","OnFixedUpdate"),("EmbarkElevator","MoveToRidePosition")})
                _=game.GetType("SeaPower."+type,true)!.GetMethod(method,BindingFlags.DeclaredOnly|BindingFlags.Instance|BindingFlags.Public|BindingFlags.NonPublic, null,Type.EmptyTypes,null)
                    ?? throw new MissingMethodException(type,method);
            phase="opponent_metadata";
            var opposing=new NativePlayerObservationSource(game,"opponent-metadata-audit",allowSurfaceCommands:true,
                surfaceEngagementMode:NativeSurfaceEngagement.PlatformMode,companionIdentity:new CompanionMatchIdentity(),opposing:true);
            _=new NativeSurfaceNavigation(game,opposing,requireExplicitSelection:true);
            foreach(var (type,method) in new[]{("Trigger","TryActionTrigger"),("RichMissionMessages","FormatPopupMessageText"),
                 ("Taskforce","CheckAI"),("Taskforce","CheckAlertState"),("Taskforce","RaiseAlert"),("Taskforce","CancelAlert"),
                 ("UnitFormation","CheckAI"),("UnitFormation","CheckForRadarScan"),("UnitFormation","RaiseAlert"),
                 ("AI","HandleCarrierFunctions"),("AI","UpdateJammerPositioning"),("AI","CheckRetreatAfterWeaponsExpended"),
                 ("AI","KeepTowedArrayStreamed"),("AI","CheckForRaiseAlert"),("AI","CancelAlert"),
                 ("AI","UpdateAutoCruiseMissileTargets"),("AI","UpdateDefensiveMissileTargets"),("AI","UpdateTaskforceCuedMissileTargets"),
                 ("AI","FireSubmarineMissileVolley"),("AI","FireTaskforceCuedMissiles"),
                 ("Submarine","HoldCuedFiringConnection"),("Submarine","OnFixedUpdate"),("Vessel","OnFixedUpdate"),
                 ("StateMachine","getTransition"),("TorpedoWireController","get_CanControl"),
                 ("SensorUtils","CheckForLikelyHostile"),("Aircraft","get_CanUseAIStates"),("ObjectBase","get_AllowCombatSpeedControl")})
                _=game.GetType("SeaPower."+type,true)!.GetMethod(method,BindingFlags.DeclaredOnly|BindingFlags.Static|BindingFlags.Instance|BindingFlags.Public|BindingFlags.NonPublic)
                    ?? throw new MissingMethodException(type,method);
            var launch=game.GetType("SeaPower.FlightDeck",true)!.GetMethod("launchVehicle",BindingFlags.DeclaredOnly|BindingFlags.Instance|BindingFlags.Public|BindingFlags.NonPublic,
                null,new[]{game.GetType("SeaPower.Elevator",true)!,typeof(int),typeof(int),typeof(int),typeof(int),
                    game.GetType("SeaPower.UnitFormation",true)!.MakeByRefType(),typeof(bool),game.GetType("SeaPower.LaunchTaskParameters",true)!},null);
            if(launch?.ReturnType!=game.GetType("SeaPower.ObjectBase",true))throw new MissingMethodException("FlightDeck","launchVehicle");
            phase="resolved_reference_metadata";_=new NativeReferenceBook(game);
            phase="radio_identification_constructor";_=new NativeRadioIdentification(game,source);
            Console.WriteLine("native_metadata_bindings_ok; no_capture_tasks_or_unity_methods_invoked");return 0;
        }
        catch (Exception error)
        {Console.WriteLine("native_metadata_bindings_failed_phase="+phase+"; exception="+error.GetType().Name+"; not_a_native_runtime_result");
            if (error is MissingMemberException) Console.WriteLine(error.Message);
            return 1;}
        finally {AssemblyLoadContext.Default.Resolving-=Resolve;}
    }
}
