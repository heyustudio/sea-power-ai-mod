using System;
using HarmonyLib;
using SeaPower;
using UnityEngine;

namespace SeaPowerAi.PlayerBridge;

/// <summary>Keep the fixed-wing portion of native VTOL recovery turn-capable.</summary>
internal sealed class NativeAirOperations
{
    private readonly Harmony harmony=new Harmony("SeaPowerAi.PlayerBridge.AirOperations");
    private static Func<Taskforce,bool>? controlsSide;

    public void Start(Func<Taskforce,bool> controls)
    {
        controlsSide=controls;
        harmony.Patch(Require(typeof(Approach),nameof(Approach.onEnter)),
            postfix:new HarmonyMethod(typeof(NativeAirOperations),nameof(AfterApproachStarts)));
    }

    public void Stop(){controlsSide=null;harmony.UnpatchSelf();}

    private static System.Reflection.MethodInfo Require(Type type,string method)=>AccessTools.DeclaredMethod(type,method)
        ?? throw new MissingMethodException(type.FullName,method);

    private static void AfterApproachStarts(FlightDeckTask ____flightDeckTask)
    {
        var deck=____flightDeckTask._flightDeck;
        if(deck._baseObject is not Vessel ship || ship._taskforce is not Taskforce side || controlsSide?.Invoke(side)!=true ||
            ____flightDeckTask.Vehicle is not Aircraft aircraft || !ReferenceEquals(aircraft._taskforce,side) || !aircraft.Ap._isVTOL ||
            ____flightDeckTask._recoveryPoint is not RecoveryPoint point || !point._allowedTypes.Contains(VehicleType.VTOL) ||
            point._allowedTypes.Contains(VehicleType.Plane) || point._allowedTypes.Contains(VehicleType.STOL))return;

        // The approach is still fixed-wing. At stall speed a slow-pitch aircraft
        // can use all of its available lift just to stay level, leaving no turn.
        // Reserve lateral authority at the lowest native crew efficiency (0.8).
        float pitchRate=aircraft.Ap._maxTurnRates.x;
        if(!(pitchRate>0) || float.IsInfinity(pitchRate))return;
        float turnSpeed=1.3f*9.81f/(0.8f*pitchRate*Mathf.Deg2Rad)*1.94384f;
        float knots=Mathf.Clamp(turnSpeed,deck._approachVelocity,Mathf.Max(deck._approachVelocity,deck._circuitVelocity));
        aircraft.SetSpeedCommand<ConstantSpeed>(new ConstantSpeed(knots,aircraft));
    }
}
