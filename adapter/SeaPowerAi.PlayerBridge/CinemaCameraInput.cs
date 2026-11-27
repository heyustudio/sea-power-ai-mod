using System;
using System.Collections.Generic;
using System.Reflection;
using System.Reflection.Emit;
using HarmonyLib;
using SeaPower;
using SeapowerUI;
using SeapowerUI.ViewModels;
using UniRx;
using UnityEngine;

namespace SeaPowerAi.PlayerBridge;

// Guard only the stock 3D camera writers. Map input, game orders, menu input and the director toggle stay live.
internal sealed class CinemaCameraInput
{
    private readonly Harmony hooks=new Harmony("studio.heyu.seapower.cinema.camera-input");
    private static CinemaCameraInput? owner;
    private bool installed;
    private readonly Action beforeReplay;
    private readonly Func<bool> finishFlyby;
    private readonly CinemaLens lens;
    internal CinemaCameraInput(Action beforeReplay,CinemaLens lens,Func<bool> finishFlyby){this.beforeReplay=beforeReplay;this.lens=lens;this.finishFlyby=finishFlyby;}
    [ThreadStatic] internal static bool DirectorWrite;
    private static bool AllowCameraWrite()=>owner==null||DirectorWrite;

    internal void Acquire(){Install();owner=this;}
    private void Install(){
        if(!installed){try{
            Guard(typeof(RenderPosition),"switchToPivot","deselectObjectAndDetachCamera","detachFromPivot","detachCameraFromTarget","moveInDirection","set_FreeCamSpeedScale");
            Guard(typeof(CameraManager),"setCurrentMode","UpdateOpticalViewRequest","SetFollowCamSmoothRotation","ToggleFollowCamRotationLock","set_RequestSecondaryReset","setFlybyCamPosition","zoomIn","zoomOut","panLeft","panRight","panUp","panDown","set_OverrideFOV","set_CameraFOV");
            Guard(typeof(CameraManager),"SetCinematicEnabled","toggleCinematicCamEnabled","disableCinematicCam","resetCinematicCamPosition",
                "toggleCinematicLRRotation","toggleCinematicLRRotationDirection","toggleCinematicUDRotation","toggleCinematicUDRotationDirection",
                "toggleCinematicTranslationFwd","toggleCinematicTranslationFwdDirection","toggleCinematicSineRotation");
            hooks.Patch(AccessTools.DeclaredMethod(typeof(RenderPosition),"switchToObject"),prefix:Patch(nameof(AllowCameraWrite)),transpiler:Patch(nameof(SeparateActiveObject)));
            hooks.Patch(AccessTools.DeclaredMethod(typeof(FlybyCamera),"setInitialPositionAndRotation"),prefix:Patch(nameof(BeforeFlybyPlacement)));
            SeparateSelection();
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
    internal void Stop(){Release();if(installed){installed=false;hooks.UnpatchSelf();}}
    private void Guard(Type type,params string[] methods){foreach(var name in methods)hooks.Patch(AccessTools.DeclaredMethod(type,name),prefix:Patch(nameof(AllowCameraWrite)));}
    private static HarmonyMethod Patch(string name)=>new HarmonyMethod(typeof(CinemaCameraInput),name);
    private static bool BeforeFlybyPlacement()=>DirectorWrite||owner==null||!owner.finishFlyby();
    private static void BeforeReplay(){try{owner?.beforeReplay();}catch(Exception e) when(!(e is OutOfMemoryException)) {}}
    private static void AfterShake(ref Vector3 __1,ref Vector3 __2){var gain=owner?.lens.ShakeGain??1f;if(gain<1){__1*=gain;__2*=gain;}}
    private static void BeforeZoom(CameraBase __instance,out bool __state){__state=!AllowCameraWrite()&&__instance.IsMouseInteractionPossible;if(__state)__instance.IsMouseInteractionPossible=false;}
    private static void AfterZoom(CameraBase __instance,bool __state){if(__state)__instance.IsMouseInteractionPossible=true;}

    private void SeparateSelection(){
        // Stock merges DisplayedObject into the map's selection. While directing, keep the
        // native pivot subject in its backing field and leave the UI stream to the player.
        hooks.Patch(AccessTools.DeclaredPropertyGetter(typeof(RenderPosition),"SelectedObject"),prefix:Patch(nameof(ReadCameraSubject)));
        hooks.Patch(AccessTools.DeclaredPropertySetter(typeof(RenderPosition),"SelectedObject"),transpiler:Patch(nameof(SeparateDisplayedObject)));
        hooks.Patch(AccessTools.DeclaredMethod(typeof(RenderPosition),"OnUpdate"),transpiler:Patch(nameof(SeparateDisplayedObject)));

        // These stock actions also read the camera directly. Route those reads to the
        // current player selection so a shot cannot become the target of an order.
        RoutePlayerSelection(typeof(InputHandler),"OnUpdate","handleMouseInputs","handleVesselInputs","handleAircraftInputs","handleHelicopterInputs");
        RoutePlayerSelection(typeof(MapUnitViewModel),"GetContextMenuItems","CommunicationResult");
        RoutePlayerSelection(typeof(SceneMapViewModel),"EnterPatrolZoneDrawingMode","Update");
        RoutePlayerSelection(typeof(MissionEditorGameplayAnchorItem),"<get_ReturnSelectedAircraftCommand>b__46_0");
        RoutePlayerSelection(typeof(ObjectSensorViewModel),"ToggleAirSearchRadars","ToggleSurfaceSearchRadars");
    }
    private void RoutePlayerSelection(Type type,params string[] methods){foreach(var method in methods)
        hooks.Patch(AccessTools.DeclaredMethod(type,method),transpiler:Patch(nameof(ReadPlayerSelection)));}
    private static bool ReadCameraSubject(ref ObjectBase? __result,ObjectBase? ___selectedObject){
        if(owner==null)return true;
        __result=___selectedObject;return false;
    }
    private static void PublishDisplayedObject(ReactiveProperty<ISelectableObject> displayed,ISelectableObject value){if(owner==null)displayed.Value=value;}
    private static void SetActiveObject(ObjectsManager manager,ObjectBase value){if(owner==null)manager.setActiveObject(value);}

    private static ObjectBase? PlayerSubject(){
        var selected=Globals._mainGameViewModel?.SelectedObject?.Value;
        var actor=selected as ObjectBase??(selected as Vehicle)?.BaseObject;
        return actor!=null&&actor.AcceptsOrdersFromPlayer&&!actor.IsDestroyed&&!actor.IsDespawned?actor:null;
    }
    private static ObjectBase? SelectedForPlayer(RenderPosition position)=>owner==null?position.getSelectedObject():PlayerSubject();
    private static ObjectBase? ActiveForPlayer(ObjectsManager manager)=>owner==null?manager.getActiveObject():PlayerSubject();

    private static IEnumerable<CodeInstruction> SeparateDisplayedObject(IEnumerable<CodeInstruction> instructions,MethodBase original)=>ReplaceCalls(instructions,original,
        (AccessTools.PropertySetter(typeof(ReactiveProperty<ISelectableObject>),"Value"),nameof(PublishDisplayedObject)));
    private static IEnumerable<CodeInstruction> SeparateActiveObject(IEnumerable<CodeInstruction> instructions,MethodBase original)=>ReplaceCalls(instructions,original,
        (AccessTools.DeclaredMethod(typeof(ObjectsManager),"setActiveObject"),nameof(SetActiveObject)));
    private static IEnumerable<CodeInstruction> ReadPlayerSelection(IEnumerable<CodeInstruction> instructions,MethodBase original){
        var rendered=AccessTools.DeclaredMethod(typeof(RenderPosition),"getSelectedObject");
        var selected=AccessTools.DeclaredPropertyGetter(typeof(RenderPosition),"SelectedObject");
        var active=AccessTools.DeclaredMethod(typeof(ObjectsManager),"getActiveObject");
        return ReplaceCalls(instructions,original,(rendered,nameof(SelectedForPlayer)),(selected,nameof(SelectedForPlayer)),(active,nameof(ActiveForPlayer)));
    }
    private static IEnumerable<CodeInstruction> ReplaceCalls(IEnumerable<CodeInstruction> instructions,MethodBase original,params (MethodInfo Call,string Replacement)[] calls){
        bool replaced=false;
        foreach(var instruction in instructions){
            foreach(var (call,replacement) in calls){
                if(!instruction.Calls(call))continue;
                instruction.opcode=OpCodes.Call;instruction.operand=AccessTools.DeclaredMethod(typeof(CinemaCameraInput),replacement);
                replaced=true;break;
            }
            yield return instruction;
        }
        if(!replaced)throw new MissingMethodException("No camera selection call in "+original.Name);
    }
}
