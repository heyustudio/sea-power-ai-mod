using System;
using SeaPowerAi.Adapter.Core;

namespace SeaPowerAi.Experiment.Tests;

internal static class CinemaFramingChecks
{
    internal static void Run()
    {
        static void Check(bool test,string reason){if(!test)throw new Exception(reason);}
        Check(CinemaFraming.Pass(false,20,1,1,out var ship)&&ship.Ahead>0&&ship.Across>0,"A ship sails past a camera placed ahead on one side");
        Check(CinemaFraming.Pass(true,350,1,1,out var air)&&air.Ahead>ship.Ahead&&air.Across>ship.Across,"An aircraft needs a wider angle with more lead");
        Check(CinemaFraming.Pass(true,350,1,-1,out var port)&&port.Across==-air.Across&&port.Ahead==air.Ahead,"Mirrored passes preserve their timing");
        Check(CinemaFraming.Pass(false,20,5,1,out var compressed)&&compressed.Ahead>ship.Ahead,"Scale placement by wall-clock travel, not just simulation velocity");
        Check(!CinemaFraming.Pass(false,1,1,1,out _)&&!CinemaFraming.Pass(true,750,50,1,out _)&&!CinemaFraming.Pass(true,float.NaN,1,1,out _),"Reject slow, unframeable and invalid passes");
        var cut=CinemaFraming.Chase(0,1);var end=CinemaFraming.Chase(11,1);var other=CinemaFraming.Chase(4,-1);
        Check(cut.Yaw>20&&end.Yaw>cut.Yaw&&end.Distance>cut.Distance&&end.Pitch>cut.Pitch&&other.Yaw<0,"Chase moves out from the rear quarter and mirrors side");
        Check(CinemaFraming.Chase(-1,1)==cut&&CinemaFraming.Chase(30,1)==end,"Time is clamped at both ends of a chase");
        Console.WriteLine("Cinema framing checks passed: planted-pass lead, mirrored clearance offset, compression bounds and eased rear-quarter chase (offline).");
    }
}
