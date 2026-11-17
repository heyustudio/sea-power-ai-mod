using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using BepInEx;
using SeaPowerAi.Adapter.Core;
using UnityEngine;

namespace SeaPowerAi.PlayerObserver;

/// <summary>Explicitly armed read-only capture smoke. No commands, native flags, model, networking or automatic deployment.</summary>
[BepInPlugin("studio.heyu.seapower.ai.player-observer","Sea Power AI player observer",PlayerCaptureJsonlWriter.PluginVersion)]
public sealed class PlayerObserverPlugin : BaseUnityPlugin
{
    private LatestPlayerCapture? mailbox;
    private readonly Stopwatch lifetime=new Stopwatch();
    private Thread? worker;
    private volatile NativePlayerObservationSource? source;
    private volatile bool stopping, workerFinished, failed;
    private double nextCapture, duration;
    private string output="";

    private void Awake()
    {
        output=Environment.GetEnvironmentVariable("SPAI_PLAYER_OBSERVER_OUTPUT") ?? "";
        if (Environment.GetEnvironmentVariable("SPAI_PLAYER_OBSERVER")!="yes" || !Path.IsPathRooted(output)) {enabled=false;return;}
        double requested;
        duration=double.TryParse(Environment.GetEnvironmentVariable("SPAI_PLAYER_OBSERVER_SECONDS"),NumberStyles.Float,CultureInfo.InvariantCulture,out requested) &&
            !double.IsNaN(requested) && !double.IsInfinity(requested) ? Math.Max(10,Math.Min(600,requested)) : 300;
        Assembly? game=null;
        foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies()) if (assembly.GetName().Name=="Seapower-Scripts") game=assembly;
        if (game==null) {enabled=false;return;}
        Assembly found=game;
        mailbox=new LatestPlayerCapture();
        lifetime.Start();
        worker=new Thread(()=>WriteLoop(found)) {IsBackground=true,Name="SeaPowerAi.PlayerObserver.Worker"};
        worker.Start();
    }
    private void Update()
    {
        if (stopping || workerFinished || failed) return;
        double now=lifetime.Elapsed.TotalSeconds;
        if (now>=duration) {Stop();return;}
        if (now<nextCapture) return;
        nextCapture=now+1; // One capture at most per wall second, even while paused/compressed.
        NativePlayerObservationSource? reader=source;
        if (reader==null) return;
        PlayerCapture capture=reader.Capture();
        mailbox!.Publish(capture);
        if (capture.State==CaptureState.Fault) {failed=true;mailbox.CloseAfterPending();}
    }
    // Unity invokes this on scene load. No file/network work, and no raw scene data leaves the thread.
    private void OnLevelWasLoaded(int _)
    {
        NativePlayerObservationSource? reader=source;
        if (!stopping && reader!=null) mailbox!.Publish(reader.Invalidate());
    }
    private void Stop()
    {
        if (stopping) return;
        stopping=true;
        NativePlayerObservationSource? reader=source;
        if (reader!=null) mailbox!.Publish(reader.Invalidate());
        mailbox?.CloseAfterPending();
    }
    private void OnDestroy() {Stop();}
    private static string Fingerprint(string path)
    {
        using (var stream=File.OpenRead(path)) using (var sha=SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
    }
    private void WriteLoop(Assembly game)
    {
        try
        {
            // Both file hashing and all metadata discovery happen here, never in Update/Awake.
            string hash=Fingerprint(game.Location),mvid=game.ManifestModule.ModuleVersionId.ToString("D");
            using (var stream=new FileStream(output,FileMode.CreateNew,FileAccess.Write,FileShare.Read))
            using (var writer=new PlayerCaptureJsonlWriter(stream,hash,mvid,CaptureProvenance.Native))
            {
                if (hash!=NativePlayerObservationSource.SupportedAssemblySha256 || mvid!=NativePlayerObservationSource.SupportedModuleVersionId)
                {writer.Complete(ObserverStopReason.UnsupportedAssembly);failed=true;return;}
                NativePlayerObservationSource reader;
                try {reader=new NativePlayerObservationSource(game,Guid.NewGuid().ToString("N"));}
                catch (Exception) {writer.Complete(ObserverStopReason.BindingFailed);failed=true;return;}
                source=reader;
                try
                {
                    PlayerCapture? capture;
                    while ((capture=mailbox!.Take())!=null) if (!writer.Write(capture)) {failed=true;break;}
                    writer.Complete();
                }
                catch (Exception) {writer.Complete(ObserverStopReason.WorkerFault);failed=true;}
            }
        }
        catch (Exception) {failed=true;} // No native messages, paths or private state in Unity logs.
        finally {source=null;workerFinished=true;mailbox!.Dispose();}
    }
}
