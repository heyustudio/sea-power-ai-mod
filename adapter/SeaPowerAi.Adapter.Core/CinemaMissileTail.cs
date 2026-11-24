namespace SeaPowerAi.Adapter.Core;

// The bridge, not the proposal clock, determines when the next cut may actually be applied.
public sealed class CinemaMissileTail<T> where T:class
{
    private T? followed;
    private float? until;public bool Active {get;private set;}
    public void Follow(T? subject){followed=subject;until=null;Active=false;}
    public bool Start(T destroyed){
        if(!ReferenceEquals(followed,destroyed)||Active)return false;
        Active=true;return true;
    }
    public bool NeedsFreeCamera=>Active&&!until.HasValue;
    // Measure from the first Free-camera frame, not from an earlier physics callback.
    public void Planted(float wallTime){if(NeedsFreeCamera)until=wallTime+1f;}
    public bool Holding(float wallTime)=>Active&&(!until.HasValue||wallTime<until.Value);
}
