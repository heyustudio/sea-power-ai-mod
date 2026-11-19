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
    private readonly Member parameters,sensors,speed,commandSpeed,maximumSpeed,emcon,weaponState,on,label,text,boolValue,weaponValue,vesselParameters,telegraphSpeeds,previousTelegraph;
    private readonly MethodInfo knots,setSpeed,setTelegraph,setEmcon,enable,disable;
    private readonly Member visualSensors,ecmSystems,currentOrder,orderValue,orderType,contactTarget;
    private readonly ConstructorInfo makePoint,jamAtPoint;
    private readonly MethodInfo setOrderValue;
    private readonly object identify;
    public NativePlatformControls(Assembly game,NativePlayerObservationSource source)
    {
        this.source=source;
        Type actor=game.GetType("SeaPower.ObjectBase",true)!,request=game.GetType("SeaPower.SpeedRequest",true)!,sensor=game.GetType("SeaPower.SensorSystem",true)!,system=game.GetType("SeaPower.BaseSystem",true)!;
        parameters=Bind(actor,"_obp");sensors=Bind(parameters.ValueType,"_sensorSystems");
        vesselParameters=Bind(game.GetType("SeaPower.Vessel",true)!,"VP");telegraphSpeeds=Bind(vesselParameters.ValueType,"_telegraphVelocities");previousTelegraph=Bind(actor,"_previousTelegraphSetting");
        speed=Bind(actor,"Speed");commandSpeed=Bind(speed.ValueType,"CommandSpeedInKnots");maximumSpeed=Bind(actor,"MaxForwardSpeedInKnots");
        emcon=Bind(actor,"Emcon");weaponState=Bind(actor,"WeaponState");boolValue=Bind(emcon.ValueType,"Value");weaponValue=Bind(weaponState.ValueType,"Value");
        on=Bind(system,"IsOn");label=Bind(system,"DisplayName");text=Bind(label.ValueType,"Value");
        knots=request.GetMethod("Knots",new[]{typeof(float)})!;
        setSpeed=actor.GetMethod("SetSpeedCommand",new[]{request.MakeByRefType()})!;
        setTelegraph=actor.GetMethod("setTelegraph",new[]{typeof(int)})!;
        setEmcon=actor.GetMethod("setEMCON",new[]{typeof(bool),typeof(bool)})!;
        enable=sensor.GetMethod("Enable",new[]{typeof(bool),typeof(bool)})!;disable=sensor.GetMethod("Disable",new[]{typeof(bool)})!;
        if (knots==null || setSpeed==null || setTelegraph==null || setEmcon==null || enable==null || disable==null) throw new MissingMethodException("platform_controls");
        visualSensors=Bind(parameters.ValueType,"_visualSensors");ecmSystems=Bind(parameters.ValueType,"_ecmSystems");
        currentOrder=Bind(actor,"CurrentOrder");orderValue=Bind(currentOrder.ValueType,"Value");orderType=Bind(orderValue.ValueType,"OrderType");
        contactTarget=Bind(game.GetType("SeaPower.Vehicle",true)!,"Object");identify=Enum.Parse(orderType.ValueType,"Identify");
        Type geo=game.GetType("SeaPower.GeoPosition",true)!;
        makePoint=geo.GetConstructor(new[]{typeof(double),typeof(double),typeof(double)}) ?? throw new MissingMethodException("platform_geo_point");
        jamAtPoint=game.GetType("SeaPower.JamTask",true)!.GetConstructor(new[]{actor,actor,geo,typeof(bool),typeof(bool)}) ?? throw new MissingMethodException("native_jam_point");
        setOrderValue=orderValue.ValueType.GetMethod("SetOrderValue",new[]{orderType.ValueType,actor,geo}) ?? throw new MissingMethodException("native_order_value");
    }
    private static Member Bind(Type type,string name)=>NativePlayerObservationSource.Bind(type,name);
    private object? Actor(long scene,string actor)=>source.SurfaceEngagementMode==NativeSurfaceEngagement.PlatformMode && source.IsSingleSurfaceCommandActor(scene,actor) ? source.ResolveControlledActor(scene,actor) : null;
    private IList Sensors(object actor)
    {
        object? p=parameters.Read(actor);var list=p==null ? null : sensors.Read(p) as IList;
        if (list==null || list.Count>64) throw new InvalidOperationException("platform_sensor_list_unavailable");
        return list;
    }
    private object? Order(object actor)=>orderValue.Read(currentOrder.Read(actor));
    private bool CanIdentify(object actor,object? order)=>order!=null && Convert.ToInt32(orderType.Read(order),CultureInfo.InvariantCulture)==0 &&
        visualSensors.Read(parameters.Read(actor)) is IList visual && visual.Count>0;
    private bool CanJam(object actor)=>ecmSystems.Read(parameters.Read(actor)) is IList ecm && ecm.Count>0;
    private object Position(GeoPoint p)=>makePoint.Invoke(new object[]{p.LatitudeDegrees,p.LongitudeDegrees,0d});
    public void ProjectCapabilities(ObservationEnvelope row)
    {
        foreach (var unit in row.OwnUnits)
        {
            object? actor=Actor(row.SceneGeneration,unit.ActorId);if (actor==null) continue;
            var settings=new List<PlatformSetting> {
                new PlatformSetting {SettingId="emcon",Label="Emission control",Value=(bool)boolValue.Read(emcon.Read(actor))! ? "on" : "off",Choices=new[]{"on","off"}},
                new PlatformSetting {SettingId="weapons",Label="Weapons posture",Value=Convert.ToString(weaponValue.Read(weaponState.Read(actor)),CultureInfo.InvariantCulture)!.ToLowerInvariant(),Choices=new[]{"tight","free","hold"}}};
            var list=Sensors(actor);
            for (int i=0;i<list.Count;i++)
            {
                object system=list[i]!;string? name=text.Read(label.Read(system)) as string;
                settings.Add(new PlatformSetting {SettingId="sensor-"+i,Label=ContractValidation.DisplayText(name) ? name! : "Sensor",
                    Value=(bool)boolValue.Read(on.Read(system))! ? "on" : "off",Choices=new[]{"on","off"}});
            }
            unit.PlatformControls=new PlatformControls {CommandSpeedKnots=Convert.ToDouble(commandSpeed.Read(speed.Read(actor)),CultureInfo.InvariantCulture),Settings=settings.ToArray(),
                CanVisualIdentify=CanIdentify(actor,Order(actor)),CanJam=CanJam(actor)};
            unit.MaximumSpeedKnots=Convert.ToDouble(maximumSpeed.Read(actor),CultureInfo.InvariantCulture);
            unit.Speed=new ActionCapability {Availability=Availability.Eligible,Reason=CapabilityReason.Supported};
        }
    }
    public bool TryApply(CommandEnvelope command,out string reason)
    {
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
        if (command.SettingId=="visual-identify")
        {
            object? order=Order(actor);
            if (!CanIdentify(actor,order)) {reason="native_visual_identification_unavailable";return false;}
            if (!source.TryResolveReportedContact(command.SceneGeneration,command.TrackId!,out var plot,out var estimate,out _) || !(contactTarget.Read(plot) is object target))
            {reason="native_visual_contact_unavailable";return false;}
            setOrderValue.Invoke(order,new[]{identify,target,Position(estimate!)});
        }
        else if (command.SettingId=="jam-point")
        {
            if (!CanJam(actor)) {reason="native_jammer_unavailable";return false;}
            jamAtPoint.Invoke(new[]{actor,null,Position(command.Waypoints![0]),(object)false,true});
        }
        else if (command.SettingId=="weapons")
        {
            if (value!="tight" && value!="free" && value!="hold") {reason="unknown_setting_value";return false;}
            weaponValue.Write(weaponState.Read(actor),Enum.Parse(weaponValue.ValueType,value,true));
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
