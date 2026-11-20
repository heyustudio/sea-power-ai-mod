using System;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

/// <summary>Stock launch requests, retained by exact native object and GUID. No operation on foreign deck tasks.</summary>
public sealed class NativeFlightDeckQueue
{
    private const int MaximumQueueScan=128;
    private readonly Member tasks,landing,uid;
    private readonly Type pendingType,launchType;
    private readonly MethodInfo create,abort;
    private readonly Dictionary<string,Owned> owned=new Dictionary<string,Owned>(StringComparer.Ordinal);
    private long nextId;

    private sealed class Owned
    {
        public object Deck=null!,Task=null!;
        public string ActorId="";
        public long Scene;
        public PendingAircraftLaunch Info=null!;
    }

    public NativeFlightDeckQueue(Assembly game,Type deck,Type vehicle,Type fit,Type squadron,Type parameters)
    {
        tasks=Bind(deck,"FlightDeckTasks");landing=Bind(deck,"LandingInProgress");
        pendingType=game.GetType("SeaPower.PendingLaunchTask",true)!;launchType=game.GetType("SeaPower.LaunchTask",true)!;
        uid=Bind(pendingType,"_uid");
        create=Method(deck,"createLaunchTask",vehicle,fit,squadron,typeof(string),parameters,typeof(bool),typeof(float));
        abort=Method(deck,"abortLaunchTask",typeof(Guid),typeof(bool));
    }

    private static Member Bind(Type type,string field)=>NativePlayerObservationSource.Bind(type,field);
    private static MethodInfo Method(Type type,string name,params Type[] args)=>type.GetMethod(name,BindingFlags.Instance|BindingFlags.Public|BindingFlags.NonPublic,null,args,null)
        ?? throw new MissingMethodException(type.FullName,name);
    private IList? Queue(object deck)=>tasks.Read(deck) is IList list && list.Count<=MaximumQueueScan ? list : null;

    public bool Launch(object deck,object vehicle,object fit,object squadron,string callsign,object parameters,CommandEnvelope command)
    {
        if (Queue(deck)==null) return false;
        // Same resolved overload and default ready-up value as the stock explicit launch wrapper.
        object? task=create.Invoke(deck,new[]{vehicle,fit,squadron,callsign,parameters,(object)true,float.NaN});
        if (task==null || !pendingType.IsInstanceOfType(task)) return false;
        string id="deck-launch-"+(++nextId).ToString(System.Globalization.CultureInfo.InvariantCulture);
        owned.Add(id,new Owned {Deck=deck,Task=task,ActorId=command.ActorId,Scene=command.SceneGeneration,Info=new PendingAircraftLaunch {LaunchId=id,
            AircraftId=command.AircraftId!,LoadoutId=command.LoadoutId!,Count=command.AircraftCount!.Value}});
        return true;
    }

    public FlightDeckStatus? Observe(object deck,long scene,string actorId)
    {
        if (Queue(deck) is not IList queue) return null;
        var result=new FlightDeckStatus {LandingInProgress=(bool)landing.Read(deck)!};
        var pending=new HashSet<object>(NativePlayerObservationSource.IdentityComparer.Instance);
        foreach (object? task in queue)
        {
            if (task==null) continue;
            if (pendingType.IsInstanceOfType(task)) pending.Add(task);
            else if (launchType.IsInstanceOfType(task)) result.LaunchTaskCount++;
        }
        result.PendingCount=pending.Count;
        var active=new List<PendingAircraftLaunch>();var retired=new List<string>();
        foreach (var record in owned.Values)
        {
            if (record.Scene!=scene || record.ActorId!=actorId || !ReferenceEquals(record.Deck,deck)) continue;
            var info=record.Info;
            if (!pending.Contains(record.Task)) {retired.Add(info.LaunchId);continue;}
            if (active.Count<64) active.Add(new PendingAircraftLaunch {LaunchId=info.LaunchId,AircraftId=info.AircraftId,
                LoadoutId=info.LoadoutId,Count=info.Count,CancelRequested=info.CancelRequested});
        }
        foreach (string id in retired) owned.Remove(id);
        result.OwnedPending=active.ToArray();return result;
    }

    public bool Cancel(object deck,CommandEnvelope command)
    {
        if (!owned.TryGetValue(command.SettingValue!,out var record) || record.Scene!=command.SceneGeneration || record.ActorId!=command.ActorId ||
            !ReferenceEquals(record.Deck,deck) || record.Info.CancelRequested || Queue(deck) is not IList queue ||
            uid.Read(record.Task) is not Guid guid || guid==Guid.Empty) return false;
        bool present=false;foreach (object? task in queue) if (ReferenceEquals(task,record.Task)) {present=true;break;}
        if (!present) return false;
        record.Info.CancelRequested=true; // Stock removal may be deferred; don't submit it twice.
        abort.Invoke(deck,new object[]{guid,false});
        return true;
    }
}
