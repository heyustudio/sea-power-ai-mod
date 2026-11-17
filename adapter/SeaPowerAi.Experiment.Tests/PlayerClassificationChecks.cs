using System;
using System.Collections.Generic;
using System.Reflection;
using System.Runtime.Serialization;
using System.Text;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.Experiment.Tests;

public static class PlayerClassificationChecks
{
    private static int assertions;
    private static void Check(bool condition,string name) {assertions++;if (!condition) throw new Exception("Player classification invariant: "+name);}
    private static NativePlayerObservationSource Source() => new NativePlayerObservationSource(Assembly.GetExecutingAssembly(),"authored-classification-session");
    private static SeaPower.Vehicle Track(SeaPower.Taskforce side) => (SeaPower.Vehicle)side.PlottingTable.Vehicles[0]!;
    private static void Catalog(string code,string label,string folder="biologic",string nato="")
    {
        var metadata=new SeaPower.SimpleObjectParameters();metadata._variants["Default"]=new SeaPower.VariantInfo(label,nato);
        SeaPower.UnitMetadataProvider.Cache[(folder,code)]=metadata;
    }
    private static void Know(SeaPower.Vehicle track,string? code)
    {track.Identified.Value=true;track.CachedClass=code==null ? null : new SeaPower.SourcedProperty<string>(code);}
    public static void Run()
    {
        var side=PlayerObservationChecks.World();var track=Track(side);var source=Source();
        track.CachedClass=new SeaPower.SourcedProperty<string>("hidden_species_blue");Catalog("hidden_species_blue","Whale");
        var unknown=source.Capture();
        Check(unknown.Observation!.Contacts[0].Classification==null && SeaPower.Vehicle.ForbiddenReads==0 && SeaPower.UnitMetadataProvider.LookupCount==0,
            "unidentified plot never reads a cached class or probes the catalog");
        Check(unknown.ClassificationDiagnostics[0].Availability==ClassificationAvailability.NotIdentified,"private reason distinguishes identification gate without reading hidden class");
        Know(track,"hidden_species_blue");var known=source.Capture();var classification=known.Observation!.Contacts[0].Classification!;
        Check(classification.Label=="Whale" && classification.Basis==ClassificationBasis.ControlledSidePlot,"identified plot resolves UI-level generic label");
        Check(known.ClassificationDiagnostics[0].Availability==ClassificationAvailability.LabelEmitted,"positive diagnostic stays separate from model DTO");
        Check(known.Observation.Contacts[0].Affiliation==ContactAffiliation.Unknown && known.Observation.Contacts[0].AffiliationBasis==AffiliationBasis.Unknown,
            "Whale classification does not invent neutral/friendly affiliation");
        track.BearingFan=new object();track.ThrowOnEstimate=true;
        var bearing=source.Capture();
        Check(bearing.Observation!.Contacts[0].LocationKind==ContactLocationKind.Unknown && bearing.Observation.Contacts[0].Classification!.Label=="Whale",
            "known display class never invents bearing geometry, range or observing actor");
        track.BearingFan=null;track.ThrowOnEstimate=false;
        string wire=Encoding.UTF8.GetString(ContractJson.Encode(known.Observation));
        Check(!wire.Contains("hidden_species_blue") && wire.Contains("Whale"),"internal species/class ID never reaches the wire");
        Check(ContractValidation.Observation(ContractJson.Decode<ObservationEnvelope>(Encoding.UTF8.GetBytes(wire)),true)==null,"classification codec/semantic round trip");
        Check(SeaPower.Vehicle.ForbiddenReads==0,"no true object, type, class, folder, variant or sensor-track fallback");
        int calls=SeaPower.UnitMetadataProvider.LookupCount;source.Capture();
        Check(SeaPower.UnitMetadataProvider.LookupCount==calls,"stable released class label uses a bounded cache");
        track.Identified.Value=false;
        Check(source.Capture().Observation!.Contacts[0].Classification==null,"loss of UI identification never reuses a known cached label");
        Know(track,null);Check(source.Capture().Observation!.Contacts[0].Classification==null,"identified without a reported class stays unknown");

        Know(track,"reported_but_wrong");Catalog("reported_but_wrong","Reported class");
        Check(source.Capture().Observation!.Contacts[0].Classification!.Label=="Reported class","report remains an assessment, not an actual-object truth query");
        Know(track,"shared_code");Catalog("shared_code","Whale");Catalog("shared_code","Something else","vessels");
        Check(source.Capture().Observation!.Contacts[0].Classification==null,"ambiguous public namespaces cannot choose the hidden object's folder");
        Catalog("shared_code","Whale","vessels");
        Check(source.Capture().Observation!.Contacts[0].Classification!.Label=="Whale","identical display labels across namespaces are safe without exporting a folder");
        Know(track,"no_default");SeaPower.UnitMetadataProvider.Cache[("biologic","no_default")]=new SeaPower.SimpleObjectParameters();
        Check(source.Capture().Observation!.Contacts[0].Classification==null,"missing Default metadata never selects the target's actual variant");
        Know(track,"not_cached");var uncached=source.Capture();
        Check(uncached.Observation!.Contacts[0].Classification==null && uncached.ClassificationDiagnostics[0].Availability==ClassificationAvailability.NoCatalogMatch,"uncached metadata is distinguishable without loading definitions from disk");

        Know(track,"display_options");Catalog("display_options","Native display","vessels","NATO display");
        var nato=source.Capture();Check(nato.Observation!.Contacts[0].Classification!.Label=="NATO display","use same display naming option as UI");
        SeaPower.OptionsManager.UseNatoNames=false;var native=source.Capture();
        Check(native.Observation!.Contacts[0].Classification!.Label=="Native display" && nato.Profile!.ProfileId!=native.Profile!.ProfileId,
            "naming option changes clear label cache and create a fresh immutable profile");
        Catalog("display_options","Updated display","vessels");SeaPower.IniHandler.CacheVersion++;
        var reloaded=source.Capture();
        Check(reloaded.Observation!.Contacts[0].Classification!.Label=="Updated display" && reloaded.Profile!.ProfileId!=native.Profile!.ProfileId,
            "metadata revision changes clear cache and invalidate the profile");
        SeaPower.Singleton<SeaPower.OptionsManager>.Exists=false;calls=SeaPower.UnitMetadataProvider.LookupCount;
        var unavailable=source.Capture();
        Check(unavailable.State==CaptureState.Snapshot && unavailable.Observation!.Contacts[0].Classification==null &&
            SeaPower.UnitMetadataProvider.LookupCount==calls && !unavailable.Profile!.NativeSettings[6].Known,
            "absent options instance stays unknown without creating/searching a singleton");

        side=PlayerObservationChecks.World();source=Source();track=Track(side);Know(track,"unicode");Catalog("unicode","Type 12M — Émeraude");
        var unicode=source.Capture();
        Check(ContractValidation.Observation(ContractJson.Decode<ObservationEnvelope>(ContractJson.Encode(unicode.Observation!)),true)==null,
            "bounded printable display text supports Unicode/spacing, not opaque asset IDs");
        foreach (string invalid in new[] {"", " ", "Whale\nHostile", new string('x',129), "\ud800"})
        {
            Catalog("bad",invalid);Know(track,"bad");SeaPower.IniHandler.CacheVersion++;
            Check(source.Capture().Observation!.Contacts[0].Classification==null,"invalid display text omitted rather than leaked/defaulted");
        }
        var assessment=new ContactClassification {Label="Whale",Basis=ClassificationBasis.ControlledSidePlot};
        Check(ContractValidation.Classification(assessment),"valid display assessment");
        assessment.Basis=ClassificationBasis.Unknown;Check(!ContractValidation.Classification(assessment),"unknown basis not invented");
        assessment.Basis=(ClassificationBasis)99;Check(!ContractValidation.Classification(assessment),"invalid basis rejected");
        assessment.Basis=ClassificationBasis.ReleasedIntelligence;Check(ContractValidation.Classification(assessment),"released intel is a distinct general contract basis");
        assessment.Basis=ClassificationBasis.OperatorDesignation;Check(ContractValidation.Classification(assessment),"operator designation is not sensor truth");
        wire=Encoding.UTF8.GetString(ContractJson.Encode(unicode.Observation!));
        string hostile=wire.Replace("\"classification\":{","\"classification\":{\"true_class_id\":\"hidden\",");
        try {ContractJson.Decode<ObservationEnvelope>(Encoding.UTF8.GetBytes(hostile));throw new Exception("Expected nested whitelist rejection");}
        catch (SerializationException) {Check(true,"classification cannot smuggle a native species/object identifier");}

        side=PlayerObservationChecks.World();source=Source();side.PlottingTable.Vehicles.Clear();
        for (int i=0;i<32;i++)
        {
            var item=new SeaPower.Vehicle {Table=side.PlottingTable,ReportingSide=side,Id=7001+i};Know(item,"known-"+i);Catalog("known-"+i,"Display-"+i);
            side.PlottingTable.Vehicles.Add(item);
        }
        var bounded=source.Capture();int count=0;foreach (var contact in bounded.Observation!.Contacts) if (contact.Classification!=null) count++;
        Check(count==16 && SeaPower.UnitMetadataProvider.LookupCount==0,"at most 16 new codes through loaded dictionary, never version-gated FindCached");
        bounded=source.Capture();count=0;foreach (var contact in bounded.Observation!.Contacts) if (contact.Classification!=null) count++;
        Check(count==32 && SeaPower.UnitMetadataProvider.LookupCount==0,"unresolved optional labels progress on next capture without a backlog");

        side=PlayerObservationChecks.World();source=Source();side.PlottingTable.Vehicles.Clear();
        for (int i=0;i<144;i++)
        {
            var item=new SeaPower.Vehicle {Table=side.PlottingTable,ReportingSide=side,Id=7001+i};Know(item,"cache-"+i);Catalog("cache-"+i,"Display-"+i);
            side.PlottingTable.Vehicles.Add(item);
        }
        for (int capture=0;capture<10;capture++) bounded=source.Capture();
        count=0;foreach (var contact in bounded.Observation!.Contacts) if (contact.Classification!=null) count++;
        Check(count==128 && SeaPower.UnitMetadataProvider.LookupCount==0,"class-label cache is capped, overflow remains unknown without FindCached");
        side=PlayerObservationChecks.World();source=Source();track=Track(side);Know(track,"revision-mismatch");Catalog("revision-mismatch","Whale");
        SeaPower.IniHandler.CacheVersion=106;SeaPower.UnitMetadataProvider.Fixture._dataCacheVersion=97;
        var mismatch=source.Capture();
        Check(mismatch.Observation!.Contacts[0].Classification!.Label=="Whale" && mismatch.Profile!.NativeSettings[8].Value=="97",
            "UI-loaded catalog remains usable after unrelated mission INI revision changes");
        Console.WriteLine("Player-classification invariants passed: "+assertions+" (authored poison source; no native run/model).");
    }
}
