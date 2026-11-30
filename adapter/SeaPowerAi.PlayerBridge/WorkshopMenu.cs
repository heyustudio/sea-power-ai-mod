using System;
using Newtonsoft.Json.Linq;
using Noesis;
using SeaPower;
using SeapowerUI;
using SeapowerUI.ViewModels;

namespace SeaPowerAi.PlayerBridge;

// Attach to the visible game menu's grid, not the HUD or an OS-level overlay.
internal sealed class WorkshopMenu
{
    private readonly WorkshopHost host;
    private readonly Action<bool> setMaster;
    private UserControl? window;
    private Grid? grid;
    private StackPanel? panel;
    private JObject? rendered;
    private string? lastError,openPage;
    private bool expanded,dirty;
    private double nextCheck;
    internal volatile bool Enabled;
    internal bool InMission;
    internal WorkshopMenu(WorkshopHost host,Action<bool> setMaster){this.host=host;this.setMaster=setMaster;}
    internal void Refresh(){dirty=true;}
    internal void Tick(double now)
    {
        if(now<nextCheck)return;nextCheck=now+.2;
        if(openPage!=null&&host.State!=null){host.OpenBrowser(openPage);openPage=null;}
        var current=MenuSystemViewModel.InstanceExists(false)?MenuSystemViewModel.Instance.CurrentWindow as UserControl:null;
        if(current is not (MainMenuView or PauseMenuView or MissionBriefView or ScenarioMenuView or CampaignMenuView or CampaignView or TutorialMenuView))current=null;
        if(!ReferenceEquals(current,window)){Detach();window=current;}
        if(window==null)return;
        if(panel==null){
            grid=FindGrid(window);if(grid==null)return;
            panel=new StackPanel{HorizontalAlignment=HorizontalAlignment.Right,VerticalAlignment=VerticalAlignment.Top,Margin=new Thickness(10,48,10,0),Width=248};
            Grid.SetRowSpan(panel,Math.Max(1,grid.RowDefinitions.Count));Grid.SetColumnSpan(panel,Math.Max(1,grid.ColumnDefinitions.Count));
            Panel.SetZIndex(panel,100);grid.Children.Add(panel);dirty=true;
        }
        if(dirty||expanded&&(!ReferenceEquals(rendered,host.State)||lastError!=host.Error))Draw();
    }
    private static Grid? FindGrid(UserControl view){
        if(view.Content is Grid root)return root;
        return FindChild(view,0);
    }
    private static Grid? FindChild(DependencyObject item,int depth){
        if(item is Grid g)return g;if(depth==5)return null;
        for(int i=0;i<VisualTreeHelper.GetChildrenCount(item);i++)if(FindChild(VisualTreeHelper.GetChild(item,i),depth+1) is Grid grid)return grid;
        return null;
    }
    internal void Detach(){if(panel!=null)grid?.Children.Remove(panel);panel=null;grid=null;window=null;expanded=false;}
    private void Button(string text,Action click,bool available=true){
        var button=new Button{Content=text,IsEnabled=available};button.Click+=(_,__)=>click();panel!.Children.Add(button);
    }
    private void Open(string page){openPage=page;host.Send(new{action="status"});}
    private void Draw(){
        var state=host.State;rendered=state;lastError=host.Error;dirty=false;panel!.Children.Clear();
        Button("Commander",()=>{expanded=!expanded;dirty=true;if(expanded){host.Send(new{action="master",enabled=Enabled});host.Send(new{action="status"});}});
        if(!expanded)return;
        Button("Enable Commander: "+(Enabled?"On":"Off"),()=>{setMaster(!Enabled);dirty=true;},!InMission);
        foreach(var setting in new[]{("Player AI","player"),("Opponent AI","opponent"),("Cinematic camera","cinematic"),("Save snapshots","snapshots")}){
            bool on=(bool?)state?[setting.Item2]==true;
            bool noOpponent=setting.Item2=="opponent"&&InMission&&SceneCreator.InstanceExists(false)&&SceneCreator.Instance.IsLoadingDone&&Globals._enemyTaskforce==null;
            Button(setting.Item1+": "+(noOpponent?"Unavailable":Enabled&&on?"On":"Off"),()=>host.Send(new{action=setting.Item2,enabled=!on}),Enabled&&state!=null&&!noOpponent);
        }
        if(state!=null){foreach(var side in new[]{"player","opponent"}){
            var profiles=(JArray)state["profiles"]!;string id=(string)state["assigned"]![side]!;int index=0;
            for(int i=0;i<profiles.Count;i++)if((string?)profiles[i]["id"]==id)index=i;
            var next=profiles[(index+1)%profiles.Count];bool lite=(bool?)state["lite"]?[side]==true;
            string label=side=="player"?"Player":"Opponent";
            Button(label+": "+(string?)profiles[index]["name"]+((bool?)state["configured"]?[side]==true?"":" (setup needed)"),
                ()=>host.Send(new{action="profile",revision=(int)state["revision"]!,side,id=(string)next["id"]!}),!InMission||window is MissionBriefView);
            Button(label+" mode: "+(lite?"Lite":"Full"),()=>host.Send(new{action="lite",revision=(int)state["revision"]!,side,enabled=!lite}),!InMission||window is MissionBriefView);
        }}
        Button("Configure providers & profiles…",()=>Open("commanders"));Button("Open Replays",()=>Open("replays"));
        if(lastError!=null||state==null)panel.Children.Add(new TextBlock{Text=lastError??"Starting companion…",TextWrapping=TextWrapping.Wrap});
    }
}
