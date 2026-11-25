using System;
using System.Collections.Generic;
using System.Reflection;
using System.Runtime.CompilerServices;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

/// <summary>Stock map's Destroyed flag, limited to own units and admitted side-plot records.</summary>
public sealed class NativeUnitLosses
{
    private readonly NativePlayerObservationSource source;
    private readonly Action<BattlefieldEvent> publish;
    private readonly Member destroyed,baseObject;
    private readonly MethodInfo isUnit,mapVehicle;
    private readonly ConditionalWeakTable<object,object> reported=new ConditionalWeakTable<object,object>();
    private readonly Dictionary<string,string> labels=new Dictionary<string,string>(StringComparer.Ordinal);
    private long scene;

    public NativeUnitLosses(Assembly game,NativePlayerObservationSource source,Action<BattlefieldEvent> publish)
    {
        this.source=source;this.publish=publish;
        var actor=game.GetType("SeaPower.ObjectBase",true)!;
        destroyed=NativePlayerObservationSource.Bind(actor,"IsDestroyed");
        baseObject=NativePlayerObservationSource.Bind(game.GetType("SeaPower.Vehicle",true)!,"BaseObject");
        isUnit=actor.GetMethod("isUnit",Type.EmptyTypes)??throw new MissingMethodException("native_loss_unit");
        mapVehicle=actor.GetMethod("GetMapVehicle",new[]{game.GetType("SeaPower.Taskforce",true)!})??throw new MissingMethodException("native_loss_side_plot");
    }

    private bool IsUnitWreck(object? actor)=>actor!=null&&(bool)destroyed.Read(actor)!&&(bool)isUnit.Invoke(actor,null)!;

    // Called at the native flag change, before a wreck can leave the plot or roster.
    public void Observe(object actor)
    {
        if(source.ControlledSide is not object side||!IsUnitWreck(actor))return;
        if(source.CurrentOwnActorId(actor) is string id){Record(actor,id,null);return;}
        var vehicle=mapVehicle.Invoke(actor,new[]{side});
        if(source.AdmittedTrackId(vehicle) is string track&&source.TryResolveCurrentReportedVehicle(scene,track,out _))Record(actor,null,track);
    }

    // Also cover a wreck that is already destroyed when it is first shown on the side plot.
    public void Capture(ObservationEnvelope row)
    {
        scene=row.SceneGeneration;
        HashSet<string>? retiredActors=null;
        row.OwnUnits=Array.FindAll(row.OwnUnits,unit=>{
            var actor=source.ResolveControlledActor(scene,unit.ActorId);
            if(!IsUnitWreck(actor))return true;
            (retiredActors??=new HashSet<string>(StringComparer.Ordinal)).Add(unit.ActorId);
            Record(actor!,unit.ActorId,null,unit.Identity?.DisplayName);return false;
        });
        row.Contacts=Array.FindAll(row.Contacts,contact=>{
            if(source.AdmittedVehicle(contact.TrackId) is not object vehicle)return true;
            var actor=baseObject.Read(vehicle);
            if(!IsUnitWreck(actor))return true;
            Record(actor!,null,contact.TrackId,contact.Classification?.Label);return false;
        });
        if(retiredActors!=null)foreach(var contact in row.Contacts) RetireObserverLinks(contact,retiredActors);
        // Keep labels for the last admitted picture, not for unbounded old track numbers.
        labels.Clear();
        foreach(var unit in row.OwnUnits)if(unit.Identity?.DisplayName is string name)labels[unit.ActorId]=name;
        foreach(var contact in row.Contacts)if(contact.Classification?.Label is string label)labels[contact.TrackId]=label;
    }

    private static void RetireObserverLinks(ContactObservation contact,HashSet<string> actors)
    {
        // A report can outlive its observer, but an actor handle refers to the current roster.
        if(contact.Details is ContactDetails details)
        {
            bool unattributed=false;
            foreach(var report in details.Detections)
                if(report.ObserverActorId is string id&&actors.Contains(id))
                {
                    if(report.ObserverLabel==null&&report.Source==null)unattributed=true;
                    else report.ObserverActorId=null;
                }
            if(unattributed)details.Detections=Array.FindAll(details.Detections,report=>
                report.ObserverActorId is not string id||!actors.Contains(id));
        }
        // A legacy actor-relative bearing has no independent origin. Native sectors do.
        if(contact.LocationKind==ContactLocationKind.BearingOnly&&contact.BearingFromActorId is string origin&&actors.Contains(origin))
        {
            contact.LocationKind=ContactLocationKind.Unknown;
            contact.BearingFromActorId=null;contact.BearingDegrees=null;
        }
    }

    private void Record(object nativeActor,string? actor,string? track,string? currentLabel=null)
    {
        if(track!=null)source.RetireReportedContact(track);
        if(reported.TryGetValue(nativeActor,out _))return;
        reported.Add(nativeActor,nativeActor);
        labels.TryGetValue(actor??track!,out var label);
        publish(new BattlefieldEvent {Kind=actor!=null?"own_unit_destroyed":"contact_destroyed",SimulationSeconds=source.CurrentSimulationSeconds,
            ActorId=actor,TrackId=track,Label=label??currentLabel});
    }
}
