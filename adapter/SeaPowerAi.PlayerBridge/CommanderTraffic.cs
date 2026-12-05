using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Diagnostics;
using BepInEx.Logging;
using HarmonyLib;
using Noesis;
using Noesis.Interactivity;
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
    private readonly Func<CommanderPrompt,bool> queuePrompt;
    private readonly ObservableCollection<Entry> history=new ObservableCollection<Entry>{Empty};
    private readonly Dictionary<int,Brush> inks=new Dictionary<int,Brush>();
    private EventWindow? window;
    private TabControl? tabs;
    private TabItem? tab;
    private ListBox? list;
    private Grid? composer;
    private TextBox? input;
    private TextBlock? placeholder;
    private Button? send;
    private string draft="";
    private string? promptError;
    private CommanderPromptStatus? promptScope;
    private CommanderPrompt? attempt;
    private long receiptDeadline;
    private bool Sending=>receiptDeadline!=0;
    internal bool IsTyping=>input?.IsKeyboardFocusWithin==true;
    private bool promptEnabled;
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
            :this(report.Time!,report.Sender!,report.Recipient??"",report.Text!,senderInk,recipientInk){}
        internal Entry(string time,string sender,string recipient,string text,Brush senderInk,Brush? recipientInk)
        {Time=time+"   ";Sender=sender;Recipient=recipient;Text=text;SenderInk=senderInk;RecipientInk=recipientInk;}
    }

    internal CommanderTraffic(ManualLogSource log,Func<CommanderPrompt,bool> queuePrompt)
    {
        this.log=log;this.queuePrompt=queuePrompt;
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
            var content=new Grid();
            content.RowDefinitions.Add(new RowDefinition{Height=GridLength.Auto});
            content.RowDefinitions.Add(new RowDefinition{Height=new GridLength(1,GridUnitType.Star)});
            content.Children.Add(BuildComposer());
            Grid.SetRow(feed,1);content.Children.Add(feed);
            var item=new TabItem{Header="Command Traffic",Content=content};
            tab=item;list=feed;
            tabs.SelectionChanged+=TabSelected;
            tabs.Items.Add(item);
        }catch(Exception e) when(e is not OutOfMemoryException){Unavailable(e);}
    }

    private Grid BuildComposer()
    {
        var row=new Grid{Margin=new Thickness(0,0,0,5)};
        row.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(1,GridUnitType.Star)});
        row.ColumnDefinitions.Add(new ColumnDefinition{Width=GridLength.Auto});
        input=new TextBox{Text=draft,MaxLength=CommanderPrompt.MaximumTextLength,MaxLines=1,AcceptsReturn=false,TextWrapping=TextWrapping.NoWrap,
            VerticalContentAlignment=VerticalAlignment.Center,ToolTip="Message Theater"};
        Interaction.GetBehaviors(input).Add(new TextInputCaptureBehavior());
        input.TextChanged+=DraftChanged;input.KeyDown+=PromptKeyDown;row.Children.Add(input);
        placeholder=new TextBlock{IsHitTestVisible=false,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(6,0,0,0),Opacity=.6f};
        row.Children.Add(placeholder);
        send=new Button{Content="Send",Margin=new Thickness(5,0,0,0)};
        send.Click+=SendClicked;Grid.SetColumn(send,1);row.Children.Add(send);
        composer=row;UpdateComposer();return row;
    }

    private void TabSelected(object sender,SelectionChangedEventArgs e)
    {
        if(!ReferenceEquals(e.Source,tabs)||list==null)return;
        bool selected=ReferenceEquals(tabs!.SelectedItem,tab);
        if(!selected)ReleaseComposerFocus();
        list.ItemsSource=selected?history:null;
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
        ReleaseComposerFocus();
        if(input!=null){input.TextChanged-=DraftChanged;input.KeyDown-=PromptKeyDown;}
        if(send!=null)send.Click-=SendClicked;
        tabs!.SelectionChanged-=TabSelected;tabs.Items.Remove(tab);
        if(list!=null)list.ItemsSource=null;
        tab=null;list=null;composer=null;input=null;placeholder=null;send=null;
    }

    internal void Stop()
    {
        current=null;
        try{Detach();}finally{harmony.UnpatchSelf();}
    }

    internal void Receive(CommanderReport report)
    {
        if(!enabled||failed)return;
        AddEntry(new Entry(report,Ink(report.SenderColor),report.RecipientColor is int color?Ink(color):null));
    }

    internal void UpdatePrompt(bool playerAi,CommanderPromptStatus? scope)
    {
        if(promptEnabled!=playerAi||!ReferenceEquals(promptScope,scope)){
            promptEnabled=playerAi;promptScope=scope;UpdateComposer();
        }
        if(Sending&&(scope==null||!scope.Matches(attempt!)||Stopwatch.GetTimestamp()>=receiptDeadline))
            PromptFailed("No send receipt. Retry the same text to check delivery.");
    }

    private void DraftChanged(object sender,TextChangedEventArgs e)
    {
        draft=input!.Text;promptError=null;UpdateComposer();
    }

    private void UpdateComposer()
    {
        if(composer==null)return;
        bool ready=promptEnabled&&promptScope!=null;
        if(!ready)ReleaseComposerFocus();
        composer.Visibility=promptEnabled?Visibility.Visible:Visibility.Collapsed;
        input!.IsEnabled=ready;input.IsReadOnly=Sending;
        placeholder!.Text=ready?"Order theater commander...":"Waiting for Theater…";
        placeholder.Visibility=draft.Length==0?Visibility.Visible:Visibility.Collapsed;
        send!.IsEnabled=ready&&!Sending&&!string.IsNullOrWhiteSpace(draft);
        send.ToolTip=Sending?"Sending…":promptError??"Send (Enter)";
    }

    private void ReleaseComposerFocus()
    {
        if(input?.IsKeyboardFocusWithin==true)input.Keyboard?.ClearFocus();
        else if(send?.IsKeyboardFocusWithin==true)send.Keyboard?.ClearFocus();
    }

    private void PromptKeyDown(object sender,KeyEventArgs e)
    {
        if(e.Key!=Key.Return||input?.Keyboard?.Modifiers!=ModifierKeys.None)return;
        e.Handled=true;
        if(!e.IsRepeat)SendPrompt();
    }

    private void SendClicked(object sender,RoutedEventArgs e)=>SendPrompt();

    private void SendPrompt()
    {
        string text=draft.Trim();
        if(!promptEnabled||promptScope is not {} scope||Sending||text.Length==0)return;
        var prompt=new CommanderPrompt{SessionId=scope.SessionId,SceneGeneration=scope.SceneGeneration,PlayEpoch=scope.PlayEpoch,
            RequestId=attempt?.Text==text?attempt.RequestId:Guid.NewGuid().ToString("D"),Text=text};
        if(!queuePrompt(prompt)){PromptFailed("Theater is not ready to receive messages. Try again.");return;}
        attempt=prompt;promptError=null;
        receiptDeadline=Stopwatch.GetTimestamp()+15*Stopwatch.Frequency;UpdateComposer();
    }

    internal void ReceivePromptStatus(CommanderPromptStatus status)
    {
        // A late receipt can still settle the draft after a timeout, until a different message is sent.
        if(attempt is not {} prompt||status.RequestId!=prompt.RequestId||!status.Matches(prompt))return;
        if(status.Reason is string reason){
            if(status.NewRequest)attempt=null;
            PromptFailed(reason);return;
        }
        attempt=null;receiptDeadline=0;promptError=null;
        if(draft.Trim()==prompt.Text){draft="";if(input!=null)input.Text="";}
        AddEntry(new Entry(status.Time!,"Player","Theater",prompt.Text!,Ink(0x94c6e8),Ink(0xe2e3e5)));
        UpdateComposer();
    }

    private void PromptFailed(string reason)
    {
        receiptDeadline=0;
        if(promptError!=reason)AddEntry(new Entry(reason));
        promptError=reason;UpdateComposer();
    }

    private void AddEntry(Entry entry)
    {
        if(history.Count==1&&history[0]==Empty)history.RemoveAt(0);
        else if(history.Count==HistoryLimit)history.RemoveAt(history.Count-1);
        history.Insert(0,entry);
    }

    private Brush Ink(int color)
    {
        if(inks.TryGetValue(color,out var brush))return brush;
        brush=new SolidColorBrush(Color.FromRgb((byte)(color>>16),(byte)(color>>8),(byte)color));
        if(inks.Count<8)inks.Add(color,brush);
        return brush;
    }

    internal void Reset()
    {
        draft="";promptError=null;attempt=null;receiptDeadline=0;promptScope=null;promptEnabled=false;
        if(input!=null)input.Text="";
        UpdateComposer();
        if(history.Count==1&&history[0]==Empty)return;
        history.Clear();history.Add(Empty);
    }

    private void Unavailable(Exception e){failed=true;log.LogWarning("Command Traffic unavailable: "+e.GetType().Name);}
}
