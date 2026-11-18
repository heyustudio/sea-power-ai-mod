using System;
using System.Globalization;
using System.Reflection;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

/// <summary>
/// Fixed UI-led signal projection. Never calls IncomingSignalInfo's actual-object size fallback,
/// reads an old formatted cache, enumerates ECS, or returns native entities/sensor internals.
/// Bind on a worker; BeginCapture/Read only on the capture thread.
/// </summary>
internal sealed class PlayerPlotSignalReader
{
    private readonly Member world,created,entityManager,entity,bestTrack,hasSignal,signal,signalData,sensorType,signalValue;
    private readonly MethodInfo sharedReport,hasData,getData;
    private object? manager;

    public PlayerPlotSignalReader(Assembly game)
    {
        Type vehicle=game.GetType("SeaPower.Vehicle",true)!;
        entity=NativePlayerObservationSource.Bind(vehicle,"Entity");bestTrack=NativePlayerObservationSource.Bind(vehicle,"_bestTrack");
        Type entities=entity.ValueType.Assembly.GetType("Unity.Entities.World",true)!;
        world=NativePlayerObservationSource.Bind(entities,"DefaultGameObjectInjectionWorld");
        created=NativePlayerObservationSource.Bind(entities,"IsCreated");entityManager=NativePlayerObservationSource.Bind(entities,"EntityManager");
        Type report=game.GetType("SeaPower.SharedSensorReport",true)!,data=game.GetType("SeaPower.IncomingSignalData",true)!;
        hasSignal=NativePlayerObservationSource.Bind(report,"HasSignal");signal=NativePlayerObservationSource.Bind(report,"Signal");
        signalData=NativePlayerObservationSource.Bind(signal.ValueType,"Data");sensorType=NativePlayerObservationSource.Bind(data,"_sensorType");
        signalValue=NativePlayerObservationSource.Bind(data,"_incomingSignalValue");
        sharedReport=game.GetType("SeaPower.SharedSensorPicture",true)!.GetMethod("TryGetSignalReport",BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Static,
            null,new[] {entityManager.ValueType,entity.ValueType,bestTrack.ValueType,report.MakeByRefType()},null)
            ?? throw new MissingMethodException("player_shared_signal_report");
        if (sharedReport.ReturnType!=typeof(bool) || signalData.ValueType!=data || signalValue.ValueType!=typeof(double))
            throw new InvalidOperationException("unsupported_player_signal_shape");
        hasData=ComponentMethod("HasComponent",data);getData=ComponentMethod("GetComponentData",data);
    }

    private MethodInfo ComponentMethod(string name,Type component)
    {
        foreach (var method in entityManager.ValueType.GetMethods(BindingFlags.Instance|BindingFlags.Public))
        {
            var parameters=method.GetParameters();
            if (method.Name==name && method.IsGenericMethodDefinition && method.GetGenericArguments().Length==1 &&
                parameters.Length==1 && parameters[0].ParameterType==entity.ValueType)
                return method.MakeGenericMethod(component);
        }
        throw new MissingMethodException("player_signal_component_accessor");
    }

    public void BeginCapture()
    {
        manager=null;
        object? current=world.Read();
        if (current!=null && (bool)created.Read(current)!) manager=entityManager.Read(current);
    }

    public double? Read(object vehicle)
    {
        if (manager==null) return null;
        object? best=bestTrack.Read(vehicle);
        object?[] arguments={manager,entity.Read(vehicle),best,null};
        object? data;
        // Exactly the UI's shared-report priority, including known report without a signal.
        // The helper only reads admitted report/fix components; no actual-target fallback.
        if ((bool)sharedReport.Invoke(null,arguments)!)
        {
            object report=arguments[3]!;
            if ((byte)hasSignal.Read(report)! == 0) return null;
            data=signalData.Read(signal.Read(report));
        }
        else
        {
            object?[] track={best};
            if (!(bool)hasData.Invoke(manager,track)!) return null;
            data=getData.Invoke(manager,track);
        }
        // Native formatter emits dB only for PassiveSonar=8; ESM=10 is watts, other
        // sensors use non-dB descriptions. Preserve displayed one-decimal precision.
        if (Convert.ToInt32(sensorType.Read(data),CultureInfo.InvariantCulture)!=8) return null;
        double value=(double)signalValue.Read(data)!;
        if (double.IsNaN(value) || double.IsInfinity(value)) return null;
        return double.Parse(value.ToString("F1",CultureInfo.InvariantCulture),CultureInfo.InvariantCulture);
    }
}
