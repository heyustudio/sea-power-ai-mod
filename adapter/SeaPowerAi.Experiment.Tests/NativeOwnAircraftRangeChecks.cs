using System;
using System.Reflection;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.Experiment.Tests
{
    internal static class NativeOwnAircraftRangeChecks
    {
        private static void Check(bool good,string label) {if(!good)throw new Exception("Aircraft range invariant: "+label);}

        public static void Run()
        {
            var game=Assembly.GetExecutingAssembly();var reader=new NativeOwnAircraftRange(game);
            var plane=new SeaPower.Aircraft();plane.RangeOnMap.Value=27.559496f*42.56f;
            Check(reader.Read(plane) is {Basis:"remaining_range",EstimateNauticalMiles:42.6},"stock units convert to nautical miles");
            var helo=new SeaPower.Helicopter();helo.VirtualRecovery.HasDestination=true;helo.RangeOnMap.Value=-27.559496f*3.1f;
            var margin=reader.Read(helo);
            Check(margin is {Basis:"recovery_margin",EstimateNauticalMiles:-3.1},"native deficit stays signed, not remaining range");
            plane.RangeOnMap.Value=float.NaN;
            Check(reader.Read(plane)==null&&reader.Read(new SeaPower.Vessel())==null,"invalid and non-air ranges are omitted");
            plane._unlimitedFuel=true;
            Check(reader.Read(plane) is {Basis:"unlimited",EstimateNauticalMiles:null},"unlimited fuel never publishes a numeric sentinel");
            plane._isInFlight=false;helo.IsDestroyed=true;
            Check(reader.Read(plane)==null&&reader.Read(helo)==null,"deck aircraft and lost aircraft have no range estimate");

            var side=PlayerObservationChecks.World();helo.IsDestroyed=false;side._taskforceUnits.Add(helo);
            var source=new NativePlayerObservationSource(game,"aircraft-range-fixture");
            var row=source.Capture().Observation!;
            row.OwnUnits[1].TacticalState=new UnitTacticalState {FuelRange=margin};
            var decoded=ContractJson.Decode<ObservationEnvelope>(ContractJson.Encode(row));
            Check(ContractValidation.Observation(decoded,true)==null&&decoded.OwnUnits[1].TacticalState?.FuelRange is
                {Basis:"recovery_margin",EstimateNauticalMiles:-3.1},"signed recovery range crosses the strict observation contract");
            decoded.OwnUnits[1].TacticalState!.FuelRange!.Basis="remaining_range";
            Check(ContractValidation.Observation(decoded,true)=="invalid_aircraft_fuel_range","negative unrestricted range is invalid");
            Console.WriteLine("Owned airborne range estimates passed (authored conversion, recovery, unlimited, absence and observation roundtrip).");
        }
    }
}

namespace SeaPower
{
    public partial class ObjectBase
    {
        public bool _unlimitedFuel;
        public FloatValue RangeOnMap {get;}=new FloatValue();
    }
    public sealed class FloatValue {public float Value {get;set;}}
}
