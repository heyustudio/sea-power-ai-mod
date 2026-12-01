using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using BepInEx.Logging;
using HarmonyLib;
using Noesis;
using SeapowerUI.ViewModels;
using SeaPowerAi.Contracts;
using EventWindow=SeapowerUI.Window;

namespace SeaPowerAi.PlayerBridge;

internal sealed class CommanderTraffic
{
    private const int HistoryLimit=64;
    private static readonly Entry Empty=new Entry("No transmissions received.");
    private const string ListMarkup=@"<ListBox xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation'
        Background='{DynamicResource Brush.Window.BackgroundDark}'
        HorizontalContentAlignment='Stretch' ScrollViewer.HorizontalScrollBarVisibility='Disabled'
        ScrollViewer.CanContentScroll='True' VirtualizingPanel.IsVirtualizing='True' VirtualizingPanel.VirtualizationMode='Recycling'>
        <ListBox.ItemsPanel><ItemsPanelTemplate><VirtualizingStackPanel/></ItemsPanelTemplate></ListBox.ItemsPanel>
        <ListBox.ItemTemplate>
            <DataTemplate><Border Padding='5,4'><StackPanel>
                <TextBlock Visibility='{Binding HeadingVisibility}' TextWrapping='Wrap'><Run Text='{Binding Time}'/><Run Text='{Binding Sender}' Foreground='{Binding SenderInk}'/><Run Text='{Binding Arrow}'/><Run Text='{Binding Recipient}' Foreground='{Binding RecipientInk}'/></TextBlock>
                <TextBlock Text='{Binding Text}' TextWrapping='Wrap'/>
            </StackPanel></Border></DataTemplate>
        </ListBox.ItemTemplate>
    </ListBox>";
    private static CommanderTraffic? current;
    private readonly Harmony harmony=new Harmony("studio.heyu.seapower.companion.traffic");
    private readonly ManualLogSource log;
    private readonly ObservableCollection<Entry> history=new ObservableCollection<Entry>{Empty};
    private readonly Dictionary<int,Brush> inks=new Dictionary<int,Brush>();
    private EventWindow? window;
    private TabControl? tabs;
    private TabItem? tab;
    private ListBox? list;
    private bool enabled,failed;

    public sealed class Entry
    {
        public string Time {get;}="";
        public string Sender {get;}="";
        public string Recipient {get;}="";
        public string Arrow=>Recipient.Length==0?"":" → ";
        public string Text {get;}
        public Brush? SenderInk {get;}
        public Brush? RecipientInk {get;}
        public Visibility HeadingVisibility=>Sender.Length==0?Visibility.Collapsed:Visibility.Visible;

        internal Entry(string text){Text=text;}
        internal Entry(CommanderReport report,Brush senderInk,Brush? recipientInk)
        {Time=report.Time+"   ";Sender=report.Sender!;Recipient=report.Recipient??"";Text=report.Text!;SenderInk=senderInk;RecipientInk=recipientInk;}
    }

    internal CommanderTraffic(ManualLogSource log)
    {
        this.log=log;
        // The Event Log can already be open when Commander is enabled from the pause menu.
        try{
            harmony.Patch(AccessTools.DeclaredMethod(typeof(EventWindow),nameof(EventWindow.OnInitialized)),
                postfix:new HarmonyMethod(typeof(CommanderTraffic),nameof(WindowInitialized)));
            current=this;
        }catch(Exception e) when(e is not OutOfMemoryException){Unavailable(e);}
    }

    internal void SetEnabled(bool value)
    {
        if(enabled==value)return;
        enabled=value;
        if(value)ShowTab();else{HideTab();Reset();}
    }

    private static void WindowInitialized(EventWindow __instance)
    {
        if(current is not {} traffic||traffic.failed||__instance.DataContext is not EventLogViewModel||
            __instance.Content is not Grid grid||ReferenceEquals(traffic.window,__instance))return;
        try{
            foreach(var child in grid.Children){
                if(child is not TabControl nativeTabs)continue;
                traffic.Attach(__instance,nativeTabs);return;
            }
            traffic.Unavailable(new MissingMemberException("Event Log tabs"));
        }catch(Exception e) when(e is not OutOfMemoryException){traffic.Unavailable(e);}
    }

    private void Attach(EventWindow owner,TabControl nativeTabs)
    {
        Detach();
        window=owner;tabs=nativeTabs;window.Unloaded+=WindowUnloaded;
        if(enabled)ShowTab();
    }

    private void ShowTab()
    {
        if(tabs==null||failed)return;
        try{
            var feed=(ListBox)GUI.ParseXaml(ListMarkup);
            var item=new TabItem{Header="Command Traffic",Content=feed};
            tab=item;list=feed;
            tabs.Items.Add(item);
            tabs.SelectionChanged+=TabSelected;
        }catch(Exception e) when(e is not OutOfMemoryException){Unavailable(e);}
    }

    private void TabSelected(object sender,SelectionChangedEventArgs e)
    {
        if(ReferenceEquals(e.Source,tabs)&&list!=null)list.ItemsSource=ReferenceEquals(tabs!.SelectedItem,tab)?history:null;
    }

    private void WindowUnloaded(object sender,RoutedEventArgs e)=>Detach();

    private void Detach()
    {
        if(window!=null)window.Unloaded-=WindowUnloaded;
        HideTab();window=null;tabs=null;
    }

    private void HideTab()
    {
        if(tab==null)return;
        tabs!.SelectionChanged-=TabSelected;tabs.Items.Remove(tab);
        if(list!=null)list.ItemsSource=null;
        tab=null;list=null;
    }

    internal void Stop()
    {
        current=null;
        try{Detach();}finally{harmony.UnpatchSelf();}
    }

    internal void Receive(CommanderReport report)
    {
        if(!enabled||failed)return;
        if(history.Count==1&&history[0]==Empty)history.RemoveAt(0);
        else if(history.Count==HistoryLimit)history.RemoveAt(history.Count-1);
        history.Insert(0,new Entry(report,Ink(report.SenderColor),report.RecipientColor is int color?Ink(color):null));
    }

    private Brush Ink(int color)
    {
        if(inks.TryGetValue(color,out var brush))return brush;
        brush=new SolidColorBrush(Color.FromRgb((byte)(color>>16),(byte)(color>>8),(byte)color));
        if(inks.Count<8)inks.Add(color,brush);
        return brush;
    }

    internal void Reset(){if(history.Count==1&&history[0]==Empty)return;history.Clear();history.Add(Empty);}

    private void Unavailable(Exception e){failed=true;log.LogWarning("Command Traffic unavailable: "+e.GetType().Name);}
}
