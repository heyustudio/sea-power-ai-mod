using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

/// <summary>Owned native controls, without selected objects or tactical permission rules.</summary>
public sealed class NativePlatformControls
{
    // Sea Power's native towed-system deploy check converts these stored values before comparing them to knots.
    private const float TowedDeploySpeedToKnots=130.6266f;
    private readonly NativePlayerObservationSource source;
    private readonly Member parameters,sensors,speed,commandSpeed,maximumSpeed,emcon,on,label,text,boolValue,weaponStatus,vesselParameters,telegraphSpeeds,previousTelegraph;
    private readonly Member controllable,hasControl,destroyed,towedSonars,isTowed,parentTowed,towedState,minimumDeploySpeed,maximumDeploySpeed;
    private readonly MethodInfo deployConditions;
    private readonly NativeSensorModes sensorModes;
    private readonly NativeRadarRoles radarRoles;
    private readonly NativeFormationRoster formationRoster;
    private readonly MethodInfo knots,setSpeed,setTelegraph,setEmcon,enable,disable,setWeaponStatus,overrideRelation,readRelation;
    private readonly Member visualSensors,ecmSystems,currentOrder,orderValue,orderType,contactTarget;
    private readonly ConstructorInfo makePoint,jamAtPoint;
    private readonly MethodInfo setOrderValue;
    private readonly object identify;
    private readonly Member ecm,inoperable,ecmParams,ecmType,orderTarget;
    private readonly object noOrder;
    private readonly MethodInfo ceaseJamming;
    private readonly Member pointTargeted,jamPosition,jamTarget;
    private readonly Dictionary<string,(object Order,object Target)> identification=new Dictionary<string,(object,object)>(StringComparer.Ordinal);
    private readonly Dictionary<string,List<(object Emitter,object Controller,object Point)>> orderedJam=new(StringComparer.Ordinal);
    public NativeCompanionOrders? Companion {get;set;}
    public NativePlatformControls(Assembly game,NativePlayerObservationSource source)
    {
        this.source=source;
        Type actor=game.GetType("SeaPower.ObjectBase",true)!,request=game.GetType("SeaPower.SpeedRequest",true)!,sensor=game.GetType("SeaPower.SensorSystem",true)!,system=game.GetType("SeaPower.BaseSystem",true)!;
        formationRoster=new NativeFormationRoster(source,actor);
        parameters=Bind(actor,"_obp");sensors=Bind(parameters.ValueType,"_sensorSystems");
        controllable=Bind(actor,"IsControllable");hasControl=Bind(actor,"HasControl");destroyed=Bind(actor,"IsDestroyed");
        towedSonars=Bind(parameters.ValueType,"_towedSonarSystems");isTowed=Bind(sensor,"IsTowedSensor");parentTowed=Bind(sensor,"_parentTowedSystem");
        towedState=Bind(parentTowed.ValueType,"TowedSystemState");
        deployConditions=system.GetMethod("getTowedSystemDeployConditions",BindingFlags.Instance|BindingFlags.Public|BindingFlags.NonPublic,null,Type.EmptyTypes,null)
            ?? throw new MissingMethodException("fitted_sensor_deploy_conditions");
        minimumDeploySpeed=Bind(deployConditions.ReturnType,"_minTowedSystemDeploySpeed");maximumDeploySpeed=Bind(deployConditions.ReturnType,"_maxTowedSystemDeploySpeed");
        sensorModes=new NativeSensorModes(game);
        radarRoles=new NativeRadarRoles(game,actor,parameters.ValueType);
        vesselParameters=Bind(game.GetType("SeaPower.Vessel",true)!,"VP");telegraphSpeeds=Bind(vesselParameters.ValueType,"_telegraphVelocities");previousTelegraph=Bind(actor,"_previousTelegraphSetting");
        speed=Bind(actor,"Speed");commandSpeed=Bind(speed.ValueType,"CommandSpeedInKnots");maximumSpeed=Bind(actor,"MaxForwardSpeedInKnots");
        emcon=Bind(actor,"Emcon");boolValue=Bind(emcon.ValueType,"Value");weaponStatus=Bind(actor,"_weaponStatus");
        setWeaponStatus=actor.GetMethod("SetWeaponStatus",new[]{weaponStatus.ValueType,typeof(bool)}) ?? throw new MissingMethodException("native_weapon_posture");
        on=Bind(system,"IsOn");label=Bind(system,"DisplayName");text=Bind(label.ValueType,"Value");
        knots=request.GetMethod("Knots",new[]{typeof(float)})!;
        setSpeed=actor.GetMethod("SetSpeedCommand",new[]{request.MakeByRefType()})!;
        setTelegraph=actor.GetMethod("setTelegraph",new[]{typeof(int)})!;
        setEmcon=actor.GetMethod("setEMCON",new[]{typeof(bool),typeof(bool)})!;
        enable=sensor.GetMethod("Enable",new[]{typeof(bool),typeof(bool)})!;disable=sensor.GetMethod("Disable",new[]{typeof(bool)})!;
        if (knots==null || setSpeed==null || setTelegraph==null || setEmcon==null || enable==null || disable==null) throw new MissingMethodException("platform_controls");
        visualSensors=Bind(parameters.ValueType,"_visualSensors");ecmSystems=Bind(parameters.ValueType,"_ecmSystems");
        Type jammer=ecmSystems.ValueType.GetGenericArguments()[0];inoperable=Bind(system,"Inoperable");
        ecm=Bind(jammer,"_ecm");ecmParams=Bind(ecm.ValueType,"_ep");ecmType=Bind(ecmParams.ValueType,"_type");
        pointTargeted=Bind(jammer,"_geoPositionTargeted");jamPosition=Bind(jammer,"_associatedTargetPosition");jamTarget=Bind(jammer,"_associatedTarget");
        currentOrder=Bind(actor,"CurrentOrder");orderValue=Bind(currentOrder.ValueType,"Value");orderType=Bind(orderValue.ValueType,"OrderType");
        Type plot=game.GetType("SeaPower.Vehicle",true)!;
        contactTarget=Bind(plot,"Object");identify=Enum.Parse(orderType.ValueType,"Identify");
        orderTarget=Bind(orderValue.ValueType,"TargetUnit");noOrder=Enum.Parse(orderType.ValueType,"None");
        readRelation=plot.GetMethod("CurrentRelationship",Type.EmptyTypes) ?? throw new MissingMethodException("native_plot_relationship");
        overrideRelation=plot.GetMethod("OverrideRelationship",new[]{readRelation.ReturnType}) ?? throw new MissingMethodException("native_mark_contact");
        Type geo=game.GetType("SeaPower.GeoPosition",true)!;
        makePoint=geo.GetConstructor(new[]{typeof(double),typeof(double),typeof(double)}) ?? throw new MissingMethodException("platform_geo_point");
        jamAtPoint=game.GetType("SeaPower.JamTask",true)!.GetConstructor(new[]{actor,actor,geo,typeof(bool),typeof(bool)}) ?? throw new MissingMethodException("native_jam_point");
        setOrderValue=orderValue.ValueType.GetMethod("SetOrderValue",new[]{orderType.ValueType,actor,geo}) ?? throw new MissingMethodException("native_order_value");
        // This is the per-emitter method called by the stock unit-wide stop.
        ceaseJamming=ecm.ValueType.GetMethod("ceaseOffensiveJam",BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance,null,Type.EmptyTypes,null) ?? throw new MissingMethodException("native_cancel_jamming");
    }
    private static Member Bind(Type type,string name)=>NativePlayerObservationSource.Bind(type,name);
    private object? Actor(long scene,string actor)
    {
        if (source.SurfaceEngagementMode!=NativeSurfaceEngagement.PlatformMode || !source.CommandsSurfaceActor(scene,actor) ||
            source.ResolveControlledActor(scene,actor) is not object value || (bool)destroyed.Read(value)! ||
            !(bool)controllable.Read(value)! || !(bool)hasControl.Read(value)!) return null;
        return (source.CommandsOwnedPlatform(scene) ? source.Kind(value)!=UnitKind.Unknown : source.IsSurfaceShip(value)) ? value : null;
    }
    private IEnumerable<(string Id,object Device)> Sensors(object actor)
    {
        object? p=parameters.Read(actor);if (p==null) yield break;
        var seen=new HashSet<object>(NativePlayerObservationSource.IdentityComparer.Instance);
        foreach (var (member,prefix) in new[]{(sensors,"sensor-"),(towedSonars,"sensor-tow-")})
        {
            if (member.Read(p) is not IList list) continue;
            for (int i=0;i<Math.Min(64,list.Count) && seen.Count<64;i++)
                if (list[i] is object system && seen.Add(system)) yield return (prefix+i,system);
        }
    }
    private PlatformSetting SensorSetting(string id,object device)
    {
        string? name=label.Read(device) is object display ? text.Read(display) as string : null;
        bool powered=on.Read(device) is object power && (bool)boolValue.Read(power)!;
        bool deployment=(bool)isTowed.Read(device)!;
        bool operable=Operable(device) && !radarRoles.IsRadar(device);
        var setting=new PlatformSetting {SettingId=id,Label=ContractValidation.DisplayText(name) ? name! : "Sensor",
            Value=powered ? "on" : "off",Choices=operable ? deployment ? new[]{"deploy","retract"} : new[]{"on","off"} : Array.Empty<string>()};
        if (!deployment) return setting;
        setting.Powered=powered;
        object? state=parentTowed.Read(device) is object tow ? towedState.Read(tow) : null;
        setting.Value=state is Enum value && Enum.IsDefined(value.GetType(),value) ? value.ToString().ToLowerInvariant() : "unknown";
        if (deployConditions.Invoke(device,null) is object limits &&
            NativePlayerObservationSource.FiniteNumber(minimumDeploySpeed.Read(limits)) is double minimum && minimum>=0 &&
            NativePlayerObservationSource.FiniteNumber(maximumDeploySpeed.Read(limits)) is double maximum && maximum>=minimum)
        {
            setting.MinimumDeployKnots=Math.Round((float)minimum*TowedDeploySpeedToKnots);
            setting.MaximumDeployKnots=Math.Round((float)maximum*TowedDeploySpeedToKnots);
        }
        return setting;
    }
    private bool Powered(object device)=>on.Read(device) is object power && (bool)boolValue.Read(power)!;
    private bool Operable(object device)=>inoperable.Read(device) is object condition && !(bool)boolValue.Read(condition)!;
    private const string SensorGroupPrefix="sensor-group-", ActiveSonarGroup="sensor-group-active-sonar";

    // Unknown device types retain their explicit control instead of being swept into an unrelated switch.
    private (string Id,string Label)? PowerGroup(object device)
    {
        if ((bool)isTowed.Read(device)!) return null; // Physical deployment is not a power group.
        return device.GetType().Name switch
        {
            "SensorSystemSonar"=>("sonar","Sonar power"),
            "SensorSystemESM"=>("esm","ESM"),
            "SensorSystemECM"=>("ecm","ECM power"),
            "SensorSystemVisual"=>("optics","Optics"),
            "SensorSystemMAD"=>("mad","Magnetic anomaly detection"),
            "SensorSystemLaserDesignator"=>("laser","Laser designator power"),
            "SensorSystemRadar"=>("other-radar","Other radars"),
            _=>null
        };
    }

    private void ProjectSensorSettings(object actor,List<PlatformSetting> settings)
    {
        var groups=new Dictionary<string,(string Label,int On,int Total,bool Writable)>(StringComparer.Ordinal);
        var details=new List<PlatformSetting>();
        object? fitted=parameters.Read(actor);
        void Tally(string id,string label,bool active,bool writable)
        {
            groups.TryGetValue(id,out var prior);
            groups[id]=(label,prior.On+(active ? 1 : 0),prior.Total+1,prior.Writable || writable);
        }
        foreach (var (id,device) in Sensors(actor))
        {
            var sensor=SensorSetting(id,device);details.Add(sensor);
            var mode=sensorModes.SonarMode(sensor,device,Powered(device));if (mode!=null) details.Add(mode);
            if (PowerGroup(device) is not { } group) continue;
            sensor.CoveredBySensorGroup=true;
            if (!radarRoles.IsRadar(device) || !radarRoles.IsSearchRadar(fitted,device))
                Tally(SensorGroupPrefix+group.Id,group.Label,sensor.Value=="on",sensor.Choices.Length>0);
            if (sensorModes.ActiveSonar(device) is bool active)
            {
                if (mode!=null) mode.CoveredBySensorGroup=true;
                Tally(ActiveSonarGroup,"Active sonar",sensor.Value=="on" && active,mode?.Choices.Length>0);
            }
        }
        foreach (var entry in groups)
        {
            var group=entry.Value;
            settings.Add(new PlatformSetting {SettingId=entry.Key,Label=group.Label,Value=group.On==0 ? "off" : group.On==group.Total ? "on" : "mixed",
                Choices=group.Writable ? new[]{"on","off"} : Array.Empty<string>()});
        }
        // Keep useful deployable/exception rows ahead of diagnostics if we reach the existing wire bound.
        foreach (bool covered in new[]{false,true})
            foreach (var detail in details)
                if (settings.Count<66 && detail.CoveredBySensorGroup==covered) settings.Add(detail);
    }

    private bool ApplySensorGroup(object actor,string id,string? value)
    {
        if (value!="on" && value!="off") return false;
        bool applied=false;
        foreach (var (_,device) in Sensors(actor))
        {
            if (!Operable(device) || PowerGroup(device) is not { } group || radarRoles.IsRadar(device)) continue;
            if (id==ActiveSonarGroup)
                applied|=sensorModes.TrySetSonarMode(device,Powered(device),value=="on" ? "active" : "passive");
            else if (id==SensorGroupPrefix+group.Id)
            {
                if (value=="on") enable.Invoke(device,new object[]{false,false});else disable.Invoke(device,new object[]{false});
                applied=true;
            }
        }
        return applied;
    }
    private object? Order(object actor)=>currentOrder.Read(actor) is object order ? orderValue.Read(order) : null;
    private bool CanIdentify(object actor,object? order)=>order!=null && Convert.ToInt32(orderType.Read(order),CultureInfo.InvariantCulture)==0 &&
        parameters.Read(actor) is object p && visualSensors.Read(p) is IList visual && visual.Count>0;
    private IList? Emitters(object actor)=>parameters.Read(actor) is object p ? ecmSystems.Read(p) as IList : null;
    private object? EligibleController(object? emitter)=>emitter!=null && Powered(emitter) && Operable(emitter) &&
        ecm.Read(emitter) is object controller && ecmParams.Read(controller) is object config &&
        Convert.ToInt32(ecmType.Read(config),CultureInfo.InvariantCulture) is 1 or 2 ? controller : null;
    private bool CanJam(object actor)
    {
        if (Emitters(actor) is IList emitters) foreach (object? emitter in emitters) if (EligibleController(emitter)!=null) return true;
        return false;
    }
    private bool AtPoint(object emitter,object point)=>(bool)pointTargeted.Read(emitter)! && jamTarget.Read(emitter)==null && Equals(jamPosition.Read(emitter),point);
    private bool CheckPointJams(string id,object actor,bool stop=false)
    {
        if (!orderedJam.TryGetValue(id,out var owned)) return false;
        var fitted=Emitters(actor);bool matched=false;
        for (int i=owned.Count-1;i>=0;i--)
        {
            var jam=owned[i];
            if (fitted?.Contains(jam.Emitter)==true && ReferenceEquals(ecm.Read(jam.Emitter),jam.Controller) && AtPoint(jam.Emitter,jam.Point))
            {
                matched=true;if (!stop) continue;
                ceaseJamming.Invoke(jam.Controller,null);
            }
            owned.RemoveAt(i); // Consumed, no longer fitted, stopped, or retasked outside the bridge.
        }
        if (owned.Count==0) orderedJam.Remove(id);
        return matched;
    }
    private bool StartPointJam(string id,object actor,object point)
    {
        if (Emitters(actor) is not IList emitters) return false;
        bool eligible=false;var candidates=new List<(object Emitter,object Controller,object Point)>();
        foreach (object emitter in emitters) if (EligibleController(emitter) is object controller)
        {
            eligible=true;
            if (!AtPoint(emitter,point)) candidates.Add((emitter,controller,point)); // Do not claim pre-existing work at the same point.
        }
        if (!eligible) return false;
        CheckPointJams(id,actor);
        jamAtPoint.Invoke(new[]{actor,null,point,(object)false,true});
        CheckPointJams(id,actor); // Retire any previously owned points displaced by the new order.
        foreach (var jam in candidates) if (AtPoint(jam.Emitter,point))
        {
            if (!orderedJam.TryGetValue(id,out var owned)) orderedJam.Add(id,owned=new());
            owned.Add(jam);
        }
        return true;
    }
    private bool OwnVisualOrder(string id,object actor)
    {
        if (!identification.TryGetValue(id,out var issued)) return false;
        if (ReferenceEquals(Order(actor),issued.Order) && Equals(orderType.Read(issued.Order),identify) &&
            ReferenceEquals(orderTarget.Read(issued.Order),issued.Target)) return true;
        // The game can reuse this order slot. Once a replacement is seen, a later similar order isn't ours.
        identification.Remove(id);return false;
    }
    private object Position(GeoPoint p)=>makePoint.Invoke(new object[]{p.LatitudeDegrees,p.LongitudeDegrees,0d});
    public void ProjectCapabilities(ObservationEnvelope row)
    {
        foreach (var unit in row.OwnUnits)
        {
            object? actor=Actor(row.SceneGeneration,unit.ActorId);if (actor==null) continue;
            var settings=new List<PlatformSetting> {
                new PlatformSetting {SettingId="emcon",Label="Emission control",Value=(bool)boolValue.Read(emcon.Read(actor))! ? "on" : "off",Choices=new[]{"on","off"}},
                new PlatformSetting {SettingId="weapons",Label="Weapons posture",Value=Convert.ToString(weaponStatus.Read(actor),CultureInfo.InvariantCulture)!.ToLowerInvariant(),Choices=new[]{"tight","free","hold"}}};
            settings.AddRange(radarRoles.Settings(parameters.Read(actor),Powered,Operable));
            if (sensorModes.SnorkelSetting(actor) is PlatformSetting snorkelSetting) settings.Add(snorkelSetting);
            ProjectSensorSettings(actor,settings);
            unit.PlatformControls=new PlatformControls {CommandSpeedKnots=speed.Read(actor) is object state ? NativePlayerObservationSource.FiniteNumber(commandSpeed.Read(state)) : null,Settings=settings.ToArray(),
                CanVisualIdentify=CanIdentify(actor,Order(actor)),CanJam=CanJam(actor),CanCancelAction=OwnVisualOrder(unit.ActorId,actor) | CheckPointJams(unit.ActorId,actor)};
            if(source.CommandsOwnedPlatform(row.SceneGeneration)&&formationRoster.TryRead(actor,out var roster))
                unit.NativeFormation=new NativeFormationState {MemberIds=roster};
            if (unit.Kind==UnitKind.Surface)
            {
                unit.MaximumSpeedKnots=Convert.ToDouble(maximumSpeed.Read(actor),CultureInfo.InvariantCulture);
                unit.Speed=new ActionCapability {Availability=Availability.Eligible,Reason=CapabilityReason.Supported};
            }
        }
    }
    public bool TryApply(CommandEnvelope command,out string reason)
    {
        if(command.FormationMemberIds!=null)return TryApplyFormation(command,out reason);
        if (Companion!=null && NativeCompanionOrders.Handles(command.SettingId)) return Companion.Apply(command,out reason);
        reason="platform_actor_unavailable";
        object? actor=command.Kind==CommandKind.SetSpeed && source.CommandsOwnedPlatform(command.SceneGeneration) ?
            source.ResolveControlledActor(command.SceneGeneration,command.ActorId) : Actor(command.SceneGeneration,command.ActorId);
        if (actor==null) return false;
        if (command.Kind==CommandKind.SetSpeed)
        {
            if (source.IsSurfaceShip(actor))
            {
                // Surface alignment/collision exit restores the native telegraph, not a
                // prior Knots request. Preserve the same intent as a normal ship order.
                var table=telegraphSpeeds.Read(vesselParameters.Read(actor)) as float[];
                if (table==null || table.Length<2 || table.Length>32) {reason="native_telegraph_unavailable";return false;}
                int nearest=0;double error=double.PositiveInfinity;
                for (int i=0;i<table.Length;i++)
                {
                    double candidate=Math.Abs(table[i]-command.SpeedKnots!.Value);
                    if (candidate<error) {nearest=i;error=candidate;}
                }
                int step=nearest-1;
                setTelegraph.Invoke(actor,new object[]{step});previousTelegraph.Write(actor,step);
            }
            setSpeed.Invoke(actor,new[]{knots.Invoke(null,new object[]{(float)command.SpeedKnots!.Value})});
            reason="native_speed_order_returned_not_motion_proof";return true;
        }
        string? value=command.SettingValue;
        if (command.SettingId=="cancel-action")
        {
            if (value=="visual_identify" && OwnVisualOrder(command.ActorId,actor))
            {
                setOrderValue.Invoke(identification[command.ActorId].Order,new[]{noOrder,null,makePoint.Invoke(new object[]{0d,0d,0d})});
                identification.Remove(command.ActorId);
            }
            else if (value=="jam") {if (!CheckPointJams(command.ActorId,actor,stop:true)) {reason="no_matching_owned_action";return false;}}
            else {reason="no_matching_owned_action";return false;}
        }
        else if (command.SettingId=="mark-contact")
        {
            if (!source.TryResolveCurrentReportedVehicle(command.SceneGeneration,command.TrackId!,out var plot))
            {reason="current_side_contact_required";return false;}
            object relation=Enum.Parse(readRelation.ReturnType,value!,true);
            overrideRelation.Invoke(plot,new[]{relation});
            if (!Equals(readRelation.Invoke(plot,null),relation)) {reason="native_contact_mark_not_applied";return false;}
        }
        else if (command.SettingId=="visual-identify")
        {
            object? order=Order(actor);
            if (!CanIdentify(actor,order)) {reason="native_visual_identification_unavailable";return false;}
            if (!source.TryResolveReportedContact(command.SceneGeneration,command.TrackId!,out var plot,out var estimate,out _) || !(contactTarget.Read(plot) is object target))
            {reason="native_visual_contact_unavailable";return false;}
            setOrderValue.Invoke(order,new[]{identify,target,Position(estimate!)});
            identification[command.ActorId]=(order!,target);
        }
        else if (command.SettingId=="jam-point")
        {
            if (!StartPointJam(command.ActorId,actor,Position(command.Waypoints![0]))) {reason="native_jammer_unavailable";return false;}
        }
        else if (command.SettingId=="weapons")
        {
            if (value!="tight" && value!="free" && value!="hold") {reason="unknown_setting_value";return false;}
            setWeaponStatus.Invoke(actor,new[]{Enum.Parse(weaponStatus.ValueType,value,true),(object)false});
        }
        else if (command.SettingId=="emcon")
        {
            if (value!="on" && value!="off") {reason="unknown_setting_value";return false;}
            setEmcon.Invoke(actor,new object[]{value=="on",false});
        }
        else if (command.SettingId=="snorkel")
        {
            if (!sensorModes.TrySetSnorkel(actor,value)) {reason="native_snorkel_setting_unavailable";return false;}
        }
        else if (radarRoles.Handles(command.SettingId))
        {
            if (!radarRoles.Apply(actor,parameters.Read(actor),command.SettingId!,value)) {reason="native_radar_role_unavailable";return false;}
        }
        else if (command.SettingId?.StartsWith(SensorGroupPrefix,StringComparison.Ordinal)==true)
        {
            if (!ApplySensorGroup(actor,command.SettingId,value)) {reason="native_sensor_group_unavailable";return false;}
        }
        else
        {
            foreach (var (id,device) in Sensors(actor)) if (id==command.SettingId || "mode-"+id==command.SettingId)
            {
                if ((bool)boolValue.Read(inoperable.Read(device))!) {reason="fitted_system_inoperable";return false;}
                if (id!=command.SettingId)
                {
                    if (!sensorModes.TrySetSonarMode(device,Powered(device),value)) {reason="native_sonar_mode_unavailable";return false;}
                    reason="native_setting_order_returned_check_observation";return true;
                }
                if (radarRoles.IsRadar(device)) {reason="use_advertised_radar_role";return false;}
                bool deployment=(bool)isTowed.Read(device)!;
                if (deployment ? value!="deploy" && value!="retract" : value!="on" && value!="off") {reason="unknown_setting_value";return false;}
                if (value=="on" || value=="deploy") enable.Invoke(device,new object[]{false,false});else disable.Invoke(device,new object[]{false});
                reason="native_setting_order_returned_check_observation";return true;
            }
            reason="unknown_platform_setting";return false;
        }
        reason="native_setting_order_returned_check_observation";return true;
    }

    private bool TryApplyFormation(CommandEnvelope command,out string reason)
    {
        reason="native_formation_roster_changed";
        if(!source.CommandsOwnedPlatform(command.SceneGeneration)||Actor(command.SceneGeneration,command.ActorId) is not object actor||
            !formationRoster.TryRead(actor,out var ids)||!new HashSet<string>(ids,StringComparer.Ordinal).SetEquals(command.FormationMemberIds!))return false;
        var members=new List<object>();
        foreach(var id in ids)
        {
            if(Actor(command.SceneGeneration,id) is not object member){reason="native_formation_member_unavailable";return false;}
            members.Add(member);
        }
        string idSetting=command.SettingId!,value=command.SettingValue!;
        int applied=0;
        foreach(var member in members)
        {
            if(idSetting=="set-doctrine"&&(value is "hold" or "tight" or "free"))
            {setWeaponStatus.Invoke(member,new[]{Enum.Parse(weaponStatus.ValueType,value,true),(object)false});applied++;}
            else if(idSetting=="emcon"&&(value is "on" or "off"))
            {setEmcon.Invoke(member,new object[]{value=="on",false});applied++;}
            else if(radarRoles.Handles(idSetting))
            {if(radarRoles.Apply(member,parameters.Read(member),idSetting,value))applied++;}
            else if(idSetting.StartsWith(SensorGroupPrefix,StringComparison.Ordinal)&&ApplySensorGroup(member,idSetting,value))applied++;
        }
        reason=applied==0 ? "native_formation_setting_unavailable" : applied==members.Count ?
            "native_formation_setting_ordered_check_observation" : "native_formation_setting_ordered_on_fitted_members";
        return applied>0;
    }
}
