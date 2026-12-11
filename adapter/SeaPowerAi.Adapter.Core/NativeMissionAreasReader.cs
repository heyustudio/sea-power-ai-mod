using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

/// <summary>Native side-area cache, not rendered UI. The observation source owns threading/lifetime.</summary>
public sealed class NativeMissionAreasReader
{
    // The scenario loader multiplies both Condition and Action AreaRadiusNM by this factor.
    private const float WorldUnitsPerNauticalMile=27.559496f;
    private static readonly object[] FalseArg={false};
    private readonly bool opposing;
    private readonly MethodInfo exists;
    private readonly MethodInfo? sceneExists;
    private readonly Member instance,areas,sideKnown,enabled,label,position,latitude,longitude,anchor,completed;
    private readonly Member? radius,areaKey,parentTrigger,triggerConditions,conditionKey,conditionDisplaySide,sceneInstance,enemySideName;
    private Dictionary<object,string> ids=new Dictionary<object,string>();
    private MissionAreas? previous;
    private long nextId;
    public long Revision {get;private set;}
    public NativeMissionAreasReader(Assembly game,bool includeRadius=true,bool opposing=false,bool strictBindings=false)
    {
        this.opposing=opposing;
        Type manager=game.GetType("SeaPower.MissionManager",true)!,area=game.GetType("SeapowerUI.OnMapAreaViewModel",true)!;
        Type singleton=game.GetType("SeaPower.Singleton`1",true)!.MakeGenericType(manager);
        exists=singleton.GetMethod("InstanceExists",BindingFlags.Static|BindingFlags.Public|BindingFlags.NonPublic,null,new[] {typeof(bool)},null)
            ?? throw new MissingMethodException("native_mission_area_cache");
        instance=Bind(singleton,"Instance");areas=Bind(manager,"OnMapAreas");
        sideKnown=Bind(area,"VisibleForCurrentSide");enabled=Bind(area,"IsEnabled");label=Bind(area,"Label");
        position=Bind(area,"Position");anchor=Bind(area,"PositionAnchor");completed=Bind(area,"Completed");
        if (includeRadius) radius=Bind(area,"Radius");
        latitude=Bind(position.ValueType,"Latitude");longitude=Bind(position.ValueType,"Longitude");
        if (opposing)
        {
            areaKey=OptionalBind(area,"_key");
            parentTrigger=OptionalBind(area,"ParentTrigger");
            if (game.GetType("SeaPower.Trigger",false) is Type trigger)
                triggerConditions=OptionalBind(trigger,"Conditions");
            if (game.GetType("SeaPower.Condition",false) is Type condition)
            {
                conditionKey=OptionalBind(condition,"_key");
                conditionDisplaySide=OptionalBind(condition,"_conditionAreaDisplaySide");
            }
            if (game.GetType("SeaPower.SceneCreator",false) is Type creator)
            {
                Type creatorSingleton=game.GetType("SeaPower.Singleton`1",true)!.MakeGenericType(creator);
                sceneExists=creatorSingleton.GetMethod("InstanceExists",BindingFlags.Static|BindingFlags.Public|BindingFlags.NonPublic,null,new[]{typeof(bool)},null);
                sceneInstance=OptionalBind(creatorSingleton,"Instance");
                enemySideName=OptionalBind(creator,"EnemySideName");
            }
            if (strictBindings && (areaKey==null || parentTrigger==null || triggerConditions==null || conditionKey==null ||
                conditionDisplaySide==null || sceneExists==null || sceneInstance==null || enemySideName==null))
                throw new MissingMemberException("opposing_mission_areas_bindings");
        }
    }
    private static Member Bind(Type type,string name)=>NativePlayerObservationSource.Bind(type,name);
    private static Member? OptionalBind(Type type,string name)
    {
        try{return NativePlayerObservationSource.Bind(type,name);}
        catch(MissingMemberException){return null;}
    }
    public void Reset() {ids.Clear();previous=null;Revision=0;}
    private bool VisibleForOpposing(object row,string? controlledSide)
    {
        if (string.IsNullOrWhiteSpace(controlledSide) || areaKey==null || parentTrigger==null || triggerConditions==null || conditionKey==null || conditionDisplaySide==null) return false;
        string? key=areaKey.Read(row) as string;
        if (string.IsNullOrWhiteSpace(key)) return false;
        object? trigger=parentTrigger.Read(row);
        if (trigger==null || triggerConditions.Read(trigger) is not IList conditions) return false;
        foreach (object? cond in conditions)
        {
            if (cond==null) continue;
            if (!string.Equals(conditionKey.Read(cond) as string,key,StringComparison.Ordinal)) continue;
            string? displaySide=conditionDisplaySide.Read(cond) as string;
            if (string.IsNullOrWhiteSpace(displaySide)) return false;
            return NativeMapAnnotationsReader.SideMatches(displaySide,controlledSide!);
        }
        return false;
    }
    private static bool Same(MissionAreas a,MissionAreas b)
    {
        if (a.Known!=b.Known || a.ReasonCode!=b.ReasonCode || a.Entries.Length!=b.Entries.Length) return false;
        for (int i=0;i<a.Entries.Length;i++)
        {
            var x=a.Entries[i];var y=b.Entries[i];
            if (x.AreaId!=y.AreaId || x.Label!=y.Label || x.RadiusNauticalMiles!=y.RadiusNauticalMiles || x.Moving!=y.Moving || x.Completed!=y.Completed ||
                (!x.Moving && (x.Center.LatitudeDegrees!=y.Center.LatitudeDegrees || x.Center.LongitudeDegrees!=y.Center.LongitudeDegrees))) return false;
        }
        return true;
    }
    private MissionAreas Commit(MissionAreas result)
    {if (previous==null || !Same(previous,result)) Revision++;previous=result;return result;}
    public MissionAreas Capture()
    {
        if (!(bool)exists.Invoke(null,FalseArg)!) return Commit(new MissionAreas {ReasonCode="mission_areas_unavailable"});
        var rows=(IList)areas.Read(instance.Read())!;
        if (rows.Count>64) return Commit(new MissionAreas {ReasonCode="mission_area_limit"});
        string? opposingSide=opposing && sceneExists!=null && sceneInstance!=null && enemySideName!=null && (bool)sceneExists.Invoke(null,FalseArg)!
            ? enemySideName.Read(sceneInstance.Read()) as string : null;
        var entries=new List<MissionArea>();var retained=new Dictionary<object,string>();
        foreach (object row in rows)
        {
            // These are mission-side publication/activation states, not whether the human
            // has a map window open. For player, never follow ParentTrigger or an anchor's true object.
            if (!(bool)enabled.Read(row)!) continue;
            if (opposing ? !VisibleForOpposing(row,opposingSide) : !(bool)sideKnown.Read(row)!) continue;
            if (entries.Count==16) return Commit(new MissionAreas {ReasonCode="mission_area_limit"});
            object center=position.Read(row)!;
            if (!ids.TryGetValue(row,out string id)) id="area-"+(++nextId).ToString(CultureInfo.InvariantCulture);
            string? name=label.Read(row) as string;
            float radiusNmi=radius?.Read(row) is float raw ? raw/WorldUnitsPerNauticalMile : float.NaN;
            retained.Add(row,id);entries.Add(new MissionArea {AreaId=id,Label=string.IsNullOrWhiteSpace(name) ? null : name,
                 Center=new GeoPoint {LatitudeDegrees=Convert.ToDouble(latitude.Read(center),CultureInfo.InvariantCulture),LongitudeDegrees=Convert.ToDouble(longitude.Read(center),CultureInfo.InvariantCulture)},
                 RadiusNauticalMiles=radiusNmi>=0 && !float.IsInfinity(radiusNmi) ? Math.Round(radiusNmi,4) : (double?)null,
                Moving=anchor.Read(row)!=null,Completed=(bool)completed.Read(row)!});
        }
        ids=retained;
        return Commit(new MissionAreas {Known=true,ReasonCode="native_side_area_centers",Entries=entries.ToArray()});
    }
}
