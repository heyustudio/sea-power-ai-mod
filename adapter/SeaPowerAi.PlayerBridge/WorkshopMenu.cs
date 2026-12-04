using System;
using System.Collections.Generic;
using System.Reflection;
using HarmonyLib;
using Newtonsoft.Json.Linq;
using Noesis;
using SeaPower;
using SeapowerUI;
using SeapowerUI.ViewModels;

namespace SeaPowerAi.PlayerBridge;

internal sealed class WorkshopMenu
{
    private readonly WorkshopHost host;
    private readonly Action<bool> setMaster;
    private readonly List<Action> bindings=new List<Action>();
    private UserControl? window;
    private Grid? grid;
    private StackPanel? panel;
    private FrameworkElement? frame;
    private Grid? shade;
    private ResourceDictionary? windowResources;
    private WorkshopSetupView? setup;
    private string? shape,failedPage;
    private bool expanded,syncing,noOpponent;
    private JObject? state;
    private static WeakReference<LinearCampaignView>? campaignView;
    private static readonly PropertyInfo? campaignBriefingVisible=AccessTools.Property(
        typeof(LinearCampaignView).Assembly.GetType("SeapowerUI.ViewModels.LinearCampaignViewModel"),"IsMissionBriefingVisible");
    private double nextCheck;
    internal volatile bool Enabled;
    internal bool InMission;
    internal string? MissionPath;
    internal WorkshopMenu(WorkshopHost host,Action<bool> setMaster){this.host=host;this.setMaster=setMaster;}
    internal void Refresh(){shape=null;}
    internal static void CreatedCampaign(LinearCampaignView __instance)=>campaignView=new WeakReference<LinearCampaignView>(__instance);
    private static bool CampaignBriefingOpen(LinearCampaignView campaign)=>campaign.IsLoaded&&campaign.IsVisible&&
        campaign.DataContext is object vm&&campaignBriefingVisible?.GetValue(vm,null) is true;
    internal void Tick(double now,bool inEncyclopedia){
        if(now<nextCheck)return;nextCheck=now+.2;
        var old=state;state=host.State;
        if(state?["master"]?.Value<bool>() is bool master)setMaster(master);
        if(inEncyclopedia)return;
        var current=MenuSystemViewModel.InstanceExists(false)?MenuSystemViewModel.Instance.CurrentWindow as UserControl:null;
        if(!InMission&&current is BlankMenuView&&campaignView!=null&&campaignView.TryGetTarget(out var campaign)&&CampaignBriefingOpen(campaign))current=campaign;
        if(current is not (MainMenuView or ScenarioMenuView or MissionBriefView or PauseMenuView) &&
            !(current is LinearCampaignView linear && CampaignBriefingOpen(linear)))current=null;
        if(!ReferenceEquals(current,window)){Detach();window=current;}
        if(window==null)return;
        if(setup!=null){setup.Tick();return;}
        if(grid==null){grid=FindGrid(window,0);if(grid==null)return;}
        noOpponent=InMission&&SceneCreator.InstanceExists(false)&&SceneCreator.Instance.IsLoadingDone&&Globals._enemyTaskforce==null;
        // Only rebuild when the set of controls changes. Checked state, selection, and status text update in place.
        string layout=expanded?$"open:{state!=null}:{state?["providerConnected"]}:{HasProfiles}:{InMission}:{noOpponent}:{failedPage}:{host.Error}":"closed";
        if(layout!=shape){Draw();shape=layout;}
        else if(!ReferenceEquals(state,old)){syncing=true;try{foreach(var bind in bindings)bind();}finally{syncing=false;}}
    }
    private static Grid? FindGrid(DependencyObject item,int depth){
        if(item is Grid g)return g;if(depth==5)return null;
        for(int i=0;i<VisualTreeHelper.GetChildrenCount(item);i++)if(FindGrid(VisualTreeHelper.GetChild(item,i),depth+1) is Grid grid)return grid;
        return null;
    }
    private void CloseSetup(){setup?.Dispose();setup=null;if(shade!=null)grid?.Children.Remove(shade);shade=null;shape=null;}
    internal void Detach(){if(setup!=null)CloseSetup();if(frame!=null)grid?.Children.Remove(frame);frame=null;panel=null;grid=null;window=null;expanded=false;shape=null;bindings.Clear();failedPage=null;}
    private void Open(string page){
        if(state?["port"]?.Value<int>() is not int port)return;
        // The mission scripting runtime owns a network-isolated Chromium process, including at briefing.
        if(InMission||window is MissionBriefView){host.OpenBrowser(page);return;}
        failedPage=null;
        var viewport=new Border();
        var body=new StackPanel{Margin=new Thickness(4)};body.Children.Add(viewport);
        var external=Button(body,"Open in browser",()=>setup?.RequestClose(()=>host.OpenBrowser(page)));
        external.HorizontalAlignment=HorizontalAlignment.Right;
        var dialog=Popover("Providers & profiles",body,()=>setup?.RequestClose());
        dialog.HorizontalAlignment=HorizontalAlignment.Center;dialog.VerticalAlignment=VerticalAlignment.Center;
        shade=new Grid{Background=new SolidColorBrush(Color.FromArgb(90,0,0,0))};shade.Children.Add(dialog);
        void SizeViewport(){viewport.Width=Math.Max(1,Math.Min(840,grid!.ActualWidth-48));viewport.Height=Math.Max(1,Math.Min(675,grid.ActualHeight-110));}
        SizeViewport();shade.SizeChanged+=(_,__)=>{if(grid!=null)SizeViewport();};
        Attach(shade,101);shade.UpdateLayout();
        setup=new WorkshopSetupView($"http://127.0.0.1:{port}/?embedded=1#{page}",viewport,CloseSetup,()=>{CloseSetup();failedPage=page;});setup.Open();
    }
    private void Bind(Action update){bindings.Add(update);update();}
    private SeapowerUI.Window Popover(string title,FrameworkElement body,Action close){
        // The game's menu popovers import this dictionary locally. The global theme alone has no title-bar buttons.
        windowResources??=(ResourceDictionary)GUI.LoadXaml("Assets/Scripts/Campaign/Window.xaml");
        var popover=new SeapowerUI.Window{Header=title,Content=body,Style=(Style)windowResources[typeof(SeapowerUI.Window)],
            Template=(ControlTemplate)windowResources["WindowLayoutNoScroll"],ResizeHandleWidth=0,
            Closable=true,CloseAction=new DelegateCommand(_=>close()),CanResize=false,Draggable=false};
        // The native drag-delta handler can move a window even when Draggable is false.
        popover.Loaded+=(_,__)=>{if(popover.HeaderThumb is Thumb grip)grip.IsHitTestVisible=false;};
        return popover;
    }
    private void Attach(FrameworkElement element,int z){
        Grid.SetRowSpan(element,Math.Max(1,grid!.RowDefinitions.Count));Grid.SetColumnSpan(element,Math.Max(1,grid.ColumnDefinitions.Count));
        Panel.SetZIndex(element,z);grid.Children.Add(element);
    }
    private Button Button(Panel parent,string label,Action click){
        var control=new Button{Content=label,Margin=new Thickness(0,2,0,2)};control.Click+=(_,__)=>click();parent.Children.Add(control);return control;
    }
    private static TextBlock Text(Panel parent,string text,int size=15,int top=0){
        var label=new TextBlock{Text=text,FontSize=size,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,top,0,2)};parent.Children.Add(label);return label;
    }
    private void Check(Panel parent,object label,Func<bool> value,Func<bool> available,Action<bool> change){
        var box=new CheckBox{Content=label,Margin=new Thickness(0,2,0,2),VerticalContentAlignment=VerticalAlignment.Center};
        box.Click+=(_,__)=>{if(!syncing&&available())change(box.IsChecked==true);};parent.Children.Add(box);
        Bind(()=>{box.IsChecked=value();box.IsEnabled=available();box.Opacity=box.IsEnabled?1f:.45f;});
    }
    private void Toggle(Panel parent,string label,string key){
        Check(parent,label,()=>(bool?)state?[key]==true,()=>Enabled&&state!=null,v=>host.Send(new{action=key,enabled=v}));
    }
    private void Draw(){
        if(frame!=null)grid!.Children.Remove(frame);bindings.Clear();panel=new StackPanel();
        if(expanded){
            panel.Margin=new Thickness(10,6,10,8);
            frame=Popover("Commander",panel,()=>{expanded=false;shape=null;});
        }else{
            frame=panel;
            var launcher=Button(panel,"",()=>{expanded=true;shape=null;host.Send(new{action="status"});});
            // Match Sea Power's Color.SeaPowerRed (#c04a3c); switch to button hover foreground while hovered so "ON" stays legible on the red hover fill.
            var accent=new SolidColorBrush(Color.FromRgb(0xc0,0x4a,0x3c));
            Run? onStatus=null;
            void PaintOn(){if(onStatus==null)return;if(launcher.IsMouseOver)onStatus.ClearValue(TextElement.ForegroundProperty);else onStatus.Foreground=accent;}
            launcher.MouseEnter+=(_,__)=>PaintOn();
            launcher.MouseLeave+=(_,__)=>PaintOn();
            Bind(()=>{
                if(Enabled){
                    var label=new TextBlock();
                    label.Inlines.Add(new Run("Commander "));
                    onStatus=new Run("ON"){FontWeight=FontWeights.Bold};
                    PaintOn();
                    label.Inlines.Add(onStatus);
                    launcher.Content=label;
                }else{
                    onStatus=null;
                    launcher.Content="Commander OFF";
                }
            });
        }
        frame.HorizontalAlignment=HorizontalAlignment.Right;frame.VerticalAlignment=VerticalAlignment.Top;
        // Clear the 44x44 top-right close button (Margin 28) on the linear campaign modal briefing overlay.
        frame.Margin=window is LinearCampaignView?new Thickness(12,28,84,12):new Thickness(12);
        frame.Width=expanded?320:150;Attach(frame,100);
        if(!expanded)return;
        // Read a fresh receipt before enabling a control; opening this panel never writes a preference.
        bool OutsideMission()=>!InMission&&window is not MissionBriefView;
        Check(panel,"Enable Commander",()=>Enabled,()=>state!=null&&(!Enabled||OutsideMission()),v=>{
            if(v||OutsideMission())host.Send(new{action="master",enabled=v,path=MissionPath});
        });
        if(state==null){Text(panel,host.Error??"Starting companion…",14,6);if(host.Error!=null)Button(panel,"Retry",()=>host.Send(new{action="status"}));}
        else{
            if(!HasProfiles){
                bool connected=(bool?)state["providerConnected"]==true;
                Text(panel,connected?"Check provider setup to finish your first AI profile.":"Connect a model provider to enable AI play.",15,16);
                Button(panel,connected?"Review setup…":"Connect a provider…",()=>Open(connected?"commanders":"providers"));
            }else{
                Text(panel,"AI Commanders",17,16);
                // Match the friendly and opposing label colors in companion/shared/ntds.ts.
                Side("player","Player AI",Color.FromRgb(0x94,0xc6,0xe8));
                Side("opponent","Opponent AI",Color.FromRgb(0xeb,0x88,0x83));
                Button(panel,InMission?"Providers & profiles in browser…":"Providers & profiles…",()=>Open("commanders"));
                if(InMission&&window is not MissionBriefView)Text(panel,"Profile edits apply next mission.",13);
            }
            Text(panel,"Camera & recording",17,18);Toggle(panel,"Cinematic camera","cinematic");Toggle(panel,"Save snapshots","snapshots");
            Button(panel,"Open replays",()=>host.OpenBrowser("replays"));
            if(failedPage is string page){Text(panel,"In-game setup could not open.",14,4);Button(panel,"Open in browser",()=>host.OpenBrowser(page));}
            if(host.Error!=null)Text(panel,host.Error,14,4);
        }
        Text(panel,"Sea Power Commander by admiral_hy",14,18);Text(panel,"v"+CommanderRelease.MenuVersion,12);
    }
    private bool HasProfiles=>state?["profiles"] is JArray {Count:>0};
    private string? SideModel(string side){
        var active=(string?)state?["current"]?[side]?["model"];
        if(active!=null||InMission&&window is not MissionBriefView)return active;
        var id=(string?)state?["assigned"]?[side];
        if(state?["profiles"] is JArray profiles)foreach(var p in profiles)if((string?)p["id"]==id)return (string?)p["model"];
        return null;
    }
    private void Side(string side,string label,Color color){
        bool absent=side=="opponent"&&noOpponent;
        string? Ready()=>(string?)state?["readiness"]?[side];
        var row=new Grid{Margin=new Thickness(0,3,0,3)};panel!.Children.Add(row);
        row.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(130)});
        row.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(1,GridUnitType.Star)});
        var name=new TextBlock{Text=label,Foreground=new SolidColorBrush(color)};
        Check(row,name,()=>(bool?)state?[side]==true&&!absent,()=>Enabled&&!absent&&(Ready()=="ready"||(bool?)state?[side]==true),v=>host.Send(new{action=side,enabled=v}));
        var model=Text(row,"",14);Grid.SetColumn(model,1);model.VerticalAlignment=VerticalAlignment.Center;
        Bind(()=>model.Text=absent?"Unavailable":SideModel(side)??"—");
        if(absent)return;
        var repair=Button(panel,"",()=>Open(Ready()=="provider"?"providers":"profiles"));Bind(()=>{
            repair.Visibility=Ready()=="ready"?Visibility.Collapsed:Visibility.Visible;repair.Content=Ready()=="provider"?"Reconnect provider…":"Choose another model…";
        });
    }
}
