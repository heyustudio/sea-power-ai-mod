using System;

namespace SeaPowerAi.Adapter.Core;

/// <summary>Presentation geometry only. Distances are nautical miles and shot time is spectator wall time.</summary>
public static class CinemaFraming
{
    private static float Clamp(float v,float min,float max)=>Math.Max(min,Math.Min(max,v));
    private static float Ease(float t){t=Clamp(t,0,1);return t*t*(3-2*t);}

    public static bool Pass(bool air,float knots,double rate,int side,out (float Ahead,float Across,float LookAhead) frame)
    {
        frame=default;
        var speed=Math.Abs(knots)*rate;
        // A planted camera is useful only if it can frame at least a few wall seconds of travel.
        if(!(speed>=(air?40:4)&&speed<=(air?1800:260)))return false;
        float travel=(float)(speed/3600);
        var ahead=Clamp(travel*(air?3.5f:6f),air?.14f:.018f,air?1.6f:.40f);
        var across=Clamp(travel*(air?2.3f:1.75f),air?.16f:.065f,air?1.1f:.22f);
        frame=(ahead,(side<0?-1:1)*across,Math.Min(across*.18f,travel*.65f));return true;
    }

    public static (float Yaw,float Pitch,float Distance) Chase(float seconds,int side)
    {
        // Ease outward from the aft quarter rather than pinning the camera to the flight axis.
        float drift=Ease(seconds/11);
        return ((side<0?-1:1)*(32+16*drift),9+4*drift,1.52f+.42f*drift);
    }
}
