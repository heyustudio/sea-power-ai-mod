using System;
using System.Collections.Generic;
using System.Reflection;
using System.Reflection.Emit;
using System.Threading;
using HarmonyLib;
using SeaPower;
using SeaPowerAi.Adapter.Core;

namespace SeaPowerAi.PlayerBridge;

// Optional spectator hooks. Each reports an observed effect, with no change to the stock producer.
internal sealed class CinemaNativeCues
{
    private readonly Harmony harmony=new Harmony("studio.heyu.seapower.cinema.cues");
    private static CinemaNativeCues? active;
    private readonly NativePlayerObservationSource source;
    private readonly CinemaCamera camera;
    private readonly FieldInfo owner=AccessTools.Field(typeof(BaseSystem),"_baseObject"),deck=AccessTools.Field(typeof(FlightDeckTask),"_flightDeck");
    private readonly Dictionary<Type,FieldInfo> tasks=new Dictionary<Type,FieldInfo>();
    private int thread;
    private bool installed;
    internal CinemaNativeCues(NativePlayerObservationSource source,CinemaCamera camera){this.source=source;this.camera=camera;}
    internal void Start(){
        if(installed)return;installed=true;thread=Thread.CurrentThread.ManagedThreadId;active=this;
        void Patch(Type type,string method,string callback,bool il=false){try{
            var original=AccessTools.DeclaredMethod(type,method);if(original==null)return;var patch=new HarmonyMethod(typeof(CinemaNativeCues),callback);
            if(il)harmony.Patch(original,transpiler:patch);else harmony.Patch(original,postfix:patch);
        }catch(Exception e) when(!(e is OutOfMemoryException)){/* An optional cue must not disable camera or command execution. */}}
        foreach(var type in new[]{typeof(Approach),typeof(HelicopterLanding),typeof(VTOL_Landing)}){
            if(AccessTools.Field(type,"_flightDeckTask") is FieldInfo field){tasks[type]=field;Patch(type,"onEnter",nameof(ApproachEntered));}
        }
        Patch(typeof(SupplySystem),"TransferAerialFuel",nameof(FuelTransferred));
        Patch(typeof(SensorUtils),"CheckClassificationOrIdentification",nameof(IdentifyWritten),true);
    }
    internal void Stop(){if(!installed)return;if(ReferenceEquals(active,this))active=null;installed=false;harmony.UnpatchSelf();}
    private static CinemaNativeCues? Here()=>active is {} p&&p.thread==Thread.CurrentThread.ManagedThreadId&&p.camera.AcceptsDetails?p:null;
    private string? Owned(object? candidate)=>candidate is ObjectBase o&&o!=null?source.CinemaActorId(o):null;

    private static void ApproachEntered(object __instance){try{if(Here() is {} p&&p.tasks.TryGetValue(__instance.GetType(),out var field)&&field.GetValue(__instance) is FlightDeckTask t&&
        t.Vehicle is ObjectBase aircraft&&aircraft!=null&&!aircraft.IsDestroyed&&!aircraft.IsDespawned&&
        p.Owned(aircraft) is string receiver&&p.deck.GetValue(t) is object d&&p.Owned(p.owner.GetValue(d)) is string host)p.camera.Detail("approach",host,receiver);
    }catch(Exception e) when(!(e is OutOfMemoryException)) {}}
    private static void FuelTransferred(object __instance,object __0,float __result){try{if(__result>0&&Here() is {} p&&p.Owned(__0) is string receiver&&p.Owned(p.owner.GetValue(__instance)) is string tanker)p.camera.Detail("refuel",tanker,receiver);
    }catch(Exception e) when(!(e is OutOfMemoryException)) {}}

    // The pinned build has two explicit ID writes: ForceID and the no-metadata override.
    // The disguise-only classification branch is intentionally excluded. The game still releases the player-plot identification independently.
    private static IEnumerable<CodeInstruction> IdentifyWritten(IEnumerable<CodeInstruction> instructions){
        var code=new List<CodeInstruction>(instructions);var sites=new List<int>();
        for(int i=1;i<code.Count;i++)if(code[i].operand is MethodInfo m&&m.Name=="AddComponentData"&&m.IsGenericMethod&&m.GetGenericArguments()[0].Name=="ClassInformation"&&m.ReturnType==typeof(bool))sites.Add(i);
        if(sites.Count!=3||code[sites[1]-1].operand is not MethodInfo force||force.Name!="ForceID")return code;
        var report=AccessTools.DeclaredMethod(typeof(CinemaNativeCues),nameof(Identification));
        for(int i=2;i>=1;i--)code.InsertRange(sites[i]+1,new[]{new CodeInstruction(OpCodes.Dup),new CodeInstruction(OpCodes.Ldarg_1),new CodeInstruction(OpCodes.Ldarg_2),new CodeInstruction(OpCodes.Call,report)});
        return code;
    }
    private static void Identification(bool written,ObjectBase observer,ObjectBase target){try{
        if(!written||Here() is not {} p||p.Owned(observer) is not string actor||target==null)return;
        var v=target.GetMapVehicle(Globals._playerTaskforce);if(p.source.CinemaTrackId(v) is string track)p.camera.Detail("identification",actor,track);
    }catch(Exception e) when(!(e is OutOfMemoryException)) {}}
}
