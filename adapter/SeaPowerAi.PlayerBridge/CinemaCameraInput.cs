using System;
using HarmonyLib;
using SeaPower;
using UnityEngine;

namespace SeaPowerAi.PlayerBridge;

// Guard only the stock 3D camera writers. Map input, game orders, menu input and the director toggle stay live.
internal sealed class CinemaCameraInput
{
    private readonly Harmony hooks=new Harmony("studio.heyu.seapower.cinema.camera-input");
    private static CinemaCameraInput? owner;
    private bool installed;
    private readonly Action beforeReplay;
    private readonly Action<CameraManager> beforeCameraLateUpdate;
    private readonly CinemaLens lens;
    internal CinemaCameraInput(Action beforeReplay,CinemaLens lens,Action<CameraManager> beforeCameraLateUpdate){this.beforeReplay=beforeReplay;this.lens=lens;this.beforeCameraLateUpdate=beforeCameraLateUpdate;}
    [ThreadStatic] internal static bool DirectorWrite;
    private static bool AllowCameraWrite()=>owner==null||DirectorWrite;

    internal void Acquire(){
        if(!installed){try{
            Guard(typeof(RenderPosition),"switchToObject","switchToPivot","deselectObjectAndDetachCamera","detachFromPivot","detachCameraFromTarget","moveInDirection","set_FreeCamSpeedScale");
            Guard(typeof(CameraManager),"setCurrentMode","UpdateOpticalViewRequest","SetFollowCamSmoothRotation","ToggleFollowCamRotationLock","setFlybyCamPosition","zoomIn","zoomOut","panLeft","panRight","panUp","panDown","set_OverrideFOV","set_CameraFOV","resetCinematicCamPosition");
            Guard(typeof(CameraBase),"handleRotation","handleFOVZoomOverride");
            Guard(typeof(FollowCamera),"handleSecondaryRotation","handleSecondaryTranslation","handleCinematic");
            // Stock platform and impulse shake share this output, applied after camera tracking.
            hooks.Patch(AccessTools.DeclaredMethod(typeof(CameraShaker),"Update"),postfix:Patch(nameof(AfterShake)));
            // Replay snapshots the live lens/pose at the start of Enter and restores it on Exit.
            hooks.Patch(AccessTools.DeclaredMethod(AccessTools.TypeByName("SeaPower.RollingReplay.RollingReplayCamera"),"Enter"),prefix:Patch(nameof(BeforeReplay)));
            hooks.Patch(AccessTools.DeclaredMethod(typeof(CameraManager),"OnLateUpdate"),prefix:Patch(nameof(BeforeCameraLateUpdate)));
            // Native zoom also damps distance and applies FOV. Mask just its wheel input while it runs.
            foreach(var type in new[]{typeof(FollowCamera),typeof(FollowBehindCamera),typeof(FreeCamera),typeof(FlybyCamera)})
                hooks.Patch(AccessTools.DeclaredMethod(type,"handleZoom"),prefix:Patch(nameof(BeforeZoom)),postfix:Patch(nameof(AfterZoom)));
            installed=true;
        }catch{hooks.UnpatchSelf();throw;}}
        owner=this;
    }
    internal void Release(){if(ReferenceEquals(owner,this))owner=null;}
    internal void Stop(){Release();if(installed){installed=false;hooks.UnpatchSelf();}}
    private void Guard(Type type,params string[] methods){foreach(var name in methods)hooks.Patch(AccessTools.DeclaredMethod(type,name),prefix:Patch(nameof(AllowCameraWrite)));}
    private static HarmonyMethod Patch(string name)=>new HarmonyMethod(typeof(CinemaCameraInput),name);
    private static void BeforeReplay(){try{owner?.beforeReplay();}catch(Exception e) when(!(e is OutOfMemoryException)) {}}
    private static void BeforeCameraLateUpdate(CameraManager __instance)=>owner?.beforeCameraLateUpdate(__instance);
    private static void AfterShake(ref Vector3 __1,ref Vector3 __2){var gain=owner?.lens.ShakeGain??1f;if(gain<1){__1*=gain;__2*=gain;}}
    private static void BeforeZoom(CameraBase __instance,out bool __state){__state=!AllowCameraWrite()&&__instance.IsMouseInteractionPossible;if(__state)__instance.IsMouseInteractionPossible=false;}
    private static void AfterZoom(CameraBase __instance,bool __state){if(__state)__instance.IsMouseInteractionPossible=true;}
}
