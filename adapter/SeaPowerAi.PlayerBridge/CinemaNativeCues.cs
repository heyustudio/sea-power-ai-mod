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
    private readonly Dictionary<WeaponBase,CinemaLink.Lock> locks=new Dictionary<WeaponBase,CinemaLink.Lock>();
    private readonly List<WeaponBase> expired=new List<WeaponBase>();
    private bool locksChanged;private float nextLockCheck;
    private static readonly AccessTools.FieldRef<SeekerBase,ObjectBase> lockTarget=AccessTools.FieldRefAccess<SeekerBase,ObjectBase>("_lockedOnTarget");
    private static readonly AccessTools.FieldRef<WeaponBase,bool> launched=AccessTools.FieldRefAccess<WeaponBase,bool>("_isLaunched");
    private int thread;
    private bool installed;
    internal CinemaNativeCues(NativePlayerObservationSource source,CinemaCamera camera){this.source=source;this.camera=camera;}
    internal void Start(){
        if(installed)return;installed=true;thread=Thread.CurrentThread.ManagedThreadId;active=this;
        void Patch(Type type,string method,string callback,bool il=false){try{
            var original=AccessTools.DeclaredMethod(type,method);if(original==null)return;var patch=new HarmonyMethod(typeof(CinemaNativeCues),callback);
            if(il)harmony.Patch(original,transpiler:patch);else harmony.Patch(original,postfix:patch);
        }catch(Exception e) when(!(e is OutOfMemoryException)){/* An optional cue must not disable camera or command execution. */}}
        foreach(var type in new[]{typeof(Approach),typeof(HelicopterLanding),typeof(VTOL_Landing),typeof(PlaneTakeOff),typeof(STOLTakeOff)}){
            if(AccessTools.Field(type,"_flightDeckTask") is FieldInfo field){tasks[type]=field;
                if(type==typeof(PlaneTakeOff)||type==typeof(STOLTakeOff))Patch(type,"onFixedUpdate",nameof(RollStarted),true);
                else Patch(type,"onEnter",nameof(DeckStateEntered));}
        }
        Patch(typeof(Projectile),"fire",nameof(GunDischarged));
        Patch(typeof(CIWS),"CtrateTraces",nameof(TracerEmitted));
        Patch(typeof(SeekerBase),"update",nameof(SeekerUpdated));
        Patch(typeof(SupplySystem),"TransferAerialFuel",nameof(FuelTransferred));
        Patch(typeof(SensorUtils),"CheckClassificationOrIdentification",nameof(IdentifyWritten),true);
    }
    internal void Stop(){if(!installed)return;if(ReferenceEquals(active,this))active=null;installed=false;harmony.UnpatchSelf();}
    private static CinemaNativeCues? Here()=>active is {} p&&p.thread==Thread.CurrentThread.ManagedThreadId&&p.camera.AcceptsDetails?p:null;
    private string? Owned(object? candidate)=>candidate is ObjectBase o&&o!=null?source.CinemaActorId(o):null;

    // onEnter actually sets velocity to zero. The fixed update starts the stroke/roll once.
    private static IEnumerable<CodeInstruction> RollStarted(IEnumerable<CodeInstruction> instructions){
        var code=new List<CodeInstruction>(instructions);var setter=AccessTools.PropertySetter(typeof(MotionController),"CommandVelocity");
        int site=-1;for(int i=1;i<code.Count;i++)if(code[i].Calls(setter)&&code[i-1].opcode==OpCodes.Ldc_R4&&Equals(code[i-1].operand,1f)){if(site>=0)return code;site=i;}
        if(site>=0)code.InsertRange(site+1,new[]{new CodeInstruction(OpCodes.Ldarg_0),new CodeInstruction(OpCodes.Call,AccessTools.DeclaredMethod(typeof(CinemaNativeCues),nameof(DeckStateEntered)))});return code;
    }

    private static void DeckStateEntered(object __instance){try{if(Here() is {} p&&p.tasks.TryGetValue(__instance.GetType(),out var field)&&field.GetValue(__instance) is FlightDeckTask t&&
        t.Vehicle is ObjectBase aircraft&&aircraft!=null&&!aircraft.IsDestroyed&&!aircraft.IsDespawned&&
        p.Owned(aircraft) is string receiver&&p.deck.GetValue(t) is object d&&p.owner.GetValue(d) is ObjectBase platform&&p.Owned(platform) is string host){
            if(aircraft is Aircraft plane&&(__instance is PlaneTakeOff||__instance is STOLTakeOff))p.camera.Departure(receiver,plane,platform,host);else p.camera.Detail("approach",host,receiver);}
    }catch(Exception e) when(!(e is OutOfMemoryException)) {}}
    // Projectile.fire is called after the barrel creates the round; CtrateTraces appends an emitted CIWS tracer.
    private static void GunDischarged(ObjectBase ____launchPlatform){try{if(Here() is {} p&&p.Owned(____launchPlatform) is string actor)p.camera.Detail("gunfire",actor);}catch(Exception e) when(!(e is OutOfMemoryException)) {}}
    private static void TracerEmitted(ObjectBase ____baseObject){try{if(Here() is {} p&&p.Owned(____baseObject) is string actor)p.camera.Detail("gunfire",actor);}catch(Exception e) when(!(e is OutOfMemoryException)) {}}
    internal static bool Locked(WeaponBase w){var seeker=w.getSeeker();return (w is Missile||w is Torpedo)&&launched(w)&&!w.IsDestroyed&&!w.IsDespawned&&w._taskforce!=null&&w._taskforce==Globals._playerTaskforce&&
        seeker!=null&&seeker.isActive()&&lockTarget(seeker)!=null&&seeker.getLockedOnCountermeasure()==null;}
    // Both missile and torpedo fixed updates dispatch their seeker search through this method.
    // Retain only the player weapon and launcher; never publish the object held by the seeker.
    private static void SeekerUpdated(WeaponBase ____ammoObject){try{if(Here() is not {} p||____ammoObject is not WeaponBase w||w==null||(w is not Missile&&w is not Torpedo)||w._taskforce!=Globals._playerTaskforce)return;
        if(!Locked(w)){p.locksChanged|=p.locks.Remove(w);return;}
        if(p.locks.Count<64&&!p.locks.ContainsKey(w)&&p.Owned(w._launchPlatform) is string owner&&w._taskforce._taskforceWeapons.Contains(w)){
            p.locks[w]=new CinemaLink.Lock{shot="shot-"+w.GetInstanceID().ToString(System.Globalization.CultureInfo.InvariantCulture),launcher=owner};p.locksChanged=true;}
    }catch(Exception e) when(!(e is OutOfMemoryException)) {}}
    internal void ResetLocks(){locks.Clear();expired.Clear();locksChanged=true;nextLockCheck=0;}
    internal void PublishLocks(CinemaLink link,int epoch,float now){
        if(now>=nextLockCheck){nextLockCheck=now+.25f;foreach(var row in locks){var w=row.Key;
            if(w==null||!Locked(w)||!w._taskforce._taskforceWeapons.Contains(w)||Owned(w._launchPlatform)!=row.Value.launcher)expired.Add(row.Key);}
            foreach(var w in expired)locksChanged|=locks.Remove(w);expired.Clear();}
        if(locksChanged){locksChanged=false;var rows=new CinemaLink.Lock[locks.Count];locks.Values.CopyTo(rows,0);link.Locks(epoch,rows);}
    }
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
