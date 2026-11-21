using System;
using System.Collections.Generic;
using System.Reflection;
using HarmonyLib;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.PlayerBridge;

/// <summary>Capture released scenario popups and confirmed engine weapon events on the game thread.</summary>
internal sealed class NativeBattlefieldHooks
{
    private const string PatchId="SeaPowerAi.PlayerBridge.Battlefield";
    private static NativeBattlefieldHooks? active;
    private readonly Harmony harmony=new Harmony(PatchId);
    private readonly NativeBattlefieldTelemetry? telemetry;
    private readonly NativeSurfaceNavigation navigation;
    private readonly NativeLandingObservation? landings;
    private readonly NativeTakeoffObservation? takeoffs;
    private readonly bool dismiss;
    private readonly NativeMissionPopup popup;
    private readonly MethodInfo launch,hit,intercept,destruction,samed,ciwsed,failure,sonobuoyDeployment,waypointFinish;
    private readonly Queue<object> popupsToDismiss=new Queue<object>();
    private readonly Queue<MissionReport> published=new Queue<MissionReport>();

    public NativeBattlefieldHooks(Assembly game,NativeBattlefieldTelemetry? telemetry,NativeSurfaceNavigation navigation,bool dismiss,NativeLandingObservation? landings=null,NativeTakeoffObservation? takeoffs=null)
    {
        this.telemetry=telemetry;this.navigation=navigation;this.dismiss=dismiss;this.landings=landings;this.takeoffs=takeoffs;
        Type reports=game.GetType("SeaPower.TaskforceWeaponReportExtensions",true)!;
        launch=Require(reports,"RecordWeaponLaunch");hit=Require(reports,"RecordWeaponHitUnit");
        samed=Require(reports,"RecordWeaponSamed");ciwsed=Require(reports,"RecordWeaponCiwsed");failure=Require(reports,"RecordWeaponFailure");
        intercept=Require(game.GetType("SeaPower.Blastzone",true)!,"OnHitWeapon");
        destruction=Require(game.GetType("SeaPower.ObjectBase",true)!,"destroyObject");
        sonobuoyDeployment=Require(game.GetType("SeaPower.Bomb",true)!,"DeploySonobuoy");
        waypointFinish=Require(game.GetType("SeaPower.GoToWaypointTask",true)!,"OnFinished");
        popup=new NativeMissionPopup(game);
    }
    private static MethodInfo Require(Type type,string name)=>type.GetMethod(name,BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance|BindingFlags.Static)
        ?? throw new MissingMethodException(type.FullName,name);
    private void Hook(MethodInfo method,string callback,bool before=false)
    {
        var patch=new HarmonyMethod(typeof(NativeBattlefieldHooks).GetMethod(callback,BindingFlags.Static|BindingFlags.NonPublic));
        if (before) harmony.Patch(method,prefix:patch);else harmony.Patch(method,postfix:patch);
    }
    public void Start()
    {
        if (ReferenceEquals(active,this)) return;
        active=this;
        if (telemetry!=null)
        {
            Hook(launch,nameof(OnLaunch));Hook(hit,nameof(OnHit));
            // Harmony shares __state only between prefix/postfix on the same declaring type.
            Hook(intercept,nameof(BeforeIntercept),true);Hook(intercept,nameof(OnIntercept));
            Hook(destruction,nameof(OnDestruction),true);
            Hook(samed,nameof(OnOwnIntercepted));Hook(ciwsed,nameof(OnOwnIntercepted));Hook(failure,nameof(OnWeaponFailure));
            Hook(sonobuoyDeployment,nameof(BeforeSonobuoyDeployment),true);Hook(sonobuoyDeployment,nameof(OnSonobuoyDeployment));
            Hook(waypointFinish,nameof(BeforeWaypointFinish),true);
            if(landings!=null)foreach(var exit in landings.Exits){Hook(exit,nameof(BeforeLandingExit),true);Hook(exit,nameof(AfterLandingExit));}
            if(takeoffs!=null)foreach(var exit in takeoffs.Exits){Hook(exit,nameof(BeforeTakeoffExit),true);Hook(exit,nameof(AfterTakeoffExit));}
        }
        Hook(popup.Factory,nameof(OnPopup));
    }
    public void Stop()
    {
        if (!ReferenceEquals(active,this)) return;
        active=null;harmony.UnpatchSelf();popupsToDismiss.Clear();
    }
    public void Capture(ObservationEnvelope row)
    {
        telemetry?.Capture(row);
        if (published.Count>0)
        {
            var reports=new List<MissionReport>(row.MissionReports ?? Array.Empty<MissionReport>());reports.AddRange(published);
            row.MissionReports=reports.ToArray();
        }
        // The game has opened these popups by now. Invoke their primary action rather
        // than changing the clock or injecting input into whichever window has focus.
        while (popupsToDismiss.Count>0)
            try {popup.Acknowledge(popupsToDismiss.Dequeue());}catch (TargetInvocationException) { }
    }
    private static void Try(Action<NativeBattlefieldHooks> record,bool battlefieldEvent=true)
    {
        if (active==null) return;
        try {record(active);}
        catch (Exception error) when (!(error is OutOfMemoryException))
        {if (battlefieldEvent) active?.telemetry?.NoteEventHookFault();}
    }
    private static void OnLaunch(object __0,object __1)=>Try(h=>h.telemetry?.RecordLaunch(__0,__1));
    private static void OnHit(object __0,object __1,object __2)=>Try(h=>h.telemetry?.RecordHit(__0,__1,__2));
    private static void BeforeIntercept(object __0,out bool __state)
    {
        bool alreadyReported=true;
        Try(h=>alreadyReported=h.telemetry!.DestructionReported(__0));
        __state=alreadyReported;
    }
    private static void OnIntercept(object __instance,object __0,bool __state)
    {if (!__state) Try(h=>h.telemetry?.RecordIntercept(__instance,__0));}
    private static void OnOwnIntercepted(object __0,object __1)=>Try(h=>h.telemetry?.RecordOwnedWeaponOutcome("own_weapon_intercepted",__0,__1));
    private static void OnWeaponFailure(object __0,object __1)=>Try(h=>h.telemetry?.RecordOwnedWeaponOutcome("own_weapon_failed",__0,__1));
    private static void BeforeSonobuoyDeployment(object __instance,out bool __state)
    {
        bool alreadyDeployed=true;
        Try(h=>alreadyDeployed=h.telemetry!.SonobuoyDeployed(__instance));
        __state=alreadyDeployed;
    }
    private static void OnSonobuoyDeployment(object __instance,bool __state)
    {if (!__state) Try(h=>h.telemetry?.RecordSonobuoyDeployment(__instance));}
    private static void BeforeWaypointFinish(object __instance)=>Try(h=>h.telemetry?.RecordWaypointFinish(__instance,h.navigation));
    private static void BeforeLandingExit(object __instance,out string? __state)
    {
        string? actor=null;Try(h=>actor=h.landings?.FinishedOwnedActor(__instance));__state=actor;
    }
    private static void AfterLandingExit(string? __state){if(__state!=null)Try(h=>h.telemetry?.RecordAircraftLanded(__state));}
    private static void BeforeTakeoffExit(object __instance,out NativeTakeoffObservation.Start? __state)
    {
        NativeTakeoffObservation.Start? start=null;Try(h=>start=h.takeoffs?.Before(__instance));__state=start;
    }
    private static void AfterTakeoffExit(NativeTakeoffObservation.Start? __state)
    {if(__state!=null)Try(h=>{if(h.takeoffs?.After(__state) is { } e)h.telemetry?.RecordAircraftTakeoff(e.Actor,e.Deck);});}
    private static void OnDestruction(object __instance,object __2)=>Try(h=>{
        if (__2.ToString()=="Destroyed") h.telemetry?.RecordDestruction(__instance);
    });
    private static void OnPopup(object __0,object __result)=>Try(h=>{
        var report=h.popup.ReadReport(__0);
        if (report==null) return;
        if (h.published.Count==8) h.published.Dequeue();
        h.published.Enqueue(report);
        if (h.dismiss && __result!=null && h.popupsToDismiss.Count<8) h.popupsToDismiss.Enqueue(__result);
    },battlefieldEvent:false);
}
