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
    private readonly NativePlayerObservationSource source;
    private readonly Member parameters,sensors,speed,commandSpeed,maximumSpeed,emcon,on,label,text,boolValue,weaponStatus,vesselParameters,telegraphSpeeds,previousTelegraph;
    private readonly MethodInfo knots,setSpeed,setTelegraph,setEmcon,enable,disable,setWeaponStatus,overrideRelation,readRelation;
    private readonly Member visualSensors,ecmSystems,currentOrder,orderValue,orderType,contactTarget;
    private readonly ConstructorInfo makePoint,jamAtPoint;
    private readonly MethodInfo setOrderValue;
    private readonly object identify;
    private readonly Member ecm,inoperable,ecmParams,ecmType,orderTarget;
    private readonly object noOrder;
    private readonly MethodInfo ceaseJamming;
    private readonly Dictionary<string,(object Order,object Target)> identification=new Dictionary<string,(object,object)>(StringComparer.Ordinal);
    private readonly HashSet<string> orderedJam=new HashSet<string>(StringComparer.Ordinal);
    public NativeCompanionOrders? Companion {get;set;}
    public NativePlatformControls(Assembly game,NativePlayerObservationSource source)
    {
        this.source=source;
        Type actor=game.GetType("SeaPower.ObjectBase",true)!,request=game.GetType("SeaPower.SpeedRequest",true)!,sensor=game.GetType("SeaPower.SensorSystem",true)!,system=game.GetType("SeaPower.BaseSystem",true)!;
        parameters=Bind(actor,"_obp");sensors=Bind(parameters.ValueType,"_sensorSystems");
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
        ceaseJamming=actor.GetMethod("CeaseOffensiveJamming",BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance,null,Type.EmptyTypes,null) ?? throw new MissingMethodException("native_cancel_jamming");
    }
    private static Member Bind(Type type,string name)=>NativePlayerObservationSource.Bind(type,name);
    private object? Actor(long scene,string actor)=>source.SurfaceEngagementMode==NativeSurfaceEngagement.PlatformMode && source.CommandsSurfaceActor(scene,actor) &&
        source.ResolveControlledActor(scene,actor) is object value && source.IsSurfaceShip(value) ? value : null;
    private IList Sensors(object actor)
    {
        object? p=parameters.Read(actor);var list=p==null ? null : sensors.Read(p) as IList;
        if (list==null || list.Count>64) throw new InvalidOperationException("platform_sensor_list_unavailable");
        return list;
    }
    private object? Order(object actor)=>orderValue.Read(currentOrder.Read(actor));
    private bool CanIdentify(object actor,object? order)=>order!=null && Convert.ToInt32(orderType.Read(order),CultureInfo.InvariantCulture)==0 &&
        visualSensors.Read(parameters.Read(actor)) is IList visual && visual.Count>0;
    private bool CanJam(object actor)
    {
        if (!(ecmSystems.Read(parameters.Read(actor)) is IList emitters)) return false;
        foreach (object? emitter in emitters)
            if (emitter!=null && (bool)boolValue.Read(on.Read(emitter))! && !(bool)boolValue.Read(inoperable.Read(emitter))! &&
                ecm.Read(emitter) is object controller && ecmParams.Read(controller) is object config &&
                Convert.ToInt32(ecmType.Read(config),CultureInfo.InvariantCulture) is 1 or 2) return true;
        return false;
    }
    private bool OwnVisualOrder(string id,object actor)=>identification.TryGetValue(id,out var issued) && ReferenceEquals(Order(actor),issued.Order) &&
        Equals(orderType.Read(issued.Order),identify) && ReferenceEquals(orderTarget.Read(issued.Order),issued.Target);
    private object Position(GeoPoint p)=>makePoint.Invoke(new object[]{p.LatitudeDegrees,p.LongitudeDegrees,0d});
    public void ProjectCapabilities(ObservationEnvelope row)
    {
        foreach (var unit in row.OwnUnits)
        {
            if (unit.Kind!=UnitKind.Surface) continue;
            object? actor=Actor(row.SceneGeneration,unit.ActorId);if (actor==null) continue;
            var settings=new List<PlatformSetting> {
                new PlatformSetting {SettingId="emcon",Label="Emission control",Value=(bool)boolValue.Read(emcon.Read(actor))! ? "on" : "off",Choices=new[]{"on","off"}},
                new PlatformSetting {SettingId="weapons",Label="Weapons posture",Value=Convert.ToString(weaponStatus.Read(actor),CultureInfo.InvariantCulture)!.ToLowerInvariant(),Choices=new[]{"tight","free","hold"}}};
            var list=Sensors(actor);
            for (int i=0;i<list.Count;i++)
            {
                object system=list[i]!;string? name=text.Read(label.Read(system)) as string;
                settings.Add(new PlatformSetting {SettingId="sensor-"+i,Label=ContractValidation.DisplayText(name) ? name! : "Sensor",
                    Value=(bool)boolValue.Read(on.Read(system))! ? "on" : "off",Choices=new[]{"on","off"}});
            }
            unit.PlatformControls=new PlatformControls {CommandSpeedKnots=Convert.ToDouble(commandSpeed.Read(speed.Read(actor)),CultureInfo.InvariantCulture),Settings=settings.ToArray(),
                CanVisualIdentify=CanIdentify(actor,Order(actor)),CanJam=CanJam(actor),CanCancelAction=orderedJam.Contains(unit.ActorId) || OwnVisualOrder(unit.ActorId,actor)};
            unit.MaximumSpeedKnots=Convert.ToDouble(maximumSpeed.Read(actor),CultureInfo.InvariantCulture);
            unit.Speed=new ActionCapability {Availability=Availability.Eligible,Reason=CapabilityReason.Supported};
        }
    }
    public bool TryApply(CommandEnvelope command,out string reason)
    {
        if (Companion!=null && NativeCompanionOrders.Handles(command.SettingId) &&
            (command.SettingId!="cancel-action" || command.SettingValue=="waypoint")) return Companion.Apply(command,out reason);
        reason="platform_actor_unavailable";object? actor=Actor(command.SceneGeneration,command.ActorId);if (actor==null) return false;
        if (command.Kind==CommandKind.SetSpeed)
        {
            // Surface alignment/collision exit restores the native telegraph, not a
            // prior Knots request. Update the same speed intent as a normal ship order,
            // then issue the exact requested knots; never fight native reactions per tick.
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
            else if (value=="jam" && orderedJam.Contains(command.ActorId)) {ceaseJamming.Invoke(actor,null);orderedJam.Remove(command.ActorId);}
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
            if (!CanJam(actor)) {reason="native_jammer_unavailable";return false;}
            jamAtPoint.Invoke(new[]{actor,null,Position(command.Waypoints![0]),(object)false,true});
            orderedJam.Add(command.ActorId);
        }
        else if (command.SettingId=="weapons")
        {
            if (value!="tight" && value!="free" && value!="hold") {reason="unknown_setting_value";return false;}
            setWeaponStatus.Invoke(actor,new[]{Enum.Parse(weaponStatus.ValueType,value,true),(object)false});
        }
        else
        {
            if (value!="on" && value!="off") {reason="unknown_setting_value";return false;}
            bool active=value=="on";
            if (command.SettingId=="emcon") setEmcon.Invoke(actor,new object[]{active,false});
            else
            {
                string id=command.SettingId ?? "";int index;
                var list=Sensors(actor);
                if (!id.StartsWith("sensor-",StringComparison.Ordinal) || !int.TryParse(id.Substring(7),out index) || index<0 || index>=list.Count) {reason="unknown_platform_setting";return false;}
                if (active) enable.Invoke(list[index],new object[]{false,false});else disable.Invoke(list[index],new object[]{false});
            }
        }
        reason="native_setting_order_returned_check_observation";return true;
    }
}
