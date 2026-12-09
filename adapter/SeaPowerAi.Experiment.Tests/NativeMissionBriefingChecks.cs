using System;
using System.IO;
using System.Reflection;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.Experiment.Tests
{
    public static class NativeMissionBriefingChecks
    {
        private static void Check(bool value,string name) {if (!value) throw new Exception("Native briefing: "+name);}
        public static void Run()
        {
            SeaPower.Singleton<SeaPower.EventLog>.Exists=true;
            SeaPower.EventLog.Fixture=new SeaPower.EventLog();
            string text=new string('x',127)+"\U0001f6a2\nNative side orders.";
            SeaPower.EventLog.Fixture.MissionBriefing.Value=text;
            var reader=new NativeMissionBriefingReader(Assembly.GetExecutingAssembly());
            var first=reader.Capture();long revision=reader.Revision;
            Check(first.Known && string.Concat(first.TextChunks)==text && first.TextChunks[0].Length==127,"cached side text captured without UI, preserving Unicode");
            reader.Capture();Check(reader.Revision==revision,"unchanged cache does not invalidate decisions");
            Check(ContractValidation.Briefing(ContractJson.Decode<MissionBriefing>(ContractJson.Encode(first)))==null,"text crosses existing bounded DTO codec");
            SeaPower.Singleton<SeaPower.EventLog>.Exists=false;
            Check(!reader.Capture().Known,"missing cache is unknown, never auto-created or replaced with prior text");
            SeaPower.Singleton<SeaPower.EventLog>.Exists=true;
            SeaPower.EventLog.Fixture.MissionBriefing.Value=new string('x',8193);
            Check(!reader.Capture().Known,"oversized native text is not silently truncated into different orders");

            var side=PlayerObservationChecks.World();side._taskforceUnits.Clear();var ship=new SeaPower.Vessel();side._taskforceUnits.Add(ship);
            SeaPower.EventLog.Fixture.MissionBriefing.Value="Initial mission assignment.";
            var source=new NativePlayerObservationSource(Assembly.GetExecutingAssembly(),"authored-headless-intent",allowSurfaceCommands:true,captureMissionBriefing:true);
            var snapshot=source.Capture().Observation!;
            var executor=new NativeSurfaceNavigation(Assembly.GetExecutingAssembly(),source,requireExplicitSelection:true);
            executor.TrySelectActor(snapshot.SceneGeneration,snapshot.OwnUnits[0].ActorId,out _);
            var capture=source.Capture();snapshot=capture.Observation!;executor.ProjectCapabilities(snapshot);
            var broker=new SurfaceCommandBroker(executor);broker.Retain(snapshot,1000);
            Check(snapshot.PlayerObjectives==null && snapshot.MissionBriefing!.Known && snapshot.ObjectiveGeneration==1,"briefing-only feature supplies intent without UI/objective opt-in");
            Check(broker.Submit(ContractJson.Encode(SurfaceCommandBrokerChecks.Command(snapshot)),1001).Stage==FeedbackStage.Queued,"current intent can authorize an ordinary task");
            SeaPower.EventLog.Fixture.MissionBriefing.Value="Assignment changed during planning.";
            broker.ApplyNext(1002);
            Check(broker.TryTakeFeedback(out var result) && result!.Stage==FeedbackStage.Rejected && ship._userRoot.AddCalls==0,"changed native orders invalidate queued work at the existing application boundary");
            var updated=source.Capture().Observation!;
            Check(updated.ObjectiveGeneration==2 && updated.SceneGeneration==snapshot.SceneGeneration && updated.ExecutionProfileId==snapshot.ExecutionProfileId,"intent revision preserves actor/scene/profile lifetime");
            source.Invalidate();SeaPower.EventLog.Fixture.MissionBriefing.Value="";
            Check(!source.Capture().Observation!.MissionBriefing!.Known,"new scene never restores an old briefing from adapter memory");
            SeaPower.SceneCreator.Fixture.PlayerSideName="Taskforce2";
            SeaPower.SceneCreator.Fixture.MissionIni.Values[("Language_en","Taskforce2StartMessage")]="Initial orders for the controlled side.";
            SeaPower.SceneCreator.Fixture.MissionIni.Values[("Language_en","Taskforce1StartMessage")]="Another side's private orders.";
            SeaPower.LanguageResourceHandler.Fixture.Language="fr";
            var initialOrders=reader.Capture();
            Check(initialOrders.Known && initialOrders.Source=="native_start_orders" && string.Concat(initialOrders.TextChunks)=="Initial orders for the controlled side.",
                 "empty legacy cache falls back to actual side initial orders in loaded mission memory, including language fallback");
            SeaPower.SceneCreator.Fixture.MissionIni.Values.Remove(("Language_en","Taskforce2StartMessage"));
            SeaPower.SceneCreator.Fixture.MissionIni.Values[("Language_en","Description")]="Opening scenario description.";
            Check(reader.Capture().Source=="published_scenario_description", "falls back to the published description without opening a scenario pane");
            var ini=SeaPower.SceneCreator.Fixture.MissionIni;
            ini.Values[("Language_en","Taskforce2StartMessage")]="Initial orders for the controlled side.";
            ini.Values[("Language_fr","MissionBriefingLeftPane")]=@"missions\_briefing\Orders_fr.xml";
            SeaPower.Globals.currentMissionFilePath=@"Z:\Sea Power\Sea Power_Data\StreamingAssets\original\missions\Example\Mission.ini";
            SeaPower.EventLog.Fixture.MissionBriefing.Value="Distinct legacy briefing.";
            var opening=ContractJson.Decode<MissionBriefing>(ContractJson.Encode(reader.Capture()));
            Check(ContractValidation.Briefing(opening)==null && opening.Source=="native_side_cache" &&
                string.Concat(opening.ScenarioDescriptionChunks!)=="Opening scenario description." &&
                string.Concat(opening.InitialOrdersChunks!)=="Initial orders for the controlled side.","legacy cache does not hide the other opening sources");
            Check(opening.BriefingTextPanes?.Length==2 && opening.BriefingTextPanes[0]=="missions/Example/Mission_briefing/Orders_fr.xml" &&
                opening.BriefingTextPanes[1]=="missions/Example/Mission_briefing/BriefingText_en.xml","localized pane override and default English path are stock-relative");
            SeaPower.Globals.currentMissionFilePath="";
            SeaPower.EventLog.Fixture.MissionBriefing.Value="";
            SeaPower.EventLog.Fixture.Intelligence.Add(new SeaPower.PublishedIntelFixture {IntelligenceText="Released intelligence."});
            Check(reader.ReleasedIntelligence().Length==1 && reader.ReleasedIntelligence()[0].TextChunks[0]=="Released intelligence.", "reads published reports only");
            SeaPower.SceneCreator.Fixture.MissionIni.Values.Clear();SeaPower.LanguageResourceHandler.Fixture.Language="en";
            var manager=SeaPower.MissionManager.Fixture;manager.OnMapAreas.Clear();
            var exit=new SeapowerUI.OnMapAreaViewModel {Label="Exit area",Position=new SeaPower.GeoPosition(31,41),Radius=3.5f*27.559496f};
            manager.OnMapAreas.Add(exit);manager.OnMapAreas.Add(new SeapowerUI.OnMapAreaViewModel {VisibleForCurrentSide=false,PoisonPosition=true});
            var areasReader=new NativeMissionAreasReader(Assembly.GetExecutingAssembly());var regions=areasReader.Capture();
            Check(regions.Known && regions.Entries.Length==1 && regions.Entries[0].Center.LatitudeDegrees==31 &&
                regions.Entries[0].RadiusNauticalMiles==3.5 && ContractValidation.Areas(regions)==null,
                "native side-area cache supplies center and radius in nmi without UI/trigger/anchor-object traversal");
            exit.PositionAnchor=new object();areasReader.Capture();long areaRevision=areasReader.Revision;exit.Position=new SeaPower.GeoPosition(31.001,41);
            Check(areasReader.Capture().Entries[0].Center.LatitudeDegrees==31.001 && areasReader.Revision==areaRevision,"moving center stays fresh without invalidating the mission every snapshot");
            exit.Radius=4*27.559496f;Check(areasReader.Capture().Entries[0].RadiusNauticalMiles==4 && areasReader.Revision>areaRevision,"radius changes revise a moving area too");
            areaRevision=areasReader.Revision;exit.IsEnabled=false;Check(areasReader.Capture().Entries.Length==0 && areasReader.Revision>areaRevision,"native activation changes revise available mission areas");
            var popup=new NativeMissionPopup(Assembly.GetExecutingAssembly());
            var data=new SeaPower.MissionPopupData {MessageRole="Intro",Header="New orders",Body="Proceed on the published route."};
            var report=popup.ReadReport(data);
            Check(report?.Kind=="briefing" && string.Concat(report.TextChunks)==data.Header+"\n\n"+data.Body,"captures the popup text before acknowledging it");
            var command=new SeapowerUI.PopupCommand();
            popup.Acknowledge(new SeapowerUI.Modal {ActionCommand=command});
            Check(command.Acknowledgements==1,"native primary command works on a modal with no Window close method");
            data.PopupStyle="Outro";
            Check(popup.ReadReport(data)==null,"outro is not an informational popup");
            var readTime=new MissionBriefingPolicy();var a=new object();var b=new object();
            readTime.Pausing(true,true,false);Check(!readTime.OwnsPause,"a loaded popup cannot inherit a player's pre-existing pause");
            readTime.Pausing(true,false,false);readTime.Pausing(true,true,true);Check(readTime.OwnsPause,"stacked native message pauses retain ownership");
            readTime.Pausing(false,true,true);Check(!readTime.OwnsPause,"a subsequent menu, replay or player pause revokes permission despite the message flag");
            Check(!readTime.Elapsed(a,0)&&!readTime.Elapsed(a,29.9),"give the player the full reading interval");
            Check(!readTime.Elapsed(b,30)&&!readTime.Elapsed(b,59),"a replaced dialog never inherits its predecessor's timeout");
            readTime.Reset();Check(!readTime.Elapsed(b,65)&&readTime.Elapsed(b,95)&&!readTime.Elapsed(b,130),"re-enable starts a new interval and the native action runs only once");
            CheckInlineImageStaging();
            Console.WriteLine("Native mission briefing checks passed (authored native cache; no UI/game/model).");
        }

        private static void CheckInlineImageStaging()
        {
            string xml="""
                <Border>
                  <Grid>
                    <Grid.OpacityMask><ImageBrush ImageSource="{Binding Assets[briefing_print_grain]}" Stretch="Fill"/></Grid.OpacityMask>
                    <Image Source="{Binding Assets[ts_banner]}" Width="250"/>
                    <Image Source="{Binding Assets[ts_banner_de]}" Width="250"/>
                    <Image Source="{Binding Assets[paper_overlay]}" IsHitTestVisible="False"/>
                    <Image Source="{Binding Assets[faint_mark]}" Opacity="0.2"/>
                    <Image Source="{Binding Assets[hidden_diagram]}" Visibility="Collapsed"/>
                    <!-- <Image Source="{Binding Assets[Commented_Out]}"/> -->
                    <Image Source="{Binding Assets[../escape]}"/>
                    <Image Source="{Binding Assets[Attachment_A_Tanker_Plan]}" Stretch="Uniform"/>
                    <Image Source="{Binding Assets[Attachment_A_Tanker_Plan]}" Stretch="Uniform"/>
                    <Image Source="{Binding Assets[Diagram_B]}" Stretch="Uniform"/>
                  </Grid>
                </Border>
                """;
            var keys=BriefingInlineImages.ExtractKeys(xml);
            Check(keys.Count==2 && keys[0]=="Attachment_A_Tanker_Plan" && keys[1]=="Diagram_B","extracts only substantive deduplicated inline image keys");
            string root=Path.Combine(Path.GetTempPath(),"spai-inline-images-"+Guid.NewGuid().ToString("N"));
            try
            {
                string assets=Path.Combine(root,"source"),stage=Path.Combine(root,"stage");
                Directory.CreateDirectory(assets);Directory.CreateDirectory(stage);
                byte[] png={0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A,0x00,0x00,0x00,0x0D};
                File.WriteAllBytes(Path.Combine(assets,"Attachment_A_Tanker_Plan.png"),png);
                File.WriteAllBytes(Path.Combine(assets,"Diagram_B.png"),new byte[]{0x00,0x01,0x02,0x03}); // bogus magic bytes
                BriefingInlineImages.Stage(stage,xml,new[]{assets});
                string manifestPath=Path.Combine(stage,BriefingInlineImages.ManifestFileName);
                Check(File.Exists(manifestPath),"writes briefing-images manifest for valid inline images");
                string[] lines=File.ReadAllLines(manifestPath);
                Check(lines.Length==1 && lines[0]=="Attachment_A_Tanker_Plan\t00-Attachment_A_Tanker_Plan.png\timage/png","stages only validated images with expected manifest entry");
                Check(File.Exists(Path.Combine(stage,BriefingInlineImages.AssetsDirectoryName,"00-Attachment_A_Tanker_Plan.png")),"stages image bytes in briefing-assets");
                BriefingInlineImages.Stage(stage,"<StackPanel><TextBlock Text=\"Plain text only\"/></StackPanel>",new[]{assets});
                Check(!File.Exists(manifestPath) && !Directory.Exists(Path.Combine(stage,BriefingInlineImages.AssetsDirectoryName)),"clears staged manifest and directory when next mission has no inline images");
            }
            finally{if(Directory.Exists(root))Directory.Delete(root,true);}
        }
    }
}
namespace SeapowerUI
{
    public sealed class Modal {public PopupCommand? ActionCommand {get;set;}}
    public sealed class PopupCommand
    {
        public int Acknowledgements {get;private set;}
        public void Execute(object? parameter) {if (parameter!=null) throw new Exception("unexpected button parameter");Acknowledgements++;}
    }
    public sealed class OnMapAreaViewModel
    {
        public bool VisibleForCurrentSide {get;set;}=true;
        public bool IsEnabled {get;set;}=true;
        public string Label {get;set;}="";
        private SeaPower.GeoPosition position;
        public bool PoisonPosition;
        public SeaPower.GeoPosition Position {get=>PoisonPosition ? throw new Exception("other side area position") : position;set=>position=value;}
        public float Radius {get;set;}
        public object? PositionAnchor {get;set;}
        public bool Completed {get;set;}
        public object ParentTrigger=>throw new Exception("trigger rules are not area references");
    }
}
namespace SeaPower
{
    public sealed class MissionPopupData
    {
        public string MessageRole {get;set;}="Regular";
        public string PopupStyle {get;set;}="Default";
        public string Header {get;set;}="";
        public string Body {get;set;}="";
    }
    public static class RichMissionMessages
    {
        public static SeapowerUI.Modal CreateMissionPopupModal(MissionPopupData data)=>throw new Exception("probe must not create a modal");
    }
    public sealed class SceneCreator
    {
        public static SceneCreator Fixture=new SceneCreator();
        public IniHandler MissionIni {get;}=new IniHandler();
        public string PlayerSideName {get;set;}="Taskforce1";
    }
    public sealed class LanguageResourceHandler
    {
        public static LanguageResourceHandler Fixture=new LanguageResourceHandler();
        public string Language {get;set;}="en";
        public string? getSignatureName(string key,bool log)=>log ? throw new Exception("must not log during capture") : key=="Radar_Weather_Radar" ? "Airliner Weather Radar" : null;
    }
    public sealed class BriefingTextValue {public string Value {get;set;}="";}
    public sealed class EventLog
    {
        public static EventLog Fixture=new EventLog();
        public BriefingTextValue MissionBriefing {get;}=new BriefingTextValue();
        public System.Collections.Generic.List<PublishedIntelFixture> Intelligence {get;}=new System.Collections.Generic.List<PublishedIntelFixture>();
        public object AllIntelligence=>throw new Exception("future intelligence is not mission briefing");
    }
    public sealed class PublishedIntelFixture
    {
        public DateTime Time {get;set;}
        public string IntelligenceText {get;set;}="";
    }
}
