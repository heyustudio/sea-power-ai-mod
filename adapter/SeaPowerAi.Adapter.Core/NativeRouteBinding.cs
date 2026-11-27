using System;
using System.Collections;
using System.Reflection;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

public sealed partial class NativeSurfaceNavigation
{
    private sealed class NativeRouteBinding
    {
        private readonly Type attackType;
        private readonly MethodInfo append,appendLast,attack,unityToNm,detach,disband,addMember,canJoin,feetToUnity,canRefuel,setOrder;
        private readonly MethodInfo unitCeaseFire,formationCeaseFire,setWeaponStatus,shiftKey;
        private readonly MethodInfo changeStation,reform,unityToFeet;
        private readonly ConstructorInfo stationVector;
        private readonly object tight;
        private readonly Type aircraft,refuelSystem;
        private readonly object refuel;
        private readonly Member aircraftInFlight,parameters,equipment,canTanker,canReceive,currentOrder,orderValue,orderType;
        private readonly Member weaponStatus,plotTarget,stations,leaderStation,stationUnit,mode,attackTriggered,waypointPosition,attackAmmo,attackCount;
        private readonly Member stationPosition,rotationOverride,overrideEnabled,overrideRotates,rotateStations,pattern,spacing,east,up,north;
        private readonly Member airRadar,surfaceRadar,sonar,tow;
        private readonly Parameter speed;
        private readonly FieldInfo towedDuration;
        private readonly Member[] exists;
        private readonly MethodInfo[] fitted;
        private static readonly string[] sensorNames={"air_radar","surface_radar","active_sonar","towed_sonar"};

        public NativeRouteBinding(Assembly game,Type actor,Type waypoint,Type geo,Type root)
        {
            var visual=waypoint.BaseType!;
            waypointPosition=Bind(visual,"WaypointPosition");
            attackType=game.GetType("SeaPower.AttackAtWaypoint",true)!;
            var salvo=game.GetType("SeaPower.EngageTask+SalvoType",true)!;
            attack=actor.GetMethod("SetAttackAtWaypointTask",new[]{typeof(string),actor,geo,geo,typeof(int),visual,salvo,
                typeof(float),typeof(bool),typeof(bool),typeof(string),typeof(string)}) ?? throw new MissingMethodException("native_attack_waypoint");
            append=root.GetMethod("AddTask",new[]{visual,visual}) ?? throw new MissingMethodException("native_waypoint_append");
            appendLast=root.GetMethod("AddTask",new[]{visual}) ?? throw new MissingMethodException("native_waypoint_append");
            var utils=game.GetType("SeaPower.Utils",true)!;
            unityToNm=utils.GetMethod("unityHeightToNauticalMiles",new[]{typeof(float)})!;
            feetToUnity=utils.GetMethod("heightInFeetToUnity",new[]{typeof(float)}) ?? throw new MissingMethodException("native_waypoint_height_scale");
            var group=Bind(actor,"Formation").ValueType;
            stations=Bind(group,"Stations");leaderStation=Bind(group,"LeaderStation");stationUnit=Bind(leaderStation.ValueType,"UnitObject");mode=Bind(group,"SelectedControlMode");
            var station=leaderStation.ValueType;
            stationPosition=Bind(station,"StationPosition");rotationOverride=Bind(station,"rotationOverride");
            overrideEnabled=Bind(rotationOverride.ValueType,"Item1");overrideRotates=Bind(rotationOverride.ValueType,"Item2");
            rotateStations=Bind(group,"RotateStationsAroundLeader");pattern=Bind(group,"Pattern");spacing=Bind(group,"Spacing");
            var vector=stationPosition.ValueType;
            east=Bind(vector,"x");up=Bind(vector,"y");north=Bind(vector,"z");
            stationVector=vector.GetConstructor(new[]{typeof(float),typeof(float),typeof(float)}) ?? throw new MissingMethodException("native_station_vector");
            unityToFeet=utils.GetMethod("unityHeightToFeet",new[]{typeof(float)}) ?? throw new MissingMethodException("native_station_height_scale");
            changeStation=group.GetMethod("ChangeStationPosition",new[]{station,vector,typeof(bool)}) ?? throw new MissingMethodException("native_change_station");
            reform=group.GetMethod("Reform",new[]{pattern.ValueType,typeof(float),typeof(bool)}) ?? throw new MissingMethodException("native_formation_reform");
            if(group.GetProperty("Spacing")?.GetSetMethod(true)==null)throw new MissingMethodException("native_formation_spacing_setter");
            unitCeaseFire=actor.GetMethod("CeaseFire",new[]{typeof(bool),typeof(bool),typeof(bool),typeof(bool),typeof(bool),typeof(bool)}) ?? throw new MissingMethodException("native_unit_cease_fire");
            formationCeaseFire=group.GetMethod("CeaseFire",new[]{typeof(bool),typeof(bool)}) ?? throw new MissingMethodException("native_formation_cease_fire");
            var posture=Bind(actor,"_weaponStatus").ValueType;
            setWeaponStatus=actor.GetMethod("SetWeaponStatus",new[]{posture,typeof(bool)}) ?? throw new MissingMethodException("native_weapons_posture");tight=Enum.Parse(posture,"Tight");
            var input=game.GetType("UnityEngine.Input")??Type.GetType("UnityEngine.Input, UnityEngine.InputLegacyModule",false);
            shiftKey=input?.GetMethod("GetKey",new[]{typeof(string)}) ?? throw new MissingMethodException("native_shift_modifier");
            detach=group.GetMethod("DetachUnit",new[]{actor}) ?? throw new MissingMethodException("native_formation_detach");
            disband=Require(group,"Disband");
            addMember=group.GetMethod("AddUnit",new[]{actor,typeof(bool)})!;
            canJoin=group.GetMethod("CheckFormationJoin",new[]{actor,actor})!;
            aircraft=game.GetType("SeaPower.Aircraft",true)!;aircraftInFlight=Bind(aircraft,"_isInFlight");
            parameters=Bind(actor,"_obp");equipment=Bind(parameters.ValueType,"_aerialRefuelingEquipment");
            canTanker=Bind(equipment.ValueType,"CanTanker");canReceive=Bind(equipment.ValueType,"CanReceive");
            refuelSystem=game.GetType("SeaPower.AerialRefuelingSystemType",true)!;
            canRefuel=equipment.ValueType.GetMethod("TryGetCompatibleSystem",new[]{actor,actor,refuelSystem.MakeByRefType()})!;
            var order=game.GetType("SeaPower.Order+Type",true)!;refuel=Enum.Parse(order,"Refuel");
            setOrder=actor.GetMethod("setOrder",new[]{order,actor,typeof(bool)})!;
            currentOrder=Bind(actor,"CurrentOrder");orderValue=Bind(currentOrder.ValueType,"Value");orderType=Bind(orderValue.ValueType,"OrderType");
            plotTarget=Bind(game.GetType("SeaPower.Vehicle",true)!,"Object");
            attackTriggered=Bind(attackType,"_isEngageTriggered");
            attackAmmo=Bind(attackType,"_ammunitionName");attackCount=Bind(attackType,"_salvo");
            weaponStatus=Bind(visual,"_setWeaponStatus");airRadar=Bind(visual,"_setAirSearchRadars");surfaceRadar=Bind(visual,"_setSurfaceSearchRadars");
            sonar=Bind(visual,"_setActiveSonars");tow=Bind(visual,"_setTowedSonars");towedDuration=Field(visual,"_towedSonarsEnabledTime");
            speed=new Parameter(visual,"_speedState");
            fitted=new[]{Require(actor,"HasAirSearchRadar"),Require(actor,"HasSurfaceSearchRadar"),Require(actor,"HasActiveSonar"),Require(actor,"HasTowedSonar")};
            exists=new[]{airRadar,surfaceRadar,sonar,tow};
        }
        private static MethodInfo Require(Type type,string name)=>type.GetMethod(name,Type.EmptyTypes) ?? throw new MissingMethodException(type.FullName,name);
        public bool IsAttack(object task)=>task.GetType()==attackType;
        public bool Triggered(object task)=>(bool)attackTriggered.Read(task)!;
        public int PendingDrops(object task,string ammo)=>IsAttack(task)&&!Triggered(task)&&Equals(attackAmmo.Read(task),ammo)?(int)attackCount.Read(task)!:0;
        public double Height(double feet)=>(float)feetToUnity.Invoke(null,new object[]{(float)feet})!;
        public bool IsLocal(object group)=>Convert.ToInt32(mode.Read(group))==0;
        public string? Mode(object? group)=>group==null?null:Convert.ToInt32(mode.Read(group)) switch {0=>"local",1=>"follow_leader",2=>"synchronized",_=>null};
        public void SetMode(object group,string value)=>mode.Write(group,Enum.ToObject(mode.ValueType,value switch {"local"=>0,"follow_leader"=>1,_=>2}));
        public void Detach(object group,object actor)=>detach.Invoke(group,new[]{actor});
        public void Disband(object group)=>disband.Invoke(group,null);
        public bool ShiftHeld()=>Equals(shiftKey.Invoke(null,new object[]{"left shift"}),true)||Equals(shiftKey.Invoke(null,new object[]{"right shift"}),true);
        public void CeaseUnitFire(object actor)
        {
            // Same stop as the unit menu, except no alert or implicit formation propagation.
            unitCeaseFire.Invoke(actor,new object[]{false,true,false,true,false,true});
            setWeaponStatus.Invoke(actor,new[]{tight,(object)false});
        }
        public void CeaseFormationFire(object group)=>formationCeaseFire.Invoke(group,new object[]{false,false}); // No recall or alert.
        public void Join(object group,object unit)=>addMember.Invoke(group,new[]{unit,(object)false});
        public bool CanJoin(object member,object leader)=>(bool)canJoin.Invoke(null,new[]{member,leader})!;
        public bool IsAirborne(object unit)=>aircraft.IsInstanceOfType(unit)&&(bool)aircraftInFlight.Read(unit)!;
        public bool IsTanker(object unit)=>IsAirborne(unit)&&parameters.Read(unit) is object data&&equipment.Read(data) is object fit&&(bool)canTanker.Read(fit)!;
        public bool CanReceive(object unit)=>IsAirborne(unit)&&parameters.Read(unit) is object data&&equipment.Read(data) is object fit&&(bool)canReceive.Read(fit)!;
        public bool Compatible(object tanker,object receiver)=>(bool)canRefuel.Invoke(null,new[]{tanker,receiver,Activator.CreateInstance(refuelSystem)})!;
        public void Refuel(object receiver,object tanker)=>setOrder.Invoke(receiver,new[]{refuel,tanker,(object)false});
        public bool Refueling(object receiver)=>currentOrder.Read(receiver) is object value&&orderValue.Read(value) is object order&&Equals(orderType.Read(order),refuel);
        public IEnumerable Stations(object group)=>(IEnumerable)stations.Read(group)!;
        public object? StationUnit(object? station)=>station==null?null:stationUnit.Read(station);
        public object? Leader(object group)=>leaderStation.Read(group) is object station?StationUnit(station):null;
        public string GroupFrame(object group)=>(bool)rotateStations.Read(group)!?"heading":"chart";
        public string StationFrame(object group,object station)
        {
            object? setting=rotationOverride.Read(station);
            return (bool)overrideEnabled.Read(setting)!?((bool)overrideRotates.Read(setting)!?"heading":"chart"):GroupFrame(group);
        }
        public FormationDetails DescribeStation(object group,object station,bool canChange)
        {
            object? position=stationPosition.Read(station);
            double x=(float)east.Read(position)!,z=(float)north.Read(position)!;
            double? distance=NativePlayerObservationSource.FiniteNumber(unityToNm.Invoke(null,new object[]{(float)Math.Sqrt(x*x+z*z)}));
            return new FormationDetails {
                Station=distance is double nm?new FormationStationOffset {
                    BearingDegrees=(Math.Atan2(x,z)*180/Math.PI+360)%360,DistanceNauticalMiles=nm,BearingFrame=StationFrame(group,station)}:null,
                StationHeightOffsetFeet=NativePlayerObservationSource.FiniteNumber(unityToFeet.Invoke(null,new[]{up.Read(position)})),
                CanChangeStation=canChange&&distance!=null};
        }
        public string? Pattern(object group)=>pattern.Read(group)?.ToString() switch {
            "LineAbreast"=>"line_abreast","LineAstern"=>"line_astern",
            string value when !string.IsNullOrEmpty(value)=>value.ToLowerInvariant(),_=>null};
        public double? Spacing(object group)=>NativePlayerObservationSource.FiniteNumber(spacing.Read(group)) is double nm&&nm>=0?nm:null;
        public bool ChangeStation(object group,object station,FormationStationOffset order)
        {
            if(StationFrame(group,station)!=order.BearingFrame)return false;
            double radians=order.BearingDegrees*Math.PI/180;
            double distance=order.DistanceNauticalMiles/(float)unityToNm.Invoke(null,new object[]{1f})!;
            object? previous=stationPosition.Read(station);
            object position=stationVector.Invoke(new[]{(object)(float)(distance*Math.Sin(radians)),up.Read(previous),(float)(distance*Math.Cos(radians))});
            if(Equals(previous,position))return true;
            changeStation.Invoke(group,new[]{station,position,(object)false});
            return Equals(stationPosition.Read(station),position);
        }
        public bool ReformFlight(object group,string? requestedPattern,string? requestedSpacing)
        {
            string? layout=requestedPattern??Pattern(group);
            if(!ContractValidation.FlightFormationPattern(layout))return false;
            float separation=requestedSpacing switch {"parade"=>.05f,"tight"=>.1f,"spread"=>.5f,"loose"=>1f,_=>(float)spacing.Read(group)!};
            if(float.IsNaN(separation)||float.IsInfinity(separation)||separation<0)return false;
            string nativePattern=layout switch {"line_abreast"=>"LineAbreast","line_astern"=>"LineAstern",_=>layout!};
            // Some stock patterns read Spacing while laying out stations, before Reform stores it.
            spacing.Write(group,separation);
            reform.Invoke(group,new[]{Enum.Parse(pattern.ValueType,nativePattern,true),(object)separation,false});
            return Pattern(group)==layout && Equals(spacing.Read(group),separation);
        }
        public object? Target(object vehicle)=>plotTarget.Read(vehicle);
        public object? WaypointPosition(object task)=>waypointPosition.Read(task);
        public void Append(object root,object task,object? after)
        {
            // The two-argument native overload inserts after an exact task, without using selection.
            if (after==null) appendLast.Invoke(root,new[]{task});else append.Invoke(root,new[]{task,after});
        }
        public object? Attack(object actor,object? after,object waypoint,object targetPoint,object? target,string ammo,NativeWaypointAttack order,bool formationAttack)
        {
            object salvo=Enum.ToObject(attack.GetParameters()[6].ParameterType,order.Salvo switch {"per_target"=>1,"total"=>2,_=>0});
            float radius=order.Radius is double nmi ? (float)nmi/(float)unityToNm.Invoke(null,new object[]{1f})! : 0f;
            return attack.Invoke(actor,new object?[]{ammo,target,targetPoint,waypoint,order.Rounds??1,after,salvo,radius,formationAttack,true,null,order.Radius!=null ? "All" : null});
        }
        public bool Fits(object actor,NativeRouteLeg leg)
        {
            if(leg.AirRadar!=null&&!(bool)fitted[0].Invoke(actor,null)!)return false;
            if(leg.SurfaceRadar!=null&&!(bool)fitted[1].Invoke(actor,null)!)return false;
            if(leg.ActiveSonar!=null&&!(bool)fitted[2].Invoke(actor,null)!)return false;
            if(leg.TowedSonar!=null&&!(bool)fitted[3].Invoke(actor,null)!)return false;
            return true;
        }
        public string[] Sensors(object actor)
        {
            var names=new System.Collections.Generic.List<string>(fitted.Length);
            for(int i=0;i<fitted.Length;i++)if((bool)fitted[i].Invoke(actor,null)!)names.Add(sensorNames[i]);
            return names.ToArray();
        }
        public void Configure(object task,NativeRouteLeg leg)
        {
            if (leg.Speed is string pace) speed.Set(task,Enum.ToObject(speed.ValueType,pace switch
                {"reverse"=>-1,"stop"=>0,"slow"=>1,"half"=>2,"standard"=>3,"full"=>4,_=>5}));
            if (leg.Posture is string posture) weaponStatus.Write(task,Activator.CreateInstance(weaponStatus.ValueType,true,
                Enum.Parse(weaponStatus.ValueType.GetGenericArguments()[1],posture,true)));
            bool?[] choices={leg.AirRadar,leg.SurfaceRadar,leg.ActiveSonar,leg.TowedSonar};
            for (int i=0;i<choices.Length;i++) if (choices[i] is bool value) exists[i].Write(task,(true,value));
            if (leg.TowedDuration is double duration) towedDuration.SetValue(task,(float)duration);
        }
    }
}
