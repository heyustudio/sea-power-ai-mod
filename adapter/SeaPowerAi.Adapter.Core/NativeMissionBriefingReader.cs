using System;
using System.Collections;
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
    private readonly Member instance,briefing,value,scene,missionIni,sideName,languageInstance,language,intelligence,intelText,intelTime;
    private string? lastText,lastReason,lastSource;
    private MissionBriefing cached=new MissionBriefing();
    public long Revision {get;private set;}

    public NativeMissionBriefingReader(Assembly game)
    {
        Type log=game.GetType("SeaPower.EventLog",true)!;
        (exists,instance)=Singleton(game,log);
        briefing=NativePlayerObservationSource.Bind(log,"MissionBriefing");
        value=NativePlayerObservationSource.Bind(briefing.ValueType,"Value");
        intelligence=NativePlayerObservationSource.Bind(log,"Intelligence");
        Type intel=intelligence.ValueType.GetGenericArguments()[0];
        intelText=NativePlayerObservationSource.Bind(intel,"IntelligenceText");intelTime=NativePlayerObservationSource.Bind(intel,"Time");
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
            if (ini!=null)
            {
                if (!string.IsNullOrWhiteSpace(side)) text=ReadLocalized(ini,selectedLanguage,side+"StartMessage");
                source="native_start_orders";
                if (string.IsNullOrWhiteSpace(text)) {text=ReadLocalized(ini,selectedLanguage,"Description");source="published_scenario_description";}
            }
        }
        bool known=!string.IsNullOrWhiteSpace(text) && text!.Length<=MaximumTextUnits;
        string reason=string.IsNullOrWhiteSpace(text) ? "native_briefing_unavailable" : !known ? "briefing_text_limit" : source;
        if (!known) text=null;
        if (text==lastText && reason==lastReason && source==lastSource) return cached;
        var result=new MissionBriefing {Known=text!=null,Source=source,ReasonCode=reason};
        if (text!=null)
        {
            result.TextChunks=Chunks(text,64);
            if (result.TextChunks.Length==0) {result.Known=false;result.ReasonCode="briefing_text_limit";}
        }
        lastText=text;lastReason=reason;lastSource=source;cached=result;Revision++;
        return result;
    }

    private string? ReadLocalized(object ini,string selected,string key)
    {
        string? text=readText.Invoke(ini,new object[] {"Language_"+selected,key,"",false}) as string;
        if (string.IsNullOrWhiteSpace(text) && selected!="en") text=readText.Invoke(ini,new object[] {"Language_en",key,"",false}) as string;
        return text?.Replace("\\n","\n");
    }

    public MissionReport[] ReleasedIntelligence()
    {
        // Intelligence is the published collection. AllIntelligence also holds future reports.
        if (!(bool)exists.Invoke(null,new object[] {false})! || !(intelligence.Read(instance.Read()) is IList reports)) return Array.Empty<MissionReport>();
        var result=new List<MissionReport>();
        for (int i=Math.Max(0,reports.Count-8);i<reports.Count;i++)
        {
            object? item=reports[i];if (item==null || !(intelText.Read(item) is string text) || string.IsNullOrWhiteSpace(text)) continue;
            var report=MissionReport.Create("intel",text,(intelTime.Read(item) as DateTime?)?.ToString("s"));
            if (report!=null) result.Add(report);
        }
        return result.ToArray();
    }

    internal static string[] Chunks(string text,int limit)
    {
        var chunks=new List<string>();
        for (int start=0;start<text.Length;)
        {
            int count=Math.Min(128,text.Length-start);
            if (char.IsHighSurrogate(text[start+count-1])) count--;
            if (count==0 || chunks.Count==limit) return Array.Empty<string>();
            chunks.Add(text.Substring(start,count));start+=count;
        }
        return chunks.ToArray();
    }
}
