using System;
using System.Collections;
using HarmonyLib;
using SeaPower;
using SeapowerUI;
using SeapowerUI.ViewModels;
using UnityEngine;

namespace SeaPowerAi.PlayerBridge;

internal sealed class CompanionAutoExit
{
    private readonly Func<bool> enabled;
    private static CompanionAutoExit? current;
    private bool acceptingDebrief;
    private double nextCheck;

    internal CompanionAutoExit(Func<bool> enabled){this.enabled=enabled;}
    internal void Start(Harmony harmony)
    {
        current=this;
        harmony.Patch(AccessTools.DeclaredMethod(typeof(MissionManager),nameof(MissionManager.ExitToMainMenu)),
            prefix:new HarmonyMethod(typeof(CompanionAutoExit),nameof(BeforeDebrief)),postfix:new HarmonyMethod(typeof(CompanionAutoExit),nameof(AfterDebrief)));
        harmony.Patch(AccessTools.DeclaredMethod(typeof(LoadScreen),nameof(LoadScreen.ExecuteLoadScreen)),
            postfix:new HarmonyMethod(typeof(CompanionAutoExit),nameof(ReturnToMenu)));
    }
    internal void Stop()=>current=null;

    private static bool Scored(MissionManager mission)=>mission._missionStatus is MissionManager.MissionStatus.Victory or MissionManager.MissionStatus.Defeat;
    internal void Tick(double now)
    {
        if(now<nextCheck)return;
        nextCheck=now+1;
        // A victory trigger can leave play paused at the outro, or allow play to continue indefinitely.
        if(!enabled() || !SceneCreator.InstanceExists(false) || !SceneCreator.Instance.IsLoadingDone || !MissionManager.InstanceExists(false))return;
        var mission=MissionManager.Instance;
        // Let a running authored end timer open its own debrief.
        if(!mission.MissionEnded && Scored(mission) && (mission._endMissionTime<=0 || GameTime.IsPaused()))mission.ExitToMainMenu();
    }

    // The automatic debrief also covers timed endings scored only in the AAR. Opening a report
    // from the pause menu does not take this path. BeginAcceptedExit retires the link inside it.
    private static void BeforeDebrief(MissionManager __instance,out bool __state)=>__state=current?.enabled()==true && !__instance.MissionEnded;
    private static void AfterDebrief(MissionManager __instance,bool __state)
    {
        if(!__state || current is not {} owner || !__instance.MissionEnded || !MenuSystemViewModel.InstanceExists(false) ||
            MenuSystemViewModel.Instance.CurrentWindow is not MissionDebriefView {DataContext:MissionDebriefViewModel {BackEnabled:false} report})return;
        if(!Scored(__instance) && report.MissionResult is MissionDebriefViewModel.Result.Incomplete or MissionDebriefViewModel.Result.Draw)return;
        // Take the same return command as the player: this saves the scenario score and runs the normal unload.
        if(!report.ExitCommand.CanExecute(null))return;
        report.ExitCommand.Execute(null);
        if(!report.ConfirmExitVisible || !report.ConfirmExit.CanExecute(null))return;
        owner.acceptingDebrief=true;
        try{report.ConfirmExit.Execute(null);}finally{owner.acceptingDebrief=false;}
    }

    private static void ReturnToMenu(ref IEnumerator __result)
    {
        if(current is {acceptingDebrief:true})__result=QuitAfterReturn(__result);
    }
    private static IEnumerator QuitAfterReturn(IEnumerator nativeReturn)
    {
        yield return nativeReturn;
        Application.Quit();
    }
}
