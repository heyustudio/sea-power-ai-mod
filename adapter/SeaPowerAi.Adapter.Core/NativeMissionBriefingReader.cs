using System;
using System.Collections.Generic;
using System.Reflection;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

/// <summary>
/// Reads the native current-side mission briefing cache populated at mission start. No UI,
/// file parsing, singleton creation or future-intelligence enumeration. The observation source
/// owns threading and scene/side lifetime; this reader needs no additional locks or thread guards.
/// </summary>
public sealed class NativeMissionBriefingReader
{
    public const string CapabilityCode="native-side-cache-v0";
    public const int MaximumTextUnits=8192;
    private readonly MethodInfo exists;
    private readonly Member instance,briefing,value;
    private string? lastText,lastReason;
    private MissionBriefing cached=new MissionBriefing();
    public long Revision {get;private set;}

    public NativeMissionBriefingReader(Assembly game)
    {
        Type log=game.GetType("SeaPower.EventLog",true)!;
        Type singleton=game.GetType("SeaPower.Singleton`1",true)!.MakeGenericType(log);
        exists=singleton.GetMethod("InstanceExists",BindingFlags.Static|BindingFlags.Public|BindingFlags.NonPublic,null,new[] {typeof(bool)},null)
            ?? throw new MissingMethodException("native_briefing_cache_guard");
        instance=NativePlayerObservationSource.Bind(singleton,"Instance");
        briefing=NativePlayerObservationSource.Bind(log,"MissionBriefing");
        value=NativePlayerObservationSource.Bind(briefing.ValueType,"Value");
    }
    public void Reset() {lastText=lastReason=null;cached=new MissionBriefing();Revision=0;}
    public MissionBriefing Capture()
    {
        string? text=null;
        // Instance would auto-create a Unity singleton if absent. Do not initialize game
        // systems just to observe them; source capture can try again after native startup.
        if ((bool)exists.Invoke(null,new object[] {false})!) text=value.Read(briefing.Read(instance.Read())) as string;
        string reason=string.IsNullOrWhiteSpace(text) ? "native_briefing_unavailable" : text!.Length>MaximumTextUnits ? "briefing_text_limit" : "native_side_briefing";
        if (reason!="native_side_briefing") text=null;
        if (text==lastText && reason==lastReason) return cached;
        var result=new MissionBriefing {Known=text!=null,ReasonCode=reason};
        if (text!=null)
        {
            var chunks=new List<string>();
            for (int start=0;start<text.Length;)
            {
                int count=Math.Min(128,text.Length-start);
                if (char.IsHighSurrogate(text[start+count-1])) count--;
                if (count==0 || chunks.Count==64) {result.Known=false;result.ReasonCode="briefing_text_limit";chunks.Clear();break;}
                chunks.Add(text.Substring(start,count));start+=count;
            }
            result.TextChunks=chunks.ToArray();
        }
        lastText=text;lastReason=reason;cached=result;Revision++;
        return result;
    }
}
