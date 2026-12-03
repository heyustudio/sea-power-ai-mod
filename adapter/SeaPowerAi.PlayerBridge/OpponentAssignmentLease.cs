using System;
using HarmonyLib;
using SeaPower;

namespace SeaPowerAi.PlayerBridge;

/// <summary>Leave unit reactions and scenario scripts running. Replace stock assignment producers and start opponent launches on Weapons Tight.</summary>
internal sealed class OpponentAssignmentLease
{
    private readonly Harmony harmony=new Harmony("SeaPowerAi.PlayerBridge.OpponentAssignment");
    private static Taskforce? controlled;
    private static Func<bool>? launchDefaultsEnabled;
    private bool installed;
    public bool Installed=>installed;

    public void Start(Func<bool> enabled)
    {
        controlled=Globals._enemyTaskforce;
        launchDefaultsEnabled=enabled;
        installed=true;
        Patch(typeof(Taskforce),"CheckAI",nameof(TaskforceAssignment));
        Patch(typeof(UnitFormation),"CheckAI",nameof(FormationAssignment));
        Patch(typeof(AI),"HandleCarrierFunctions",nameof(CarrierAssignment));
        harmony.Patch(AccessTools.DeclaredMethod(typeof(FlightDeck),"launchVehicle",new[]{typeof(Elevator),typeof(int),typeof(int),
            typeof(int),typeof(int),typeof(UnitFormation).MakeByRefType(),typeof(bool),typeof(LaunchTaskParameters)})
            ?? throw new MissingMethodException(typeof(FlightDeck).FullName,"launchVehicle"),
            postfix:new HarmonyMethod(typeof(OpponentAssignmentLease),nameof(AfterOpponentLaunch)));
    }
    private void Patch(Type type,string method,string prefix)=>harmony.Patch(AccessTools.DeclaredMethod(type,method)
        ?? throw new MissingMethodException(type.FullName,method),prefix:new HarmonyMethod(typeof(OpponentAssignmentLease),prefix));

    private static bool NativeAssignment(Taskforce? side)=>controlled==null||!ReferenceEquals(controlled,side);
    private static bool TaskforceAssignment(Taskforce __instance)=>NativeAssignment(__instance);
    private static bool FormationAssignment(UnitFormation __instance)=>NativeAssignment(__instance._taskforce);
    private static bool CarrierAssignment(ObjectBase ____baseObject)=>NativeAssignment(____baseObject?._taskforce);
    private static void AfterOpponentLaunch(ObjectBase? __result)
    {
        if(__result==null || __result is not (Aircraft or Helicopter) || NativeAssignment(__result._taskforce) || launchDefaultsEnabled?.Invoke()!=true)return;
        if(__result.TacticalDoctrine?.AutoAttackSurface is { } surface){surface.Value=false;surface.IsSet=true;}
        __result.SetWeaponStatus(ObjectBase.WeaponStatus.Tight,false);
    }

    public void Stop()
    {
        if(!installed)return;
        controlled=null;launchDefaultsEnabled=null;harmony.UnpatchSelf();installed=false;
    }
}
