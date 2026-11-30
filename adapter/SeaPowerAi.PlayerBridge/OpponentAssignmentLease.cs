using System;
using HarmonyLib;
using SeaPower;

namespace SeaPowerAi.PlayerBridge;

/// <summary>Leave unit reactions and scenario scripts running. Replace the three stock assignment producers.</summary>
internal sealed class OpponentAssignmentLease
{
    private readonly Harmony harmony=new Harmony("SeaPowerAi.PlayerBridge.OpponentAssignment");
    private static Taskforce? controlled;
    private bool installed;
    public bool Installed=>installed;

    public void Start()
    {
        controlled=Globals._enemyTaskforce;
        installed=true;
        Patch(typeof(Taskforce),"CheckAI",nameof(TaskforceAssignment));
        Patch(typeof(UnitFormation),"CheckAI",nameof(FormationAssignment));
        Patch(typeof(AI),"HandleCarrierFunctions",nameof(CarrierAssignment));
    }
    private void Patch(Type type,string method,string prefix)=>harmony.Patch(AccessTools.DeclaredMethod(type,method)
        ?? throw new MissingMethodException(type.FullName,method),prefix:new HarmonyMethod(typeof(OpponentAssignmentLease),prefix));

    private static bool NativeAssignment(Taskforce? side)=>controlled==null||!ReferenceEquals(controlled,side);
    private static bool TaskforceAssignment(Taskforce __instance)=>NativeAssignment(__instance);
    private static bool FormationAssignment(UnitFormation __instance)=>NativeAssignment(__instance._taskforce);
    private static bool CarrierAssignment(ObjectBase ____baseObject)=>NativeAssignment(____baseObject?._taskforce);

    public void Stop()
    {
        if(!installed)return;
        controlled=null;harmony.UnpatchSelf();installed=false;
    }
}
