using System;
using System.Collections;
using System.Net;
using System.Reflection;
using System.Text.RegularExpressions;
using HarmonyLib;
using SeaPower;
using SeaPowerAi.Adapter.Core;
using UnityEngine;

namespace SeaPowerAi.PlayerBridge;

// The two stock radio channels can prepare, defer or drop a transmission before a clip plays.
internal sealed class CinemaRadio
{
    private static readonly Type channel=AccessTools.Inner(typeof(VoiceMessage),"VoiceChannel"),tx=AccessTools.Inner(typeof(VoiceMessage),"VoiceTransmission");
    private static readonly FieldInfo channels=AccessTools.Field(typeof(VoiceMessage),"_channels"),audio=AccessTools.Field(channel,"Source"),transmission=AccessTools.Field(channel,"Transmission"),speaker=AccessTools.Field(tx,"Speaker"),key=AccessTools.Field(tx,"Key"),frame=AccessTools.Field(tx,"Frame");
    private readonly (int Frame,SeapowerUI.ViewModels.Alert? Alert)[] alerts=new (int,SeapowerUI.ViewModels.Alert?)[16];private int write;private SeapowerUI.ViewModels.Alert? lastAlert;private bool baseline;
    private object? last;private string text="",sent="",reason="",subject="";private bool wasActive;
    public void Reset(){last=null;text=sent=reason=subject="";wasActive=false;baseline=false;lastAlert=null;Array.Clear(alerts,0,alerts.Length);}
    private static string Plain(string s)=>WebUtility.HtmlDecode(Regex.Replace(s.Length>2048?s.Substring(0,2048):s,"<[^>]+>","")).Trim();
    public void Update(CinemaLink link,int epoch,NativePlayerObservationSource actors){var ui=Globals._mainGameViewModel;string current="",who="",why="";bool active=false,changed=false;
        var log=ui.EventLog?.Alerts;if(log!=null&&log.Count>0&&log[0]!=lastAlert){if(baseline)for(int i=0;i<Math.Min(4,log.Count)&&log[i]!=lastAlert;i++)alerts[write++%alerts.Length]=(Time.frameCount,log[i]);lastAlert=log[0];}baseline=true;
        if(RadioSequencePlayer.InstanceExists(false)&&ui.RadioSubtitle is {IsVisible:true} sub){current=Plain(sub.SpeakerName+": "+sub.Text);active=true;}
        else{object? foreground=null;float volume=-1;
            if(VoiceMessage.InstanceExists(false)&&channels.GetValue(VoiceMessage.Instance) is IList all)
                for(int i=0;i<Math.Min(all.Count,2);i++){var c=all[i];if(audio.GetValue(c) is AudioSource a&&a.isPlaying&&!a.mute&&a.volume>volume&&transmission.GetValue(c) is object m){foreground=m;volume=a.volume;}}
            if(foreground!=null){active=true;if(!ReferenceEquals(last,foreground)){last=foreground;changed=true;text=Describe(foreground);subject=actors.RadioSpeakerId(speaker.GetValue(foreground))??"";
                    var k=key.GetValue(foreground) as string;reason=k switch{
                        "SAMFired" or "ASHMFired" or "ARMFiredAir" or "AAM_SARH_Fired" or "AAM_IR_Fired" or "AAM_ARS_Fired"=>"launch",
                        "WeHit"=>"impact","MissileIncoming_Surface" or "MissileIncoming_Sam" or "MissileIncoming"=>"alarm",_=>""};
                    // Only an explicit localized track number in the released line may identify a camera target. Host rechecks platform/plot eligibility.
                    if(k!=null&&(k.StartsWith("ClassifiedHostile",StringComparison.Ordinal)||k=="TrackClassified"||k=="TrackNumber")){
                        var ids=Regex.Matches(text,@"\btrack\s+#?(\d+)\b",RegexOptions.IgnoreCase);if(ids.Count==1){subject="track-"+ids[0].Groups[1].Value;reason="identification";}}
                }current=text;who=subject;why=reason;}else last=null;
        }
        if(changed||active!=wasActive||current!=sent){wasActive=active;sent=current;link.Report("radio",epoch,current.Length>550?current.Substring(0,550):current,active,who,why,at:GameTime.missionElapsedTime);}
    }
    private string Describe(object m){var id=key.GetValue(m) as string;var actor=speaker.GetValue(m) as ObjectBase;if(string.IsNullOrEmpty(id)||!LanguageResourceHandler.InstanceExists(false))return "[Crew radio]";
        var lang=LanguageResourceHandler.Instance;var name=actor!=null&&actor.IsPlayerObject?actor.Name.Value:"";
        foreach(var section in new[]{"OrderLog","Contact"}){var raw=lang.getText(section,id,false,false);if(string.IsNullOrWhiteSpace(raw)||raw==id||raw=="UNINITIALISED")continue;
            var template=Plain(raw).Replace("${Name}: ",name.Length>0?name+": ":"");if(!template.Contains("${"))return template;
            // A released, formatted alert can supply the spoken numbers. Never read actual target state to fill a placeholder.
            var pattern="^"+Regex.Replace(Regex.Escape(template),@"\\\$\\\{\w+}",".{0,100}")+"$";
            var alerts=Globals._mainGameViewModel.EventLog.Alerts;for(int i=0;i<Math.Min(4,alerts.Count);i++){
                var alert=alerts[i];if(actor==null||alert.RaisingObject!=actor)continue;var t=Plain(alert.GetAlertText()??"");if(Regex.IsMatch(t,pattern))return t;}
            break;
        }
        // Composite contact calls need not have a one-to-one localization key. Match their already-released UI line at submission, then display it at playback.
        int submitted=(int)frame.GetValue(m);SeapowerUI.ViewModels.Alert? matched=null;foreach(var a in alerts){if(a.Alert==null||a.Frame<submitted||a.Frame>submitted+1||a.Alert.RaisingObject!=actor)continue;if(matched!=null){matched=null;break;}matched=a.Alert;}
        if(matched!=null){var t=Plain(matched.GetAlertText()??"");if(t.Length>0)return t;}return name.Length>0?name+": [Crew radio]":"[Crew radio]";
    }
}
