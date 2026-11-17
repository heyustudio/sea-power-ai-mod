using System;
using System.Collections.Generic;
using System.Reflection;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

/// <summary>
/// Reads native current-side briefing/initial orders from already-loaded mission state. No UI,
/// file parsing, singleton creation or future-intelligence enumeration. The observation source
/// owns threading and scene/side lifetime; this reader needs no additional locks or thread guards.
/// </summary>
public sealed class NativeMissionBriefingReader
{
    public const string CapabilityCode="native-side-intent-v1";
    public const int MaximumTextUnits=8192;
    private readonly MethodInfo exists,sceneExists,languageExists,readText;
    private readonly Member instance,briefing,value,scene,missionIni,sideName,languageInstance,language;
    private string? lastText,lastReason,lastSource;
    private MissionBriefing cached=new MissionBriefing();
    public long Revision {get;private set;}

    public NativeMissionBriefingReader(Assembly game)
    {
        Type log=game.GetType("SeaPower.EventLog",true)!;
        (exists,instance)=Singleton(game,log);
        briefing=NativePlayerObservationSource.Bind(log,"MissionBriefing");
        value=NativePlayerObservationSource.Bind(briefing.ValueType,"Value");
        Type creator=game.GetType("SeaPower.SceneCreator",true)!,languages=game.GetType("SeaPower.LanguageResourceHandler",true)!;
        (sceneExists,scene)=Singleton(game,creator);(languageExists,languageInstance)=Singleton(game,languages);
        missionIni=NativePlayerObservationSource.Bind(creator,"MissionIni");sideName=NativePlayerObservationSource.Bind(creator,"PlayerSideName");
        language=NativePlayerObservationSource.Bind(languages,"Language");
        readText=missionIni.ValueType.GetMethod("readValue",new[] {typeof(string),typeof(string),typeof(string),typeof(bool)})
            ?? throw new MissingMethodException("native_mission_text_accessor");
    }
    private static (MethodInfo,Member) Singleton(Assembly game,Type type)
    {
        Type singleton=game.GetType("SeaPower.Singleton`1",true)!.MakeGenericType(type);
        return (singleton.GetMethod("InstanceExists",BindingFlags.Static|BindingFlags.Public|BindingFlags.NonPublic,null,new[] {typeof(bool)},null)
            ?? throw new MissingMethodException("native_briefing_cache_guard"),NativePlayerObservationSource.Bind(singleton,"Instance"));
    }
    public void Reset() {lastText=lastReason=lastSource=null;cached=new MissionBriefing();Revision=0;}
    public MissionBriefing Capture()
    {
        string? text=null;string source="native_side_cache";
        // Instance would auto-create a Unity singleton if absent. Do not initialize game
        // systems just to observe them; source capture can try again after native startup.
        if ((bool)exists.Invoke(null,new object[] {false})!) text=value.Read(briefing.Read(instance.Read())) as string;
        if (string.IsNullOrWhiteSpace(text) && (bool)sceneExists.Invoke(null,new object[] {false})!)
        {
            // Some native missions use initial side orders rather than the older briefing
            // cache. Read that named field from already-loaded mission memory, not a file,
            // rendered popup or the trigger/future-message collections. Logging is disabled.
            object? creator=scene.Read(),ini=missionIni.Read(creator);
            string? side=sideName.Read(creator) as string;
            string selectedLanguage=(bool)languageExists.Invoke(null,new object[] {false})! ? language.Read(languageInstance.Read()) as string ?? "en" : "en";
            if (ini!=null && !string.IsNullOrWhiteSpace(side))
            {
                text=readText.Invoke(ini,new object[] {"Language_"+selectedLanguage,side+"StartMessage","",false}) as string;
                if (string.IsNullOrWhiteSpace(text) && selectedLanguage!="en") text=readText.Invoke(ini,new object[] {"Language_en",side+"StartMessage","",false}) as string;
                source="native_start_orders";
            }
        }
        bool known=!string.IsNullOrWhiteSpace(text) && text!.Length<=MaximumTextUnits;
        string reason=string.IsNullOrWhiteSpace(text) ? "native_briefing_unavailable" : !known ? "briefing_text_limit" : source=="native_start_orders" ? "native_initial_orders" : "native_side_briefing";
        if (!known) text=null;
        if (text==lastText && reason==lastReason && source==lastSource) return cached;
        var result=new MissionBriefing {Known=text!=null,Source=source,ReasonCode=reason};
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
        lastText=text;lastReason=reason;lastSource=source;cached=result;Revision++;
        return result;
    }
}
