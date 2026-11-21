using System;
using System.IO;
using System.Reflection;
using System.Text;
using HarmonyLib;

namespace SeaPowerAi.PlayerBridge;

// Optional companion discovery. Only the game's own selected mission is read;
// no window is opened. Hooks copy strings; only the transport worker touches disk.
internal sealed class CompanionPreview
{
    private readonly Harmony harmony=new Harmony("studio.heyu.seapower.companion.preview");
    private readonly Type mission;
    private readonly PropertyInfo title,description,file;
    private readonly MethodInfo selection,load;
    private readonly string directory;
    private static CompanionPreview? current;
    private bool started;
    private volatile string packet="menu\n\n\n";
    private string? written;
    private long nextHeartbeat;

    internal CompanionPreview(Assembly game,string directory)
    {
        this.directory=directory;
        mission=game.GetType("SeapowerUI.ViewModels.Mission",true)!;
        title=AccessTools.Property(mission,"Name");description=AccessTools.Property(mission,"Description");file=AccessTools.Property(mission,"FileName");
        var menu=game.GetType("SeapowerUI.ViewModels.ScenarioMenuViewModel",true)!;
        selection=AccessTools.PropertySetter(menu,"SelectedMission");load=AccessTools.Method(menu,"TryLoadBriefing",new[]{mission});
    }
    internal void Start()
    {
        if(started)return;started=true;current=this;
        harmony.Patch(selection,postfix:new HarmonyMethod(typeof(CompanionPreview),nameof(Selection)));
        harmony.Patch(load,postfix:new HarmonyMethod(typeof(CompanionPreview),nameof(Briefing)));
    }
    internal void Stop(){if(started){current=null;harmony.UnpatchSelf();}}
    private static void Selection(object? __0)=>current?.Read(__0,"selected");
    private static void Briefing(object? __0)=>current?.Read(__0,"briefing");
    private static string Text(object? s)=>Uri.EscapeDataString(s is string text && text.Length<=8192 ? text : "");
    private void Read(object? item,string state)
    {
        try
        {
            if(item==null || !mission.IsInstanceOfType(item)){packet="menu\n\n\n";return;}
            var name=Text(title.GetValue(item,null));var desc=Text(description.GetValue(item,null));var path=Text(file.GetValue(item,null));
            packet=state+"\n"+name+"\n"+desc+"\n"+path;
        }
        catch(Exception ex) when(!(ex is OutOfMemoryException)){packet="menu\n\n\n";}
    }
    internal void Publish(long ms)
    {
        string value=packet;if(value==written && ms<nextHeartbeat)return;
        var path=Path.Combine(directory,"preview");var temp=path+".tmp";
        File.WriteAllText(temp,value,new UTF8Encoding(false));
        if(File.Exists(path))File.Replace(temp,path,null);else File.Move(temp,path);
        written=value;nextHeartbeat=ms+3000;
    }
}
