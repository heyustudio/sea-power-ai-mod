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
    private readonly Harmony missionHooks=new Harmony("studio.heyu.seapower.companion.mission");
    private readonly Type mission;
    private readonly PropertyInfo title,description,file;
    private readonly MethodInfo selection,load,exit,unload,unloaded;
    private readonly Action beforeUnload,afterUnload;
    private readonly Func<string,bool> beforeLoad;
    internal Action<string>? SelectedFile;
    private readonly string directory;
    private static CompanionPreview? current;
    private bool started,working;
    private volatile string packet="menu\n\n\n";
    private string? selectedFile;
    private string? written;
    private long nextHeartbeat;
    internal readonly CompanionBriefings Briefings;
    internal readonly CompanionAutoExit AutoExit;
    internal readonly WorkshopOpeningReports? Openings;

    internal CompanionPreview(Assembly game,string directory,Action beforeUnload,Action afterUnload,Func<bool> playerAi,Func<bool> autoExit,Func<string,bool> beforeLoad,bool packaged)
    {
        this.directory=directory;this.beforeUnload=beforeUnload;this.afterUnload=afterUnload;this.beforeLoad=beforeLoad;Briefings=new CompanionBriefings(playerAi);
        AutoExit=new CompanionAutoExit(autoExit);
        if(packaged)Openings=new WorkshopOpeningReports(game);
        mission=game.GetType("SeapowerUI.ViewModels.Mission",true)!;
        title=AccessTools.Property(mission,"Name");description=AccessTools.Property(mission,"Description");file=AccessTools.Property(mission,"FileName");
        var menu=game.GetType("SeapowerUI.ViewModels.ScenarioMenuViewModel",true)!;
        selection=AccessTools.PropertySetter(menu,"SelectedMission");load=AccessTools.Method(menu,"TryLoadBriefing",new[]{mission});
        var manager=game.GetType("SeaPower.MissionManager",true)!;
        exit=AccessTools.Method(manager,"BeginAcceptedExit");unload=AccessTools.Method(manager,"DoUnload");unloaded=AccessTools.Method(manager,"SceneManager_missionUnloaded");
    }
    internal void Start()
    {
        if(started)return;started=true;current=this;
        harmony.Patch(selection,postfix:new HarmonyMethod(typeof(CompanionPreview),nameof(Selection)));
        harmony.Patch(load,postfix:new HarmonyMethod(typeof(CompanionPreview),nameof(Briefing)));
        harmony.Patch(exit,prefix:new HarmonyMethod(typeof(CompanionPreview),nameof(BeforeUnload)));
        harmony.Patch(unload,prefix:new HarmonyMethod(typeof(CompanionPreview),nameof(BeforeUnload)));
        harmony.Patch(unloaded,postfix:new HarmonyMethod(typeof(CompanionPreview),nameof(AfterUnload)));
        harmony.Patch(AccessTools.DeclaredMethod(typeof(SeaPower.MissionManager),"DoLoad"),prefix:new HarmonyMethod(typeof(CompanionPreview),nameof(Loading)));
        if(Openings!=null){
            harmony.Patch(AccessTools.DeclaredMethod(typeof(SeapowerUI.LinearCampaignView),"InitializeComponent"),postfix:new HarmonyMethod(typeof(WorkshopMenu),nameof(WorkshopMenu.CreatedCampaign)));
        }
    }
    internal void SetWorking(bool value){
        if(working==value)return;working=value;
        if(value){Openings?.Start(missionHooks);Briefings.Start(missionHooks);AutoExit.Start(missionHooks);ScenarioWaypoints.Start(missionHooks);}
        else{Openings?.Stop();Briefings.Stop();AutoExit.Stop();missionHooks.UnpatchSelf();}
    }
    private static void Loading(){
        if(current is not {} p)return;
        var path=SeaPower.Globals.currentMissionFilePath;
        p.Openings?.Clear();
        if(!p.beforeLoad(path)){p.selectedFile=null;p.packet="menu\n\n\n";return;}
        // Campaigns can load directly, without a scenario-picker selection. Do
        // not attribute that recording or briefing to the last menu selection.
        if(p.Openings!=null&&!string.Equals(p.selectedFile,path,StringComparison.OrdinalIgnoreCase))
            p.packet="loading\n"+Text(Path.GetFileNameWithoutExtension(path))+"\n\n"+Text(path);
    }
    internal void Stop(){if(started){SetWorking(false);current=null;harmony.UnpatchSelf();}}
    private static void Selection(object? __0)=>current?.Read(__0,"selected");
    private static void Briefing(object? __0)=>current?.Read(__0,"briefing");
    private static void BeforeUnload(){if(current is {} p){p.Briefings.Clear();p.beforeUnload();}}
    private static void AfterUnload(){if(current is {} p){p.Openings?.Clear();p.Briefings.Clear();p.selectedFile=null;p.packet="mission-ended\n\n\n";p.afterUnload();}}
    private static string Text(object? s)=>Uri.EscapeDataString(s is string text && text.Length<=8192 ? text : "");
    internal void LaunchState(string stage,CompanionScenario scenario)=>packet=stage+"\n"+Text(scenario.Title)+"\n"+Text(scenario.Description)+"\n"+Text(scenario.Path)+"\n"+scenario.Token;
    internal void ClearLaunch(CompanionScenario scenario){if(packet.EndsWith("\n"+scenario.Token,StringComparison.Ordinal))packet="menu\n\n\n";}
    private void Read(object? item,string state)
    {
        try
        {
            selectedFile=null;
            if(item==null || !mission.IsInstanceOfType(item)){packet="menu\n\n\n";SelectedFile?.Invoke("");return;}
            var raw=file.GetValue(item,null) as string??"";SelectedFile?.Invoke(raw);
            var name=Text(title.GetValue(item,null));var desc=Text(description.GetValue(item,null));var path=Text(raw);
            selectedFile=raw;packet=state+"\n"+name+"\n"+desc+"\n"+path;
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
