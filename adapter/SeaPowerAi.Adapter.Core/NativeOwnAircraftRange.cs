using System;
using System.Reflection;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

/// <summary>Stock range-ring estimate for a resolved owned airborne unit, without UI selection.</summary>
public sealed class NativeOwnAircraftRange
{
    private readonly Type aircraft,helicopter;
    private readonly Member aircraftInFlight,helicopterInFlight,destroyed,unlimited,range,rangeValue,recovery,hasDestination;
    private readonly Func<float,float> toNauticalMiles;

    public NativeOwnAircraftRange(Assembly game)
    {
        var actor=game.GetType("SeaPower.ObjectBase",true)!;
        aircraft=game.GetType("SeaPower.Aircraft",true)!;helicopter=game.GetType("SeaPower.Helicopter",true)!;
        aircraftInFlight=Bind(aircraft,"_isInFlight");helicopterInFlight=Bind(helicopter,"_isInFlight");
        destroyed=Bind(actor,"IsDestroyed");unlimited=Bind(actor,"_unlimitedFuel");
        range=Bind(actor,"RangeOnMap");rangeValue=Bind(range.ValueType,"Value");
        recovery=Bind(actor,"VirtualRecovery");hasDestination=Bind(recovery.ValueType,"HasDestination");
        var convert=game.GetType("SeaPower.Utils",true)!.GetMethod("unityHeightToNauticalMiles",new[]{typeof(float)})
            ?? throw new MissingMethodException("native_aircraft_range_scale");
        toNauticalMiles=(Func<float,float>)convert.CreateDelegate(typeof(Func<float,float>));
    }

    private static Member Bind(Type type,string field)=>NativePlayerObservationSource.Bind(type,field);

    public AircraftFuelRange? Read(object actor)
    {
        var inFlight=helicopter.IsInstanceOfType(actor) ? helicopterInFlight : aircraft.IsInstanceOfType(actor) ? aircraftInFlight : null;
        if (inFlight==null || !(bool)inFlight.Read(actor)! || (bool)destroyed.Read(actor)!) return null;
        // Unlimited overrides the ring with a huge sentinel, not a physical range.
        if ((bool)unlimited.Read(actor)!) return new AircraftFuelRange {Basis="unlimited"};
        if (recovery.Read(actor) is not object destination || range.Read(actor) is not object estimate || rangeValue.Read(estimate) is not float native) return null;
        var miles=toNauticalMiles(native);
        if (float.IsNaN(miles) || float.IsInfinity(miles)) return null;
        // With a destination, the ring budgets fuel for recovery already and may go negative.
        bool reservesRecovery=(bool)hasDestination.Read(destination)!;
        return new AircraftFuelRange {Basis=reservesRecovery ? "recovery_margin" : "remaining_range",
            EstimateNauticalMiles=Math.Round(reservesRecovery ? miles : Math.Max(0,miles),1)};
    }
}
