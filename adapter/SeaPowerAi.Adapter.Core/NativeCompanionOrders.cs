using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;
using System.Text.RegularExpressions;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

/// <summary>Stock orders for owned bases, aircraft and submarines. The game owns their execution.</summary>
public sealed class NativeCompanionOrders
{
    private readonly NativePlayerObservationSource source;
    private readonly Type airplane,helicopter,submarine,launchParameters;
    private readonly Member controllable,hasControl,destroyed,airborne,helicopterAirborne,parameters,deck,inventory,launchesDisabled,aircraftFile,
        aircraftName,aircraftCount,loadouts,loadoutName,loadoutLabel,squadrons,squadronCount,squadronName,callsigns,vehicleIndex,squadronIndex,
        loadoutIndex,launchCount,formation,isLeader,root,cavitationForbidden,cavitationValue,weaponStatus,airParams,helicopterParams,airHeights,helicopterHeights;
    private readonly MethodInfo launch,canLaunchVehicle,setDepth,airHeight,helicopterHeight,returnToStation,appendWaypoint,deleteWaypoint,setPosture,setKnots,knots,toFeet;
    private readonly ConstructorInfo makePoint;
    private readonly object noHeightChange;
    private readonly Dictionary<string,object> issuedWaypoints=new Dictionary<string,object>();
    private static readonly Regex AircraftIdPattern=new Regex(@"\A[A-Za-z0-9_.:-]{1,128}\z");
    private static readonly string[] DepthIds={"surface","periscope","shallow","above-layer","below-layer","deep","very-deep"};

    public NativeCompanionOrders(Assembly game,NativePlayerObservationSource source)
    {
        this.source=source;
        Type actor=game.GetType("SeaPower.ObjectBase",true)!,geo=game.GetType("SeaPower.GeoPosition",true)!,fit=game.GetType("SeaPower.Loadout",true)!,
            onBoard=game.GetType("SeaPower.VehicleTypeOnBoard",true)!,squadron=game.GetType("SeaPower.Squadron",true)!;
        airplane=game.GetType("SeaPower.Aircraft",true)!;helicopter=game.GetType("SeaPower.Helicopter",true)!;submarine=game.GetType("SeaPower.Submarine",true)!;
        launchParameters=game.GetType("SeaPower.LaunchTaskParameters",true)!;
        controllable=Bind(actor,"IsControllable");hasControl=Bind(actor,"HasControl");destroyed=Bind(actor,"IsDestroyed");
        airborne=Bind(airplane,"_isInFlight");helicopterAirborne=Bind(helicopter,"_isInFlight");
        parameters=Bind(actor,"_obp");deck=Bind(parameters.ValueType,"_flightDeck");inventory=Bind(deck.ValueType,"_vehiclesOnBoard");launchesDisabled=Bind(deck.ValueType,"LaunchesDisabled");
        aircraftFile=Bind(onBoard,"_fileName");aircraftName=Bind(onBoard,"DisplayName");aircraftCount=Bind(onBoard,"Numbers");loadouts=Bind(onBoard,"Loadouts");squadrons=Bind(onBoard,"Squadrons");
        loadoutName=Bind(fit,"Name");loadoutLabel=Bind(fit,"DisplayName");squadronName=Bind(squadron,"_name");squadronCount=Bind(squadron,"Numbers");callsigns=Bind(squadron,"Callsigns");
        vehicleIndex=Bind(launchParameters,"_vehicleIndex");squadronIndex=Bind(launchParameters,"_squadronIndex");loadoutIndex=Bind(launchParameters,"_loadoutIndex");launchCount=Bind(launchParameters,"_launchCount");
        launch=Method(actor,"FlightDeckLaunchUnit",typeof(string),launchParameters,typeof(string),typeof(bool),typeof(string));
        canLaunchVehicle=Method(deck.ValueType,"CanLaunchVehicle",fit,typeof(int));
        airParams=Bind(airplane,"Ap");helicopterParams=Bind(helicopter,"_hp");airHeights=Bind(airParams.ValueType,"_presetAltitudes");helicopterHeights=Bind(helicopterParams.ValueType,"_presetAltitudes");
        airHeight=Method(airplane,"setPresetHeight",typeof(int),typeof(bool));helicopterHeight=Method(helicopter,"setPresetHeight",typeof(int),typeof(bool));
        setDepth=Method(submarine,"setPresetDepth",typeof(int),typeof(bool));
        toFeet=game.GetType("SeaPower.Utils",true)!.GetMethod("unityHeightToFeet",new[]{typeof(float)}) ?? throw new MissingMethodException("native_height_conversion");
        cavitationForbidden=Bind(actor,"CavitationForbidden");cavitationValue=Bind(cavitationForbidden.ValueType,"Value");
        weaponStatus=Bind(actor,"_weaponStatus");setPosture=Method(actor,"SetWeaponStatus",weaponStatus.ValueType,typeof(bool));
        Type speedRequest=game.GetType("SeaPower.SpeedRequest",true)!;
        setKnots=Method(actor,"SetSpeedCommand",speedRequest.MakeByRefType());knots=speedRequest.GetMethod("Knots",new[]{typeof(float)})!;
        formation=Bind(actor,"Formation");isLeader=Bind(actor,"IsFormationLeader");returnToStation=Method(formation.ValueType,"ReturnToFormation",actor,typeof(bool));
        root=Bind(actor,"_userRoot");deleteWaypoint=Method(root.ValueType,"DeleteTask",game.GetType("SeaPower.VisualActionTask",true)!);
        Type heightMode=game.GetType("SeaPower.WaypointData+WaypointHeightState",true)!;
        appendWaypoint=Method(actor,"setWaypointTask",geo,typeof(string),heightMode);noHeightChange=Enum.Parse(heightMode,"NoChange");
        makePoint=geo.GetConstructor(new[]{typeof(double),typeof(double),typeof(double)}) ?? throw new MissingMethodException("native_geoposition");
    }
    private static Member Bind(Type type,string field)=>NativePlayerObservationSource.Bind(type,field);
    private static MethodInfo Method(Type type,string name,params Type[] args)=>type.GetMethod(name,BindingFlags.Instance|BindingFlags.Public|BindingFlags.NonPublic,null,args,null)
        ?? throw new MissingMethodException(type.FullName,name);
    private bool Ready(object actor)=>!(bool)destroyed.Read(actor)! && (bool)controllable.Read(actor)! && (bool)hasControl.Read(actor)!;
    private bool InFlight(object actor)=>airplane.IsInstanceOfType(actor) ? (bool)airborne.Read(actor)! : helicopter.IsInstanceOfType(actor) && (bool)helicopterAirborne.Read(actor)!;
    private object? Deck(object actor)=>parameters.Read(actor) is object p ? deck.Read(p) : null;
    public bool CanBootstrap(long scene,string id)=>source.ResolveControlledActor(scene,id) is object actor && !(bool)destroyed.Read(actor)! &&
        (Deck(actor)!=null || (Ready(actor) && (source.IsSurfaceShip(actor) || InFlight(actor) || submarine.IsInstanceOfType(actor))));

    public void Project(ObservationEnvelope row)
    {
        foreach (var unit in row.OwnUnits)
        {
            object? actor=source.ResolveControlledActor(row.SceneGeneration,unit.ActorId);if (actor==null) continue;
            var state=unit.TacticalState??(unit.TacticalState=new UnitTacticalState());var operations=new List<string>();
            object? flightDeck=Deck(actor);
            if (flightDeck!=null)
            {
                state.Aircraft=Manifest(flightDeck);
                if (!(bool)destroyed.Read(actor)! && Array.Exists(state.Aircraft,a=>a.Count>0 && Array.Exists(a.Loadouts,fit=>fit.Available==true))) operations.Add("launch_aircraft");
            }
            if (Ready(actor))
            {
                if (InFlight(actor))
                {
                    operations.Add("navigate");operations.Add("set_speed");
                    float[]? heights=Heights(actor);
                    if (heights!=null && heights.Length>0)
                    {
                        operations.Add("set_height");var presets=new List<VerticalPreset>();
                        for (int i=0;i<Math.Min(64,heights.Length);i++) presets.Add(new VerticalPreset {PresetId="height-"+i,Feet=NativePlayerObservationSource.FiniteNumber(toFeet.Invoke(null,new object[]{heights[i]}))});
                        state.VerticalPresets=presets.ToArray();
                    }
                }
                if (submarine.IsInstanceOfType(actor))
                {
                    operations.Add("navigate");operations.Add("set_depth");operations.Add("set_speed");operations.Add("silent_running");state.SilentRunning=(bool)cavitationValue.Read(cavitationForbidden.Read(actor))!;
                    var presets=new List<VerticalPreset>();
                    foreach (string preset in DepthIds) presets.Add(new VerticalPreset {PresetId=preset});
                    state.VerticalPresets=presets.ToArray();
                }
                operations.Add("set_doctrine");state.Doctrine=weaponStatus.Read(actor)?.ToString()?.ToLowerInvariant();
                if (formation.Read(actor)!=null && !(bool)isLeader.Read(actor)!) operations.Add("return_to_station");
                if (issuedWaypoints.ContainsKey(unit.ActorId)) operations.Add("cancel_action");
            }
            if (operations.Count>0) state.NativeActions=operations.ToArray();
        }
    }
    private AircraftInventory[] Manifest(object flightDeck)
    {
        var result=new List<AircraftInventory>();
        if (!(inventory.Read(flightDeck) is IList aircraft)) return result.ToArray();
        foreach (object type in aircraft)
        {
            if (result.Count==32) break;
            string? id=aircraftFile.Read(type) as string,label=aircraftName.Read(type) as string;
            if (id==null || !AircraftIdPattern.IsMatch(id) || !ContractValidation.DisplayText(label) || label!.Length>128 || !(loadouts.Read(type) is IList fits)) continue;
            int count=Math.Max(0,(int)aircraftCount.Read(type)!);
            var choices=new List<AircraftLoadout>();
            for (int i=0;i<Math.Min(32,fits.Count);i++)
            {
                string? title=loadoutLabel.Read(fits[i]) as string;
                if (ContractValidation.DisplayText(title) && title!.Length<=128)
                    choices.Add(new AircraftLoadout {LoadoutId="loadout-"+i,Name=title!,
                        Available=count>0 && (bool)canLaunchVehicle.Invoke(flightDeck,new[]{fits[i],(object)1})!});
            }
            result.Add(new AircraftInventory {AircraftId=id!,Name=label!,Count=count,Loadouts=choices.ToArray()});
        }
        return result.ToArray();
    }
    private bool StartLaunch(object actor,CommandEnvelope command)
    {
        object? flightDeck=Deck(actor);if (flightDeck==null || (bool)launchesDisabled.Read(flightDeck)! || !(inventory.Read(flightDeck) is IList types)) return false;
        string id=command.LoadoutId!;int count=command.AircraftCount!.Value;
        if (!id.StartsWith("loadout-",StringComparison.Ordinal) || !int.TryParse(id.Substring(8),out int fitIndex) || fitIndex<0) return false;
        for (int t=0;t<types.Count;t++)
        {
            object type=types[t]!;if (!Equals(aircraftFile.Read(type),command.AircraftId)) continue;
            if (!(loadouts.Read(type) is IList fits) || fitIndex>=fits.Count || !(squadrons.Read(type) is IList groups)) return false;
            for (int s=0;s<groups.Count;s++)
            {
                object group=groups[s]!;
                if ((int)squadronCount.Read(group)!<count || !(callsigns.Read(group) is IList calls) || calls.Count==0) continue;
                object args=Activator.CreateInstance(launchParameters)!;
                vehicleIndex.Write(args,t);squadronIndex.Write(args,s);loadoutIndex.Write(args,fitIndex);launchCount.Write(args,count);
                return (bool)launch.Invoke(actor,new[]{command.AircraftId,args,loadoutName.Read(fits[fitIndex]),(object)true,squadronName.Read(group)})!;
            }
            return false;
        }
        return false;
    }

    public static bool Handles(string? id)=>id=="launch-aircraft" || id=="height-preset" || id=="depth-preset" || id=="silent-running" ||
        id=="return-to-station" || id=="native-waypoint" || id=="cancel-action" || id=="speed-knots" || id=="set-doctrine";
    public bool Apply(CommandEnvelope command,out string reason)
    {
        reason="native_unit_order_unavailable";
        object? actor=source.ResolveControlledActor(command.SceneGeneration,command.ActorId);
        if (actor==null || (bool)destroyed.Read(actor)! || (command.SettingId!="launch-aircraft" && !Ready(actor))) return false;
        switch (command.SettingId)
        {
            case "launch-aircraft":
                if (!StartLaunch(actor,command)) {reason="native_launch_unavailable_for_type_loadout_or_count";return false;}
                reason="native_aircraft_launch_queued_not_airborne";return true;
            case "height-preset":
                string heightId=command.SettingValue!;
                if (!InFlight(actor) || !heightId.StartsWith("height-",StringComparison.Ordinal) || !int.TryParse(heightId.Substring(7),out int preset) ||
                    Heights(actor) is not float[] heights || preset<0 || preset>=heights.Length) return false;
                (airplane.IsInstanceOfType(actor) ? airHeight : helicopterHeight).Invoke(actor,new object[]{preset,true});break;
            case "depth-preset":
                int depth=Array.IndexOf(DepthIds,command.SettingValue);
                if (!submarine.IsInstanceOfType(actor) || depth<0) return false;
                setDepth.Invoke(actor,new object[]{depth,true});break;
            case "silent-running":
                if (!submarine.IsInstanceOfType(actor) || (command.SettingValue!="on" && command.SettingValue!="off")) return false;
                cavitationValue.Write(cavitationForbidden.Read(actor),command.SettingValue=="on");
                break;
            case "set-doctrine":
                if (command.SettingValue!="hold" && command.SettingValue!="tight" && command.SettingValue!="free") return false;
                setPosture.Invoke(actor,new[]{Enum.Parse(weaponStatus.ValueType,command.SettingValue,true),(object)false});
                break;
            case "speed-knots":
                if ((!InFlight(actor) && !submarine.IsInstanceOfType(actor)) || !float.TryParse(command.SettingValue,NumberStyles.Float,CultureInfo.InvariantCulture,out float speed) || float.IsNaN(speed) || float.IsInfinity(speed)) return false;
                setKnots.Invoke(actor,new[]{knots.Invoke(null,new object[]{speed})});
                break;
            case "return-to-station":
                if (formation.Read(actor) is not object group || (bool)isLeader.Read(actor)!) return false;
                returnToStation.Invoke(group,new[]{actor,(object)false});break;
            case "native-waypoint":
                if (!InFlight(actor) && !submarine.IsInstanceOfType(actor)) return false;
                GeoPoint point=command.Waypoints![0];object geo=makePoint.Invoke(new object[]{point.LatitudeDegrees,point.LongitudeDegrees,0d});
                if (appendWaypoint.Invoke(actor,new[]{geo,"Commander waypoint",noHeightChange}) is not object waypoint) return false;
                issuedWaypoints[command.ActorId]=waypoint;break;
            case "cancel-action":
                if (command.SettingValue!="waypoint" || !issuedWaypoints.TryGetValue(command.ActorId,out var task) || root.Read(actor) is not object userRoot) return false;
                deleteWaypoint.Invoke(userRoot,new[]{task});issuedWaypoints.Remove(command.ActorId);break;
            default:return false;
        }
        reason="native_setting_order_returned_check_observation";return true;
    }
    private float[]? Heights(object actor)=>airplane.IsInstanceOfType(actor) ? airHeights.Read(airParams.Read(actor)) as float[] : helicopterHeights.Read(helicopterParams.Read(actor)) as float[];
}
