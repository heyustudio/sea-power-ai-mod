using System;
using HarmonyLib;
using SeaPower;
using SeapowerUI;
using SeapowerUI.ViewModels;
using UnityEngine;

namespace SeaPowerAi.PlayerBridge;

// Guard only the stock 3D camera writers. Map input, game orders, menu input and the director toggle stay live.
internal sealed class CinemaCameraInput
{
    private readonly Harmony hooks=new Harmony("studio.heyu.seapower.cinema.camera-input");
    private static CinemaCameraInput? owner;
    [ThreadStatic] private static CinemaCameraInput? selectionObserver;
    private bool installed;
    private readonly Action beforeReplay;
    private readonly Action selection;
    private readonly Func<bool> finishFlyby;
    private readonly CinemaLens lens;
    internal CinemaCameraInput(Action beforeReplay,Action selection,CinemaLens lens,Func<bool> finishFlyby){this.beforeReplay=beforeReplay;this.selection=selection;this.lens=lens;this.finishFlyby=finishFlyby;}
    [ThreadStatic] internal static bool DirectorWrite;
    private static bool AllowCameraWrite()=>owner==null||DirectorWrite;

    internal void Acquire(){Install();owner=this;}
    internal void WatchSelection(bool watch){
        if(watch){Install();selectionObserver=this;}
        else if(ReferenceEquals(selectionObserver,this))selectionObserver=null;
    }
    private void Install(){
        if(!installed){try{
            Guard(typeof(RenderPosition),"switchToPivot","deselectObjectAndDetachCamera","detachFromPivot","detachCameraFromTarget","moveInDirection","set_FreeCamSpeedScale");
            Guard(typeof(CameraManager),"UpdateOpticalViewRequest","SetFollowCamSmoothRotation","ToggleFollowCamRotationLock","setFlybyCamPosition","zoomIn","zoomOut","panLeft","panRight","panUp","panDown","set_OverrideFOV","set_CameraFOV","resetCinematicCamPosition");
            hooks.Patch(AccessTools.DeclaredMethod(typeof(RenderPosition),"switchToObject"),prefix:Patch(nameof(BeforeUnitSwitch)));
            hooks.Patch(AccessTools.DeclaredMethod(typeof(CameraManager),"setCurrentMode"),prefix:Patch(nameof(BeforeModeSwitch)));
            hooks.Patch(AccessTools.DeclaredMethod(typeof(FlybyCamera),"setInitialPositionAndRotation"),prefix:Patch(nameof(BeforeFlybyPlacement)));
            // Map-only contacts and reselecting a map symbol need not call switchToObject.
            foreach(var type in new[]{typeof(MapUnitViewModel),typeof(MapFormationViewModel)})
                hooks.Patch(AccessTools.DeclaredPropertySetter(type,"Selected"),prefix:Patch(nameof(BeforeMapSelection)));
            hooks.Patch(AccessTools.DeclaredMethod(typeof(EngagementTrackViewModel),"SelectTrack"),prefix:Patch(nameof(BeforeMapSelection)));
            Guard(typeof(CameraBase),"handleRotation","handleFOVZoomOverride");
            Guard(typeof(FollowCamera),"handleSecondaryRotation","handleSecondaryTranslation","handleCinematic");
            // Stock platform and impulse shake share this output, applied after camera tracking.
            hooks.Patch(AccessTools.DeclaredMethod(typeof(CameraShaker),"Update"),postfix:Patch(nameof(AfterShake)));
            // Replay snapshots the live lens/pose at the start of Enter and restores it on Exit.
            hooks.Patch(AccessTools.DeclaredMethod(AccessTools.TypeByName("SeaPower.RollingReplay.RollingReplayCamera"),"Enter"),prefix:Patch(nameof(BeforeReplay)));
            // Native zoom also damps distance and applies FOV. Mask just its wheel input while it runs.
            foreach(var type in new[]{typeof(FollowCamera),typeof(FollowBehindCamera),typeof(FreeCamera),typeof(FlybyCamera)})
                hooks.Patch(AccessTools.DeclaredMethod(type,"handleZoom"),prefix:Patch(nameof(BeforeZoom)),postfix:Patch(nameof(AfterZoom)));
            installed=true;
        }catch{hooks.UnpatchSelf();throw;}}
    }
    internal void Release(){if(ReferenceEquals(owner,this))owner=null;}
    internal void Stop(){Release();WatchSelection(false);if(installed){installed=false;hooks.UnpatchSelf();}}
    private void Guard(Type type,params string[] methods){foreach(var name in methods)hooks.Patch(AccessTools.DeclaredMethod(type,name),prefix:Patch(nameof(AllowCameraWrite)));}
    private static HarmonyMethod Patch(string name)=>new HarmonyMethod(typeof(CinemaCameraInput),name);
    private static void BeforeMapSelection(){if(selectionObserver is {} observer&&Globals._mainGameViewModel?.RollingReplayActive==false)observer.selection();}
    private static bool BeforeUnitSwitch(ObjectBase __0,ref bool __1){if(selectionObserver!=null&&__0!=null)BeforeMapSelection();
        if(owner!=null&&DirectorWrite)__1=false; // The map selection path otherwise requests an interpolated pivot move.
        return AllowCameraWrite();}
    private static bool BeforeFlybyPlacement()=>DirectorWrite||owner==null||!owner.finishFlyby();
    private static bool BeforeModeSwitch(CameraManager __instance,CameraManager.Mode __0,bool __1,bool __2){
        // Stock Follow / FollowBehind shortcuts can cycle to a different unit on mode entry.
        if(owner!=null&&selectionObserver!=null&&!DirectorWrite&&!__1&&(__2||__instance.CurrentMode!=__0)&&
            (__0==CameraManager.Mode.Follow||__0==CameraManager.Mode.FollowBehind))BeforeMapSelection();
        return AllowCameraWrite();
    }
    private static void BeforeReplay(){try{owner?.beforeReplay();}catch(Exception e) when(!(e is OutOfMemoryException)) {}}
    private static void AfterShake(ref Vector3 __1,ref Vector3 __2){var gain=owner?.lens.ShakeGain??1f;if(gain<1){__1*=gain;__2*=gain;}}
    private static void BeforeZoom(CameraBase __instance,out bool __state){__state=!AllowCameraWrite()&&__instance.IsMouseInteractionPossible;if(__state)__instance.IsMouseInteractionPossible=false;}
    private static void AfterZoom(CameraBase __instance,bool __state){if(__state)__instance.IsMouseInteractionPossible=true;}
}
