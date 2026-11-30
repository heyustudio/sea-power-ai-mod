using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Reflection;
using System.Text.RegularExpressions;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.Adapter.Core;

/// <summary>Catalog definitions only. Reads the loaded encyclopedia and metadata caches on Unity's thread.</summary>
public sealed partial class NativeReferenceBook
{
    private readonly MethodInfo exists,metadataExists;
    private readonly PropertyInfo instance,metadataInstance,loaded,platforms,weapons,unitData;
    private readonly Dictionary<(Type,string),MemberInfo?> members=new Dictionary<(Type,string),MemberInfo?>();
    private static readonly string[] Sections={"overview","armament","sensors_ew","air_wing","stealth","cost","performance","guidance","effects","service"};
    private const int ListLimit=256;
    private sealed class ReferenceLimit : Exception { }

    public NativeReferenceBook(Assembly game)
    {
        var catalog=game.GetType("SeaPower.EncyclopedicDataManager",true)!;
        var provider=game.GetType("SeaPower.UnitMetadataProvider",true)!;
        var singleton=game.GetType("SeaPower.Singleton`1",true)!;
        (exists,instance)=Singleton(singleton.MakeGenericType(catalog));
        (metadataExists,metadataInstance)=Singleton(singleton.MakeGenericType(provider));
        loaded=RequireProperty(catalog,"UnitsLoaded");platforms=RequireProperty(catalog,"MuseumObjectEntries");weapons=RequireProperty(catalog,"WeaponMuseumEntries");
        unitData=RequireProperty(provider,"UnitData");
    }
    private static (MethodInfo,PropertyInfo) Singleton(Type type) => (
        type.GetMethod("InstanceExists",BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Static,null,new[]{typeof(bool)},null)??throw new MissingMethodException(type.FullName,"InstanceExists"),
        RequireProperty(type,"Instance"));
    private static PropertyInfo RequireProperty(Type type,string name)=>type.GetProperty(name)??throw new MissingMemberException(type.FullName,name);
    private static object? Existing(MethodInfo exists,PropertyInfo instance) => (bool)exists.Invoke(null,new object[]{false})! ? instance.GetValue(null) : null;
    private object? Read(object? value,string name)
    {
        if(value==null)return null;
        var type=value.GetType();var key=(type,name);
        if(!members.TryGetValue(key,out var member))
        {
            const BindingFlags flags=BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance|BindingFlags.DeclaredOnly;
            for(Type? declaring=type;declaring!=null&&member==null;declaring=declaring.BaseType)
                member=(MemberInfo?)declaring.GetProperty(name,flags)??declaring.GetField(name,flags);
            members.Add(key,member);
        }
        return member is PropertyInfo property ? property.GetValue(value) : member is FieldInfo field ? field.GetValue(value) : null;
    }
    private static string? Text(object? value) => value as string;
    private static bool Same(string? left,string? right) => string.Equals(left,right,StringComparison.OrdinalIgnoreCase);
    private static string? Folder(object entry) => entry.GetType().Name switch
    {
        "MuseumSurfaceEntry" or "MuseumSubSurfaceEntry" => "vessels", "MuseumAircraftEntry" => "aircraft", "MuseumLandEntry" => "land_units",
        "MuseumBiologicEntry" => "biologic", "MuseumWeaponEntry" => "ammunition", _ => null
    };
    private static string SnakeName(string name) => Regex.Replace(name,"(?<=[a-z0-9])([A-Z])","_$1").ToLowerInvariant();
    private object? Scalar(object? value)
    {
        if(value is string text) {if(text.Length>16384)throw new ReferenceLimit();return text.Length==0?null:text;}
        if(value is bool||value is int||value is long||value is uint)return value;
        if(value is float f && !float.IsNaN(f)&&!float.IsInfinity(f))return Math.Round((double)f,4);
        if(value is double d && !double.IsNaN(d)&&!double.IsInfinity(d))return Math.Round(d,4);
        if(value is Enum)return value.ToString();
        return null;
    }
    private Dictionary<string,object?> Fields(object? value,string names)
    {
        var row=new Dictionary<string,object?>();
        foreach(var name in names.Split(' '))
            if(Scalar(Read(value,name)) is object scalar)row[SnakeName(name.TrimStart('_'))]=scalar;
        return row;
    }
    private void Units(Dictionary<string,object?> row,object value,string unit,string suffix,string names)
    {
        foreach(var name in names.Split(' '))
            if(Scalar(Read(Read(value,name),unit)) is object number)row[SnakeName(name)+suffix]=number;
    }
    private static IEnumerable<object> Values(object? value)
    {
        if(value is not IEnumerable data || value is string)yield break;
        int i=0;
        foreach(object? item in data){if(++i>ListLimit)throw new ReferenceLimit();if(item!=null)yield return item;}
    }
    private Dictionary<string,object?> Map(object? value,Func<object,object?> project)
    {
        var row=new Dictionary<string,object?>();
        foreach(var entry in Values(value))if(Read(entry,"Key") is string name && Read(entry,"Value") is object v)row[name]=project(v);
        return row;
    }
    private object?[] Scalars(object? value) => Values(value).Select(Scalar).Where(v=>v!=null).ToArray();
    private string? Id(object entry)
    {
        var folder=Folder(entry);var name=Text(Read(entry,"IniRef"));
        if(folder==null||name==null||!Regex.IsMatch(name,"^[a-zA-Z0-9_.-]+$"))return null;
        int variant=(int?)Read(entry,"VariantIndex")??0;
        return folder+":"+name.ToLowerInvariant()+(variant>0?":"+variant.ToString(CultureInfo.InvariantCulture):"");
    }
    private Dictionary<string,object?> Link(object entry)
    {
        var row=Fields(entry,"DisplayName DisplayClassName CategoryKey VariantIndex PredefinedLoadoutVariant");
        if(Id(entry) is string id)row["reference_id"]=id;
        return row;
    }
    internal static string AmmoId(string code) => "ammunition:"+code.ToLowerInvariant();
    private object? Metadata(string folder,string code)
    {
        object? provider=Existing(metadataExists,metadataInstance);
        if(provider==null||unitData.GetValue(provider) is not IDictionary data)return null;
        return Read(data[(folder,code)],"Item2");
    }
    private object Alternatives(object? pairs) => Values(pairs).Select(pair=>new Dictionary<string,object?> {
        ["from_year"]=Scalar(Read(pair,"Item1")),["reference_id"]=AmmoId(Text(Read(pair,"Item2"))??"")}).ToArray();
    private object Ammunition(object? data) => Map(data,v=>Scalar(v)).Select(p=>new Dictionary<string,object?> { ["reference_id"]=AmmoId(p.Key),["reference_rounds"]=p.Value }).ToArray();
    private object Mount(object mount)
    {
        var row=Fields(mount,"DisplayName TypeText MountsText FireRateText ReloadText FireChannelsText DispersionText AmmunitionText");
        Units(row,mount,"InNauticalMiles","_nmi","AaRange");
        row["ammunition_reference_ids"]=Values(Read(mount,"AmmoRefs")).OfType<string>().OrderBy(x=>x,StringComparer.Ordinal).Select(AmmoId).ToArray();
        row["fire_control"]=Values(Read(mount,"FireControlParts")).Select(part=>Fields(part,"Text SuffixText")).ToArray();
        if(Read(mount,"DetailEntry") is object details)
            row["system_detail"]=Fields(details,"DisplayName LongName KindText FireRate RoundsLoaded ReloadTime ReloadText BurstText SalvoText SalvoFireTime PreLaunchDelay HorizontalSpeed VerticalSpeed IsRotatable IsCiws WeaponsPerContainer MissileInterceptChance AircraftInterceptChance AmmunitionText DispersionText");
        return row;
    }
    private object Sensor(object sensor)
    {
        var row=Fields(sensor,"DisplayName Type TypeText GroupKind FireControlGradeText FireControlGainText FireControlStartingSolutionText TargetChannels WeaponChannels CanDetectAir CanDetectSurface LookDownApplicable Frequency SonarFrequency SonarType OutputPower Gain PeakPower ActiveGain JamChannels JamChanceText CanDeceive");
        Units(row,sensor,"InNauticalMiles","_nmi","AirRangeSmall AirRangeLarge SurfaceRangeSmall SurfaceRangeLarge LandRange MinRange MaxRange LookDownMaxRange PassiveRangeCalculated PassiveRangeLoud PassiveRangeQuiet ActiveRangeCalculated");
        Units(row,sensor,"InFeet","_ft","MinAltitude MaxAltitude");
        row["frequencies"]=Scalars(Read(sensor,"Frequencies"));
        row["facts"]=Values(Read(sensor,"DetailFacts")).Select(fact=>Fields(fact,"Label Value")).ToArray();
        return row;
    }
    private Dictionary<string,object?> Platform(object entry,string section)
    {
        var row=new Dictionary<string,object?>();
        bool Include(string s)=>section.Length==0||section==s;
        object? meta=(Include("armament")||Include("stealth")||Include("cost"))?Metadata(Folder(entry)!,Text(Read(entry,"IniRef"))!):null;
        if(Include("overview"))
        {
            var overview=Fields(entry,"DisplayName DisplayClassName Description Nation EncyclopediaTag ServiceEntryDate ServiceExitDate KeyLength KeyWidth WidthLabel Mass MassLabel MassUnit Speed Range MaxDepth BombingAccuracyText BadWeatherBombingAccuracyText");
            overview["facts"]=Values(Read(entry,"DetailFacts")).Select(fact=>Fields(fact,"Label Value")).ToArray();row["overview"]=overview;
        }
        if(Include("armament"))row["armament"]=new Dictionary<string,object?> {
            ["mounts"]=Values(Read(entry,"WeaponSystemEntries")).Select(Mount).ToArray(),
            ["mounts_by_loadout"]=Map(Read(entry,"LoadoutWeaponSystemEntries"),v=>Values(v).Select(Mount).ToArray()),
            ["weapon_references"]=Values(Read(entry,"WeaponEntries")).Where(Published).Select(Link).ToArray(),
            ["date_alternatives"]=Map(Read(entry,"DateBasedAlternatives"),Alternatives),
            ["pod_ammunition_by_loadout"]=Map(Read(entry,"LoadoutPodAmmunition"),Ammunition),
            ["loadouts"]=Values(Read(meta,"_loadouts")).Select(p=>Read(p,"Value")).OfType<object>().Select(loadout=>{
                var load=Fields(loadout,"Name DisplayName DisplayNameWithServiceYear DisplayReadyUpDuration CombatRadiusText");
                load["ammunition"]=Ammunition(Read(loadout,"AmmunitionAmounts"));load["date_alternatives"]=Map(Read(loadout,"DateBasedAlternatives"),Alternatives);return load;
            }).ToArray()};
        if(Include("sensors_ew"))row["sensors_ew"]=new Dictionary<string,object?> {
            ["systems"]=Values(Read(entry,"SensorEntries")).Select(Sensor).ToArray(),
            ["field_of_view_by_system"]=Map(Read(entry,"SensorFieldOfViewByRef"),Scalar),
            ["sensor_indices_removed_by_loadout"]=Map(Read(entry,"LoadoutSensorsToRemove"),Scalars)};
        if(Include("air_wing"))row["air_wing"]=new Dictionary<string,object?> {
            ["aircraft"]=Values(Read(entry,"AircraftEntries")).Where(Published).Select(Link).ToArray(),["reference_counts"]=Map(Read(entry,"AircraftCounts"),Scalar)};
        if(Include("stealth")&&Read(meta,"_sensorData") is object data)
        {
            var stealth=Fields(data,"_minRCS _maxRCS _irSignatureValue _baseNoise _flowNoise _cavitationNoise _creepSpeedKts _aspectNoiseDeltaDB _propellerType _shaftsCount _bladesCount _electricFrequency _machineryRaftingGeneration _hasPrairie _isLowMagnetic _isCamouflaged");
            if(stealth.Count>0)row["stealth"]=stealth;
        }
        if(Include("cost")&&meta!=null)row["cost"]=new Dictionary<string,object?> {
            ["definition_cost_fields"]=Fields(meta,"_unitCostValue _taskForceCost"),["task_force_cost_by_loadout"]=Map(Read(meta,"_taskForceLoadoutCosts"),Scalar),
            ["task_force_cost_by_variant"]=Map(Read(meta,"_taskForceVariantCosts"),Scalar),["ammunition_cost_shares_by_loadout"]=Map(Read(meta,"_taskForceAmmoCostShares"),v=>Map(v,Scalar))};
        return row;
    }
    private Dictionary<string,object?> Weapon(object entry,string section)
    {
        var row=new Dictionary<string,object?>();
        bool Include(string s)=>section.Length==0||section==s;
        if(Include("overview"))row["overview"]=Fields(entry,"DisplayName LongName Description Type MissileSubType TargetType SecondaryTargetType HasSecondaryTargetType LandAttackMode IsAirLaunched IsContainer");
        if(Include("performance"))
        {
            var perf=Fields(entry,"HasSpeedProfiles SpeedProfiles GunDispersionMrad");
            Units(perf,entry,"InNauticalMiles","_nmi","MinLaunchRange MaxLaunchRange GunAaRange MaxSeekerRange");
            Units(perf,entry,"InFeet","_ft","MinLaunchAltitude MaxLaunchAltitude MinAttackAltitude MaxAttackAltitude MaxDepth");
            Units(perf,entry,"InKnots","_knots","MaxVelocity");row["performance"]=perf;
        }
        if(Include("guidance"))
        {
            var guidance=Fields(entry,"GuidanceType GuidanceTypeText SecondaryPassiveRadarGuidanceType IsWireGuidedTorpedo WireControlsDepth NightVisionLevel HasDayOnlySeeker RequiresCrewVision JamResistanceText ChaffResistanceText DecoySpoofChanceText");
            guidance["midcourse"]=Fields(Read(entry,"MidCourseCorrection"),"Index IsNone IsRadioCommand IsWireGuided IsDatalink RequiresConnection RequiresSearchSensor");
            Units(guidance,entry,"InFeet","_ft","WireMinClearance");Units(guidance,entry,"InKnots","_knots","WirePlatformBreakSpeed WireTorpedoBreakSpeed");row["guidance"]=guidance;
        }
        if(Include("effects"))
        {
            var effects=Fields(entry,"WarheadType FuzeType PenetrationValue ImpactSize WarheadPower BlastRadiusFeet");
            effects["hit_chances"]=Values(Read(entry,"HitChances")).Select(c=>Fields(c,"TargetName TargetDescription ChanceText")).ToArray();
            if(Read(entry,"SubAmmoContainerIniRef") is string code && code.Length>0)effects["submunition_reference_id"]=AmmoId(code);
            row["effects"]=effects;
        }
        if(Include("service"))row["service"]=Fields(entry,"IocDate FocDate ServiceMilestonesText ServiceMilestonesTooltip");
        if(Include("cost"))row["cost"]=Fields(entry,"AmmoPointsCost AccountableAmmunitionCategory");
        return row;
    }
    private bool Published(object entry) => Read(entry,"HiddenInEncyclopedia") is false && Read(entry,"IsGroupNode") is not true && Id(entry)!=null;

    public Dictionary<string,object?> Lookup(ReferenceRequest request)
    {
        var row=new Dictionary<string,object?> { ["request_id"]=request.RequestId,["source"]="sea_power_resolved_encyclopedia" };
        Dictionary<string,object?> Status(string status){row["status"]=status;return row;}
        object? catalog=Existing(exists,instance);
        if(catalog==null||loaded.GetValue(catalog) is not true)return Status("reference_unavailable");
        var name=request.Name?.Trim();var id=request.ReferenceId?.Trim();var section=request.Section??"";
        if(string.IsNullOrEmpty(name)==string.IsNullOrEmpty(id) || request.Kind is not (null or "platform" or "weapon") ||
            section.Length>0&&!Sections.Contains(section,StringComparer.Ordinal))return Status("invalid_query");
        // The game publishes definition collections independently of the visible encyclopedia panel.
        var matches=new List<object>();int scanned=0;
        foreach(var book in new[]{platforms,weapons})
        {
            if(request.Kind=="weapon"&&book==platforms||request.Kind=="platform"&&book==weapons||id!=null&&id.StartsWith("ammunition:",StringComparison.OrdinalIgnoreCase)!=(book==weapons))continue;
            if(book.GetValue(catalog) is not IEnumerable entries)continue;
            foreach(var entry in entries)
            {
                if(++scanned>8192)return Status("reference_unavailable");
                if(entry==null)continue;
                if(id!=null ? Same(id,Id(entry)) : Same(name,Text(Read(entry,"DisplayName")))||Same(name,Text(Read(entry,"DisplayClassName"))))
                    if(Published(entry))matches.Add(entry);
            }
        }
        if(matches.Count==0)return Status("not_found");
        // A class name often matches all named hull variants; the class entry is the reference default.
        var exact=matches.Where(e=>Same(name,Text(Read(e,"DisplayName")))||((int?)Read(e,"VariantIndex")??0)<=0).ToArray();
        if(id==null&&exact.Length>0)matches=exact.ToList();
        var unique=matches.GroupBy(e=>Id(e),StringComparer.Ordinal).Select(g=>g.OrderBy(e=>Read(e,"IsLoadoutUnit") is true).First()).ToArray();
        if(unique.Length>1){row["candidates"]=unique.Take(12).Select(Link).ToArray();row["candidate_count"]=unique.Length;return Status("ambiguous");}
        var selected=unique[0];var weapon=Folder(selected)=="ammunition";
        try
        {
            var card=Link(selected);card["kind"]=weapon?"weapon":"platform";
            var projected=weapon?Weapon(selected,section):Platform(selected,section);
            if(section.Length>0&&!projected.ContainsKey(section))return Status("section_unavailable");
            card["sections"]=projected;
            row["coverage"]="resolved_catalog_fields";row["scope"]="nominal_definition";
            row["unavailable_details"]=weapon?new[]{"ui_computed_range_and_flight_path_charts"}:new[]{"ui_computed_noise_charts","ui_computed_cost_factor_breakdown","ui_resolved_single_loadout_display"};
            row["reference"]=card;return Status("found");
        }
        catch(ReferenceLimit){row["sections"]=Sections;return Status("reference_too_large");}
    }
}
