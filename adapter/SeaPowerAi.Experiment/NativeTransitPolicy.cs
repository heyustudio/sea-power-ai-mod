namespace SeaPowerAi.Experiment;

/// <summary>Fingerprint-specific diagnostic mapping; not a general native controller classifier.</summary>
public static class NativeTransitPolicy
{
    public static bool Compatible(string state, bool externalCourseCommand, bool matchingCommandPosition)
    {
        if (externalCourseCommand || !matchingCommandPosition) return false;
        return state == "SubmarineStates.Default" || state == "SubmarineStates.SelectMovementType" ||
            state == "SubmarineStates.Sprint" || state == "SubmarineStates.Drift";
    }
}
