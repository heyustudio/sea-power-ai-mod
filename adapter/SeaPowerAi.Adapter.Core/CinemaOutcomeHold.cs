using System;

namespace SeaPowerAi.Adapter.Core;

// Render time only: a pause doesn't spend the crossing or the aftermath. A fly-through
// can finish the picture without the game reporting a hit (or destroying the round).
public sealed class CinemaOutcomeHold
{
    public const float AfterSeconds=3.2f, WaitSeconds=2.8f;
    private float elapsed,after,best;
    private bool resolved;
    public bool Active {get;private set;}
    public bool Resolved=>resolved;
    public void Start(float gap,bool alreadyEnded){Active=true;elapsed=after=0;best=gap;resolved=alreadyEnded;}
    public void End(){resolved=true;}
    public void Clear(){Active=false;}
    public bool Advance(float dt,float gap){
        if(!Active)return false;
        elapsed+=dt;
        if(!resolved){
            if(Passed(gap,best))resolved=true;
            best=Math.Min(best,gap);
        }else after+=dt;
        if(resolved?after>=AfterSeconds:elapsed>=WaitSeconds)Clear();
        return Active;
    }
    public static bool Near(float gap,float closingPerWallSecond,float lead)=>gap>=0&&closingPerWallSecond>0&&gap<=Math.Min(2500,Math.Max(100,closingPerWallSecond*lead));
    public static bool AirNear(float gap,float closingPerWallSecond,float lead)=>gap>=0&&closingPerWallSecond>0&&gap<=Math.Min(260,Math.Max(90,closingPerWallSecond*lead));
    public static bool ClosingWithin(float gap,float closingPerWallSecond,float lead)=>gap>=0&&closingPerWallSecond>0&&gap/closingPerWallSecond<=lead;
    // The terrain can meet a descending round before it reaches the centre of a land object.
    public static bool GroundCrossingWithin(float targetGap,float clearance,float terrainClosing,float lead)=>
        targetGap>=0&&targetGap<=2500&&ClosingWithin(clearance,terrainClosing,lead);
    public static bool Passed(float gap,float closest)=>gap>closest+Math.Max(8,closest*.16f);
}
