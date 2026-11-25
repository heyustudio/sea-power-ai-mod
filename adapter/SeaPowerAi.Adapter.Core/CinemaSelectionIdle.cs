namespace SeaPowerAi.Adapter.Core;

// Monotonic wall time on the game thread, independent of the simulation clock and cut cadence.
public sealed class CinemaSelectionIdle
{
    private const double IdleSeconds=30;
    private bool active;
    private double resumeAt;

    public bool SetActive(bool value,double now)
    {
        if(active==value)return false;
        active=value;
        if(active)resumeAt=now+IdleSeconds;
        return active;
    }

    public bool RecordSelection(double now,bool directorWrite)
    {
        if(!active||directorWrite)return false;
        resumeAt=now+IdleSeconds;
        return true;
    }

    public bool CanCut(double now)=>!active||now>=resumeAt;
}
