using System;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

/// <summary>Observes the owned platform's native engagement queue, mounts, flight and resolved doctrine.</summary>
internal sealed class AirDefenseActivity
{
    private readonly NativePlayerObservationSource source;
    private readonly Type weapon;
    private readonly Member queue,shots,destroyed,ammoType,taskTarget,actorParameters,mounts,unitRoles,takenTask,executing,automatic,mountTarget,
        sideWeapons,launcher,launched,shotAmmo,shotTarget,isPlayer,doctrine,tightAircraft,autoSurface,samSurface,asmSurface,allowAlignment,aaSalvoSize,
        fightersDoNotEngage,resolved,optionResolved,sprintAndDrift,legacyFightersDoNotEngage,boolValue;
    private readonly object missileType,fighterRole,salvoOne,salvoTwo,salvoSaturation;
    private readonly MethodInfo isAirTarget,mapVehicle;

    internal sealed class Work
    {
        internal object Target=null!;
        internal string Phase="";
    }

    internal AirDefenseActivity(Assembly game,NativePlayerObservationSource source,Type actor,Type task,Member queue,Member shots,Member destroyed,Member ammoType,object missileType)
    {
        this.source=source;this.queue=queue;this.shots=shots;this.destroyed=destroyed;this.ammoType=ammoType;this.missileType=missileType;
        isAirTarget=actor.GetMethod("isAirTarget",BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance,null,Type.EmptyTypes,null)
            ?? throw new MissingMethodException(actor.FullName,"isAirTarget");
        taskTarget=Bind(task,"_targetObject");actorParameters=Bind(actor,"_obp");mounts=Bind(actorParameters.ValueType,"_weaponSystems");
        unitRoles=Bind(actorParameters.ValueType,"_unitRoles");fighterRole=Enum.Parse(unitRoles.ValueType.GetGenericArguments()[0],"Fighter");
        Type system=game.GetType("SeaPower.WeaponSystem",true)!;
        takenTask=Bind(system,"_takenEngageTask");executing=Bind(system,"_executingEngageTask");automatic=Bind(system,"_isAutoEngaging");mountTarget=Bind(system,"_targetObject");
        var side=game.GetType("SeaPower.Taskforce",true)!;
        mapVehicle=actor.GetMethod("GetMapVehicle",BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance,null,new[]{side},null)
            ?? throw new MissingMethodException(actor.FullName,"GetMapVehicle");
        sideWeapons=Bind(side,"_taskforceWeapons");weapon=game.GetType("SeaPower.WeaponBase",true)!;
        launcher=Bind(weapon,"_launchPlatform");launched=Bind(weapon,"_isLaunched");shotAmmo=Bind(weapon,"_ap");shotTarget=Bind(weapon,"_currentIntendedTargetObject");
        isPlayer=Bind(actor,"IsPlayerObject");
        doctrine=Bind(actor,"TacticalDoctrine");var settings=doctrine.ValueType;
        tightAircraft=Bind(settings,"ShipsOnWeaponsTightEngageHostileAircraft");autoSurface=Bind(settings,"AutoAttackSurface");
        samSurface=Bind(settings,"ShipsAutoUseSAMsAgainstSurfaceTargets");asmSurface=Bind(settings,"ShipsAutoUseAntiShipMissilesAgainstSurfaceTargets");
        allowAlignment=Bind(settings,"AllowAlignment");aaSalvoSize=Bind(settings,"AASalvoSize");
        fightersDoNotEngage=Bind(settings,"FightersDoNotEngageAntiShipMissiles");
        resolved=Bind(tightAircraft.ValueType,"ResolvedValue");optionResolved=Bind(aaSalvoSize.ValueType,"ResolvedValue");
        salvoOne=Enum.Parse(optionResolved.ValueType,"One");salvoTwo=Enum.Parse(optionResolved.ValueType,"Two");
        salvoSaturation=Enum.Parse(optionResolved.ValueType,"Saturation");
        sprintAndDrift=Bind(actor,"SprintAndDriftDoctrine");legacyFightersDoNotEngage=Bind(actor,"FighterDoNotEngageAntiShipMissilesDoctrine");
        boolValue=Bind(sprintAndDrift.ValueType,"Value");
    }
    private static Member Bind(Type type,string field)=>NativePlayerObservationSource.Bind(type,field);
    private bool IsAirTarget(object target)=>(bool)isAirTarget.Invoke(target,null)!;
    private bool LiveTarget(object? target)=>target!=null && !(bool)destroyed.Read(target)!;
    private bool IsFighter(object actor)=>actorParameters.Read(actor) is object p && unitRoles.Read(p) is IList roles && roles.Contains(fighterRole);
    private bool? FlagValue(Member flag,object actor)=>flag.Read(actor) is object reactive ? boolValue.Read(reactive) as bool? : null;

    private NativeAutoEngagementDoctrine? ResolvedDoctrine(object actor)
    {
        if(doctrine.Read(actor) is not object d)return null;
        bool? Value(Member setting)=>setting.Read(d) is object item ? resolved.Read(item) as bool? : null;
        bool player=(bool)isPlayer.Read(actor)!;
        var kind=source.Kind(actor);
        var result=new NativeAutoEngagementDoctrine {AutoAttackSurface=Value(autoSurface)};
        if(kind==UnitKind.Surface)
        {
            result.AllowAlignment=Value(allowAlignment);
            result.SprintAndDrift=FlagValue(sprintAndDrift,actor);
            // Sea Power gates these four surface doctrines on IsPlayerObject; omit them on opponent ships.
            if(player)
            {
                result.WeaponsTightHostileAircraft=Value(tightAircraft);
                result.AutoUseSamsAgainstSurface=Value(samSurface);
                result.AutoUseAntiShipMissilesAgainstSurface=Value(asmSurface);
                if(aaSalvoSize.Read(d) is object salvo && optionResolved.Read(salvo) is object salvoVal)
                    result.AaSalvoSize=Equals(salvoVal,salvoOne) ? "one" : Equals(salvoVal,salvoTwo) ? "two" : Equals(salvoVal,salvoSaturation) ? "saturation" : null;
            }
        }
        else if(kind==UnitKind.Aircraft && player && IsFighter(actor))
        {
            bool? blocked=Value(fightersDoNotEngage),legacy=FlagValue(legacyFightersDoNotEngage,actor);
            if(blocked.HasValue || legacy.HasValue) result.FightersEngageAshm=!(blocked==true || legacy==true);
        }
        return result;
    }

    private IEnumerable<Work> LocalWork(object actor)
    {
        if (queue.Read(actor) is IList tasks)
            foreach (object? task in tasks)
                if (task!=null && (int)shots.Read(task)!>0 && taskTarget.Read(task) is object queuedTarget && LiveTarget(queuedTarget))
                    yield return new Work {Target=queuedTarget,Phase="queued"};
        if (actorParameters.Read(actor) is object data && mounts.Read(data) is IList systems)
            foreach (object? mount in systems)
            {
                if(mount==null) continue;
                object? target=takenTask.Read(mount) is object task ? taskTarget.Read(task) : null;
                if(!LiveTarget(target) && ((bool)executing.Read(mount)! || (bool)automatic.Read(mount)!))target=mountTarget.Read(mount);
                if(LiveTarget(target))yield return new Work {Target=target!,Phase="mount"};
            }
    }

    internal Dictionary<object,List<Work>> InFlightWork()
    {
        var actors=new Dictionary<object,List<Work>>(NativePlayerObservationSource.IdentityComparer.Instance);
        if (source.ControlledSide is object side && sideWeapons.Read(side) is IList launchedWeapons)
            foreach (object? shot in launchedWeapons)
                if (shot!=null && weapon.IsInstanceOfType(shot) && (bool)launched.Read(shot)! && !(bool)destroyed.Read(shot)! &&
                    launcher.Read(shot) is object actor && source.OwnActorId(actor)!=null &&
                    shotAmmo.Read(shot) is object ammo && Equals(ammoType.Read(ammo),missileType) && shotTarget.Read(shot) is object target && LiveTarget(target))
                {
                    if(!actors.TryGetValue(actor,out var work))actors[actor]=work=new List<Work>();
                    work.Add(new Work {Target=target,Phase="in_flight"});
                }
        return actors;
    }

    private static readonly Comparison<NativeEngagementObservation> CompareEngagement=(a,b)=>
    {
        int byTrack=string.CompareOrdinal(a.TrackId,b.TrackId);
        return byTrack==0?string.CompareOrdinal(a.Phase,b.Phase):byTrack;
    };

    private void AddWork(Work work,object? side,HashSet<(string Track,string Phase)> seen,List<NativeEngagementObservation> rows,ref bool busy,ref bool truncated)
    {
        busy|=IsAirTarget(work.Target);
        if(side==null||source.AdmittedTrackId(mapVehicle.Invoke(work.Target,new[]{side})) is not string track||
            !seen.Add((track,work.Phase)))return;
        if(rows.Count>=NativeEngagementObservation.MaximumPerUnit){truncated=true;return;}
        rows.Add(new NativeEngagementObservation {TrackId=track,Phase=work.Phase});
    }

    internal void Project(object actor,IReadOnlyList<Work>? shotsInFlight,OwnUnitObservation unit)
    {
        unit.ResolvedAutoEngagement=ResolvedDoctrine(actor);
        bool busy=false,truncated=false;
        object? side=source.ControlledSide;
        var rows=new List<NativeEngagementObservation>();
        var seen=new HashSet<(string Track,string Phase)>();
        foreach(var work in LocalWork(actor))AddWork(work,side,seen,rows,ref busy,ref truncated);
        if(shotsInFlight!=null)
            for(int i=0;i<shotsInFlight.Count;i++)AddWork(shotsInFlight[i],side,seen,rows,ref busy,ref truncated);
        if(rows.Count>1)rows.Sort(CompareEngagement);
        unit.AirDefenseBusy=busy;unit.NativeEngagements=rows.Count==0?Array.Empty<NativeEngagementObservation>():rows.ToArray();unit.NativeEngagementsTruncated=truncated;
    }
}
