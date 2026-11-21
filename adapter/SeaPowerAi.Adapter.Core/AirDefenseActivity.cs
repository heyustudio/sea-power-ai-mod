using System;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

/// <summary>Owned platform's current air-defense work, including native handoff from queue to mount to flight.</summary>
internal sealed class AirDefenseActivity
{
    private readonly NativePlayerObservationSource source;
    private readonly Type weapon;
    private readonly Member queue,shots,destroyed,ammoType,taskTarget,actorParameters,mounts,takenTask,executing,automatic,mountTarget,
        sideWeapons,launcher,launched,shotAmmo,shotTarget;
    private readonly object missileType;
    private readonly MethodInfo isAirTarget;

    internal AirDefenseActivity(Assembly game,NativePlayerObservationSource source,Type actor,Type task,Member queue,Member shots,Member destroyed,Member ammoType,object missileType)
    {
        this.source=source;this.queue=queue;this.shots=shots;this.destroyed=destroyed;this.ammoType=ammoType;this.missileType=missileType;
        isAirTarget=actor.GetMethod("isAirTarget",BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance,null,Type.EmptyTypes,null)
            ?? throw new MissingMethodException(actor.FullName,"isAirTarget");
        taskTarget=Bind(task,"_targetObject");actorParameters=Bind(actor,"_obp");mounts=Bind(actorParameters.ValueType,"_weaponSystems");
        Type system=game.GetType("SeaPower.WeaponSystem",true)!;
        takenTask=Bind(system,"_takenEngageTask");executing=Bind(system,"_executingEngageTask");automatic=Bind(system,"_isAutoEngaging");mountTarget=Bind(system,"_targetObject");
        sideWeapons=Bind(game.GetType("SeaPower.Taskforce",true)!,"_taskforceWeapons");weapon=game.GetType("SeaPower.WeaponBase",true)!;
        launcher=Bind(weapon,"_launchPlatform");launched=Bind(weapon,"_isLaunched");shotAmmo=Bind(weapon,"_ap");shotTarget=Bind(weapon,"_currentIntendedTargetObject");
    }
    private static Member Bind(Type type,string field)=>NativePlayerObservationSource.Bind(type,field);
    internal bool IsAirTarget(object? target)=>target!=null && (bool)isAirTarget.Invoke(target,null)!;
    private bool LiveAirTarget(object? target)=>IsAirTarget(target) && !(bool)destroyed.Read(target!)!;

    internal bool HasLocalWork(object actor)
    {
        if (queue.Read(actor) is IList tasks)
            foreach (object? task in tasks)
                if (task!=null && (int)shots.Read(task)!>0 && LiveAirTarget(taskTarget.Read(task))) return true;
        // The stock engagement board recognizes tasks taken by a mount and live mount activity independently of the queue.
        if (actorParameters.Read(actor) is object data && mounts.Read(data) is IList systems)
            foreach (object? mount in systems)
                if (mount!=null && ((takenTask.Read(mount) is object task && LiveAirTarget(taskTarget.Read(task))) ||
                    (((bool)executing.Read(mount)! || (bool)automatic.Read(mount)!) && LiveAirTarget(mountTarget.Read(mount))))) return true;
        return false;
    }

    internal HashSet<object> InFlightLaunchers()
    {
        var actors=new HashSet<object>(NativePlayerObservationSource.IdentityComparer.Instance);
        if (source.ControlledSide is object side && sideWeapons.Read(side) is IList launchedWeapons)
            foreach (object? shot in launchedWeapons)
                if (shot!=null && weapon.IsInstanceOfType(shot) && (bool)launched.Read(shot)! && !(bool)destroyed.Read(shot)! &&
                    launcher.Read(shot) is object actor && !actors.Contains(actor) && shotAmmo.Read(shot) is object ammo &&
                    Equals(ammoType.Read(ammo),missileType) && LiveAirTarget(shotTarget.Read(shot))) actors.Add(actor);
        return actors;
    }
}
