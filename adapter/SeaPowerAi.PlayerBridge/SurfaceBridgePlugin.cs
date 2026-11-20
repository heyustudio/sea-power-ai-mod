using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using BepInEx;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.PlayerBridge;

/// <summary>Separately armed independent-surface bridge. No model, auto install/load/exit, AI gates or speed commands.</summary>
[BepInPlugin("studio.heyu.seapower.ai.surface-bridge","Sea Power AI surface bridge","0.8.2")]
public sealed class SurfaceBridgePlugin : BaseUnityPlugin
{
    private readonly Stopwatch lifetime=new Stopwatch();
    private readonly ManualResetEvent mainStopped=new ManualResetEvent(false);
    private LatestPlayerCapture? mailbox;
    private volatile NativePlayerObservationSource? source;
    private volatile NativeSurfaceNavigation? navigation;
    private volatile NativeSurfaceEngagement? engagement;
    private volatile NativeRadioIdentification? radio;
    private volatile NativePlatformControls? controls;
    private volatile NativeBattlefieldHooks? hooks;
    private volatile SurfaceCommandBroker? broker;
    private volatile bool failed,stopRequested,workerFinished,stopping;
    private bool selected,mailboxCompleted;
    private int mailboxDisposed;
    private int commandActors=1;
    private int maximumSimulationRate=1;
    private long selectedScene;
    private const int CommandTickMilliseconds=250;
    private double nextTick,nextCommandTick,nextDrain,duration;
    private PlayerCapture? stopCapture;
    private string stopFile="";
    private string? engagementMode;
    private string? actorName;
    private bool radioEnabled,ownedPlatform;

    private void Awake()
    {
        string backend=Environment.GetEnvironmentVariable("SPAI_SURFACE_COMMANDS") ?? "";
        ownedPlatform=backend==NativeSurfaceNavigation.OwnedPlatformBackendCode;
        if ((!ownedPlatform && backend!=NativeSurfaceNavigation.BackendCode && backend!=NativeSurfaceNavigation.GroupBackendCode) ||
            Environment.GetEnvironmentVariable("SPAI_SURFACE_COMMAND_CONSENT")!="yes" || Environment.GetEnvironmentVariable("SPAI_PLAYER_OBSERVER")=="yes")
        {enabled=false;return;}
        commandActors=backend==NativeSurfaceNavigation.GroupBackendCode ? 2 : 1;
        actorName=Environment.GetEnvironmentVariable("SPAI_SURFACE_ACTOR_NAME");
        if (actorName!=null && (ownedPlatform || commandActors!=1 || !ContractValidation.DisplayText(actorName))) {enabled=false;return;}
        string radioMode=Environment.GetEnvironmentVariable("SPAI_SURFACE_RADIO_IDENTIFICATION") ?? "";
        if (radioMode.Length>0)
        {
            if (commandActors!=1 || radioMode!=NativeRadioIdentification.Mode || Environment.GetEnvironmentVariable("SPAI_SURFACE_RADIO_CONSENT")!="yes") {enabled=false;return;}
            radioEnabled=true;
        }
        string pointMode=Environment.GetEnvironmentVariable("SPAI_SURFACE_ENGAGEMENTS") ?? "";
        if (pointMode.Length>0)
        {
            if ((ownedPlatform!=(pointMode==NativeSurfaceEngagement.PlatformMode)) || commandActors!=1 || Environment.GetEnvironmentVariable("SPAI_SURFACE_ENGAGEMENT_CONSENT")!="yes" ||
                !NativeSurfaceEngagement.SupportsMode(pointMode)) {enabled=false;return;}
            engagementMode=pointMode;
        }
        if (ownedPlatform && engagementMode==null) {enabled=false;return;}
        string? configuredRate=Environment.GetEnvironmentVariable("SPAI_SURFACE_MAX_SIMULATION_RATE");
        if (configuredRate!=null && (!int.TryParse(configuredRate,NumberStyles.None,CultureInfo.InvariantCulture,out maximumSimulationRate) ||
            (maximumSimulationRate!=1 && maximumSimulationRate!=2 && maximumSimulationRate!=5 && maximumSimulationRate!=10))) {enabled=false;return;}
        stopFile=Environment.GetEnvironmentVariable("SPAI_SURFACE_STOP_FILE") ?? "";
        if (!Path.IsPathRooted(stopFile)) {enabled=false;return;}
        string? watchdog=Environment.GetEnvironmentVariable("SPAI_SURFACE_SECONDS");
        double requested;
        duration=watchdog=="off" ? double.PositiveInfinity :
            double.TryParse(watchdog,NumberStyles.Float,CultureInfo.InvariantCulture,out requested) &&
            !double.IsNaN(requested) && !double.IsInfinity(requested) ? Math.Max(10,requested) : 3600;
        Assembly? game=null;
        foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies()) if (assembly.GetName().Name=="Seapower-Scripts") game=assembly;
        if (game==null) {enabled=false;return;}
        mailbox=new LatestPlayerCapture();lifetime.Start();Assembly found=game;
        new Thread(()=>Run(found)) {IsBackground=true,Name="SeaPowerAi.SurfaceBridge.Worker"}.Start();
    }
    private void Update()
    {
        if (workerFinished && !stopping) failed=true;
        if (workerFinished && mailboxCompleted) return;
        double now=lifetime.Elapsed.TotalSeconds;
        if (failed || stopRequested || now>=duration) StopMain();
        if (stopping) {DrainStopping();return;}
        bool captureDue=now>=nextTick,commandDue=selected && now>=nextCommandTick;
        if (!captureDue && !commandDue) return;
        var reader=source;var executor=navigation;var commands=broker;
        if (reader==null || executor==null || commands==null) return;
        try
        {
            if (commandDue)
            {
                double rate=reader.CurrentSimulationRate;
                nextCommandTick=now+(rate==0 ? 1 : CommandTickMilliseconds/1000.0);
                if (SurfaceCommandBroker.AllowsCommandRate(rate,maximumSimulationRate)) commands.ApplyNext(lifetime.ElapsedMilliseconds);
            }
            if (!captureDue) return;
            nextTick=now+1; // Keep native polling and full observations at 1 Hz.
            hooks?.Start();
            if (selected) commands.PollNative();
            var capture=reader.Capture(lifetime.ElapsedMilliseconds);
            if (capture.State==CaptureState.Snapshot)
            {
                if (!selected)
                {
                    // Platform mode admits current owned units by capability, not a frozen roster.
                    // Legacy navigation still requires the exact configured independent actor(s).
                    var companion=controls?.Companion;
                    bool armed=ownedPlatform ? executor.TrySelectOwnedPlatform(capture.Observation!,companion!.CanBootstrap) :
                        executor.TrySelectFromObservation(capture.Observation!,commandActors,actorName,out _);
                    if (armed)
                    {selected=true;selectedScene=capture.SceneGeneration;}
                    mailbox!.Publish(PlayerCapture.AwaitingCommandActor(capture.SceneGeneration));
                    return; // Publish only the subsequently rebuilt immutable command profile.
                }
                if (capture.SceneGeneration!=selectedScene) {StopMain();DrainStopping();return;}
                controls?.ProjectCapabilities(capture.Observation!);
                executor.ProjectCapabilities(capture.Observation!);
                engagement?.ProjectCapabilities(capture.Observation!);
                radio?.ProjectCapabilities(capture.Observation!);
                hooks?.Capture(capture.Observation!);
                controls?.Companion?.Project(capture.Observation!);
                mailbox!.Publish(capture);
            }
            else if (selected || capture.State==CaptureState.Fault) {StopMain();DrainStopping();}
            else mailbox!.Publish(capture);
        }
        catch (Exception exception) when (!(exception is OutOfMemoryException)) {failed=true;StopMain();DrainStopping();}
    }
    private void StopMain()
    {
        if (stopping) return;stopping=true;
        hooks?.Stop();
        try {broker?.TryStop(out _);}
        catch (Exception exception) when (!(exception is OutOfMemoryException)) {failed=true;}
        try {stopCapture=source?.Invalidate();}
        catch (Exception exception) when (!(exception is OutOfMemoryException)) {failed=true;}
    }
    private void DrainStopping(bool force=false)
    {
        if (mailboxCompleted) return;
        if (!force && lifetime.Elapsed.TotalSeconds<nextDrain) return;
        nextDrain=lifetime.Elapsed.TotalSeconds+.25;
        try
        {
            var commands=broker;
            if (commands!=null)
            {
                if (failed) commands.DiscardUnappliedAfterTransportFailure();
                else for (int i=0;i<8 && commands.ApplyNext(lifetime.ElapsedMilliseconds);i++) { }
            }
            // Wake the worker to flush bounded outcomes while the main thread drains rejected
            // pending applications. No disk probe, network or joining happens here.
            if (stopCapture!=null) mailbox!.Publish(stopCapture);
            if (commands==null || !commands.HasPendingApplications)
                {mailboxCompleted=true;mailbox?.CloseAfterPending();mainStopped.Set();DisposeCompletedMailbox();}
        }
        catch (Exception exception) when (!(exception is OutOfMemoryException))
        {failed=true;mailboxCompleted=true;mailbox?.CloseAfterPending();mainStopped.Set();DisposeCompletedMailbox();}
    }
    private void DisposeCompletedMailbox()
    {if (workerFinished && mainStopped.WaitOne(0) && Interlocked.Exchange(ref mailboxDisposed,1)==0) mailbox?.Dispose();}
    private void OnDestroy() {if (!stopping) failed=true;StopMain();DrainStopping(force:true);}
    private void Run(Assembly game)
    {
        SurfaceBridgePublisher? publisher=null;
        string phase="private_bootstrap";
        try
        {
            Logger.LogInfo("surface_bridge_worker_started"); // Bounded worker-only diagnostics; no secrets/payloads/native messages.
            string portText=Environment.GetEnvironmentVariable("SPAI_SURFACE_PORT") ?? "";
            string secret=Environment.GetEnvironmentVariable("SPAI_SURFACE_KEY") ?? "";
            Environment.SetEnvironmentVariable("SPAI_SURFACE_KEY",null);
            phase="assembly_fingerprint";
            string hash;
            using (var stream=File.OpenRead(game.Location)) using (var sha=SHA256.Create())
                hash=BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
            if (hash!=NativePlayerObservationSource.SupportedAssemblySha256 || game.ManifestModule.ModuleVersionId.ToString("D")!=NativePlayerObservationSource.SupportedModuleVersionId)
                throw new InvalidDataException("unsupported_surface_assembly");
            int port;
            if (!int.TryParse(portText,NumberStyles.None,CultureInfo.InvariantCulture,out port) || port<1 || port>65535 || secret.Length>64)
                throw new InvalidDataException("invalid_surface_bootstrap");
            phase="source_metadata";
            bool objectives=Environment.GetEnvironmentVariable("SPAI_SURFACE_OBJECTIVES")==PlayerMissionObjectivesReader.CapabilityCode;
            bool briefing=Environment.GetEnvironmentVariable("SPAI_SURFACE_MISSION_BRIEFING")==NativeMissionBriefingReader.CapabilityCode;
            var reader=new NativePlayerObservationSource(game,Guid.NewGuid().ToString("N"),allowSurfaceCommands:true,capturePlayerObjectives:objectives,captureMissionBriefing:briefing,surfaceEngagementMode:engagementMode,enableRadioIdentification:radioEnabled);
            phase="surface_metadata";
            var executor=new NativeSurfaceNavigation(game,reader,requireExplicitSelection:true);
            var pointExecutor=engagementMode==null ? null : new NativeSurfaceEngagement(game,reader);
            var radioExecutor=radioEnabled ? new NativeRadioIdentification(game,reader) : null;
            var platformExecutor=engagementMode==NativeSurfaceEngagement.PlatformMode ? new NativePlatformControls(game,reader) : null;
            if (platformExecutor!=null) platformExecutor.Companion=new NativeCompanionOrders(game,reader);
            var battlefield=platformExecutor==null ? null : new NativeBattlefieldTelemetry(game,reader);
            var battlefieldHooks=briefing || battlefield!=null ? new NativeBattlefieldHooks(game,battlefield,
                Environment.GetEnvironmentVariable("SPAI_SURFACE_DISMISS_MISSION_POPUPS")=="yes") : null;
            var commands=new SurfaceCommandBroker(executor,pointExecutor,radioExecutor,platformExecutor);
            phase="authenticated_transport_start";
            byte[] key=Convert.FromBase64String(secret);
            try {publisher=new SurfaceBridgePublisher(port,key,commands,()=>lifetime.ElapsedMilliseconds);}
            finally {Array.Clear(key,0,key.Length);}
            secret="";
            if (stopping) return;
            broker=commands;navigation=executor;engagement=pointExecutor;radio=radioExecutor;controls=platformExecutor;hooks=battlefieldHooks;source=reader;
            phase="capture_transport";
            while (mailbox!.Take(out var capture,CommandTickMilliseconds))
            {
                if (capture==null) {publisher.Pump();continue;}
                publisher.Publish(capture);
                if (File.Exists(stopFile)) stopRequested=true; // Worker-owned host stop signal.
            }
            phase="terminal_drain";publisher.Complete();
        }
        catch (Exception exception) when (!(exception is OutOfMemoryException))
        {
            string category=exception is MissingMemberException ? "binding_member" : exception is IOException ? "transport_or_file" : "worker_fault";
            Logger.LogWarning("surface_bridge_worker_failed_phase="+phase+";category="+category);
            failed=true;
            mainStopped.WaitOne(5000); // Unity handles exact cleanup; never execute native work here.
        }
        finally
        {
            // Retain main-thread state if Unity has not acknowledged stop yet. A slow main
            // thread must still be able to clean accepted work after this worker exits.
            publisher?.Dispose();
            workerFinished=true;DisposeCompletedMailbox();
        }
    }
}
