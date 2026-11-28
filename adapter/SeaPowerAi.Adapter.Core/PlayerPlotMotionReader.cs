using System;
using System.Collections.Generic;
using System.Reflection;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

/// <summary>
/// Local detected velocity and received shared position samples only.
/// No sender traversal, shared payload velocity, object cache or TrackComponent truth fallback.
/// Bind once on a worker; capture-thread reads only.
/// Current-state position epochs accompany the estimate; they are NOT a velocity sample clock.
/// </summary>
internal sealed class PlayerPlotMotionReader
{
    // Pinned native setVelocityInKnots conversion; no unit/object getter is invoked.
    private const double NativeUnitsPerKnot=0.0076554087f;
    private readonly Member world,created,entityManager,entity,sideEntity,tableEntity,dilation;
    private readonly Member state,componentSide,componentTable,componentId,vehicleId,velocity,covariance,x,y,z,covarianceX,covarianceY;
    private readonly Member[] epochs,maximumAges,tracks;
    private readonly Member epochValue;
    private readonly MethodInfo ageFrom;
    private readonly MethodInfo hasVehicle,getVehicle,hasVelocity,getVelocity,hasSelf,hasSharedFix,hasSharedReport;
    private readonly MethodInfo[] hasPosition,getPosition;
    private readonly Member fixReport,fixHasReport,reportSelf,reportEpoch,reportMaxAge,reportPosition,latitude,longitude,reportError,major,minor;
    private readonly MethodInfo getFix;
    private readonly PlayerPlotDetectionReader detections;
    private readonly PlayerPlotSignatureReader? signatures;
    private object? manager,currentSide,currentTable;
    private double ageDilation;
    public PlayerPlotMotionReader(Assembly game,bool includeSignatures)
    {
        Type vehicle=game.GetType("SeaPower.Vehicle",true)!,component=game.GetType("SeaPower.VehicleComponent",true)!,motion=game.GetType("SeaPower.DetectedVelocity",true)!;
        entity=Bind(vehicle,"Entity");vehicleId=Bind(vehicle,"Id");
        sideEntity=Bind(game.GetType("SeaPower.Taskforce",true)!,"Entity");tableEntity=Bind(game.GetType("SeaPower.PlottingTable",true)!,"Entity");
        Type entities=entity.ValueType.Assembly.GetType("Unity.Entities.World",true)!;
        world=Bind(entities,"DefaultGameObjectInjectionWorld");created=Bind(entities,"IsCreated");entityManager=Bind(entities,"EntityManager");
        state=Bind(component,"CurrentState");componentSide=Bind(component,"ReportingSide");componentTable=Bind(component,"Table");componentId=Bind(component,"Id");
        velocity=Bind(motion,"VelocityVecInUnity");covariance=Bind(motion,"Covariance");x=Bind(velocity.ValueType,"x");y=Bind(velocity.ValueType,"y");z=Bind(covariance.ValueType,"z");
        covarianceX=Bind(covariance.ValueType,"x");covarianceY=Bind(covariance.ValueType,"y");
        hasVehicle=ComponentMethod("HasComponent",component);getVehicle=ComponentMethod("GetComponentData",component);
        hasVelocity=ComponentMethod("HasComponent",motion);getVelocity=ComponentMethod("GetComponentData",motion);
        hasSelf=ComponentMethod("HasComponent",game.GetType("SeaPower.SelfTrack",true)!);
        Type fix=game.GetType("SeaPower.SharedSensorFix",true)!,report=game.GetType("SeaPower.SharedSensorReport",true)!;
        hasSharedFix=ComponentMethod("HasComponent",fix);getFix=ComponentMethod("GetComponentData",fix);
        hasSharedReport=ComponentMethod("HasComponent",report);
        fixReport=Bind(fix,"Report");fixHasReport=Bind(fix,"HasReport");
        reportSelf=Bind(report,"IsSelfReport");reportEpoch=Bind(report,"Epoch");reportMaxAge=Bind(report,"MaxAge");
        reportPosition=Bind(report,"Position");latitude=Bind(reportPosition.ValueType,"Latitude");longitude=Bind(reportPosition.ValueType,"Longitude");
        reportError=Bind(report,"Error");major=Bind(reportError.ValueType,"MajorStdDev");minor=Bind(reportError.ValueType,"MinorStdDev");
        hasPosition=new MethodInfo[2];getPosition=new MethodInfo[2];epochs=new Member[2];maximumAges=new Member[2];tracks=new Member[2];
        for (int i=0;i<2;i++)
        {
            Type point=game.GetType(i==0 ? "SeaPower.DetectedPosition" : "SeaPower.EstimatedPosition",true)!;
            hasPosition[i]=ComponentMethod("HasComponent",point);getPosition[i]=ComponentMethod("GetComponentData",point);
            epochs[i]=Bind(point,"Epoch");maximumAges[i]=Bind(point,"MaxAge");tracks[i]=Bind(point,"Track");
        }
        epochValue=Bind(epochs[0].ValueType,"Value");ageFrom=epochs[0].ValueType.GetMethod("AgeFrom",new[] {typeof(float)}) ?? throw new MissingMethodException("reported_motion_epoch");
        dilation=Bind(game.GetType("SeaPower.VehicleAgeOut",true)!,"Dilation");
        detections=new PlayerPlotDetectionReader(game,entityManager.ValueType,entity.ValueType);
        if(includeSignatures)signatures=new PlayerPlotSignatureReader(game,entityManager.ValueType,entity.ValueType);
    }
    public void AddOwnObserver(Dictionary<object,string> observers,object actor,string id)=>detections.AddOwnObserver(observers,actor,id);
    private static Member Bind(Type type,string name)=>NativePlayerObservationSource.Bind(type,name);
    private MethodInfo ComponentMethod(string name,Type type)
    {
        foreach (var method in entityManager.ValueType.GetMethods(BindingFlags.Instance|BindingFlags.Public))
        {
            var args=method.GetParameters();
            if (method.Name==name && method.IsGenericMethodDefinition && method.GetGenericArguments().Length==1 && args.Length==1 && args[0].ParameterType==entity.ValueType)
                return method.MakeGenericMethod(type);
        }
        throw new MissingMethodException("reported_motion_component_accessor");
    }
    private bool Has(MethodInfo method,object? value)=>(bool)method.Invoke(manager,new[] {value})!;
    private object Data(MethodInfo method,object? value)=>method.Invoke(manager,new[] {value})!;
    private static double Number(object? value)=>Convert.ToDouble(value,System.Globalization.CultureInfo.InvariantCulture);
    private static bool Finite(double value)=>!double.IsNaN(value) && !double.IsInfinity(value);
    public void BeginCapture(object side,object table)
    {
        detections.BeginCapture();
        manager=null;currentSide=null;currentTable=null;
        object? current=world.Read();if (current==null || !(bool)created.Read(current)!) return;
        manager=entityManager.Read(current);currentSide=sideEntity.Read(side);currentTable=tableEntity.Read(table);ageDilation=Number(dilation.Read());
        signatures?.BeginCapture();
    }
    public ContactReportedMotion? Read(object vehicle,double liveSeconds,ContactDetails details,Dictionary<object,string> observers,out SharedPositionReport? sharedPosition)
    {
        sharedPosition=null;
        if (manager==null) return null;
        object? record=entity.Read(vehicle);if (!Has(hasVehicle,record)) return null;
        object component=Data(getVehicle,record);
        if (!Equals(componentSide.Read(component),currentSide) || !Equals(componentTable.Read(component),currentTable) || !Equals(componentId.Read(component),vehicleId.Read(vehicle))) return null;
        object? estimate=state.Read(component);
        detections.Read(manager,record!,component,estimate,liveSeconds,observers,details);
        if(details.TrackState==ContactTrackState.Lost)return null;
        if (Has(hasSelf,estimate)) return null;
        signatures?.Read(manager,estimate,details);
        if(details.TrackState!=ContactTrackState.Tracking || !Finite(ageDilation) || ageDilation<=0)return null;
        // Receive attaches the selected report component to the plot record, not its
        // CurrentState entity. A local estimate can coexist with a delivered report.
        if (Has(hasSharedFix,record)) sharedPosition=ReadShared(record,liveSeconds);
        return ReadEstimate(estimate,liveSeconds);
    }
    private SharedPositionReport? ReadShared(object? record,double liveSeconds)
    {
        // The game selects this already-delivered report on the receiving side's plot record.
        // Read its position, never the mixed-provenance velocity or a pointer to the sender.
        object fix=Data(getFix,record);
        if ((byte)fixHasReport.Read(fix)! != 1) return null;
        object report=fixReport.Read(fix)!;
        if ((byte)reportSelf.Read(report)! != 0) return null;
        object? epoch=reportEpoch.Read(report);double value=Number(epochValue.Read(epoch));
        double age=Number(ageFrom.Invoke(epoch,new object[] {(float)liveSeconds})),maximum=Number(reportMaxAge.Read(report))*ageDilation;
        if (!Finite(value) || value<0 || !Finite(age) || age<0 || !Finite(maximum) || maximum<=0 || age>maximum) return null;
        object position=reportPosition.Read(report)!,error=reportError.Read(report)!;
        double lat=Number(latitude.Read(position)),lon=Number(longitude.Read(position)),a=Number(major.Read(error)),b=Number(minor.Read(error));
        if (!Finite(lat) || lat < -90 || lat > 90 || !Finite(lon) || lon < -180 || lon > 180) return null;
        return new SharedPositionReport {PositionEstimate=new GeoPoint {LatitudeDegrees=lat,LongitudeDegrees=lon},AgeSimulationSeconds=age,
            PositionStdDevNative=Finite(a) && Finite(b) && a>=0 && b>=0 ? new[] {a,b} : null};
    }
    private ContactReportedMotion? ReadEstimate(object? estimate,double liveSeconds)
    {
        if (Has(hasSharedFix,estimate) || Has(hasSharedReport,estimate) || !Has(hasVelocity,estimate)) return null;
        for (int i=0;i<2;i++)
        {
            if (!Has(hasPosition[i],estimate)) continue;
            object point=Data(getPosition[i],estimate),epoch=epochs[i].Read(point)!;
            object? track=tracks[i].Read(point);
            if (Has(hasSelf,track) || Has(hasSharedFix,track) || Has(hasSharedReport,track)) return null;
            double value=Number(epochValue.Read(epoch));if (!Finite(value) || value<0) continue;
            double age=Number(ageFrom.Invoke(epoch,new object[] {(float)liveSeconds})),maximum=Number(maximumAges[i].Read(point))*ageDilation;
            if (!Finite(age) || age<0 || !Finite(maximum) || maximum<=0 || age>maximum) continue;
            object motion=Data(getVelocity,estimate),vector=velocity.Read(motion)!,error=covariance.Read(motion)!;
            double vx=Number(x.Read(vector)),vz=Number(y.Read(vector));
            var packed=new[] {Number(covarianceX.Read(error)),Number(covarianceY.Read(error)),Number(z.Read(error))};
            if (!Finite(vx) || !Finite(vz) || !Finite(packed[0]) || !Finite(packed[1]) || !Finite(packed[2])) return null;
            double speed=Math.Sqrt(vx*vx+vz*vz)/NativeUnitsPerKnot;if (!Finite(speed)) return null;
            return new ContactReportedMotion {VelocityNativeXZ=new[] {vx,vz},CovarianceNative=packed,SpeedKnots=speed,
                StateEpochSource=i==0 ? "detected_position" : "estimated_position",StateAgeSimulationSeconds=age,StateMaximumAgeSimulationSeconds=maximum};
        }
        return null;
    }
}
