using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using SeaPowerAi.Adapter.Core;
using SeaPowerAi.Contracts;

namespace SeaPowerAi.Experiment.Tests
{
    public static class NativeReferenceChecks
    {
        private static void Check(bool success,string label) {if(!success)throw new Exception("Resolved reference: "+label);}

        public static void Run(string? output=null)
        {
            var book=new NativeReferenceBook(typeof(SeaPower.EncyclopedicDataManager).Assembly);
            var ready=SeaPower.EncyclopedicDataManager.Fixture;
            try
            {
                SeaPower.Singleton<SeaPower.EncyclopedicDataManager>.Exists=false;
                Check((string?)book.Lookup(new ReferenceRequest {Name="Test frigate"})["status"]=="reference_unavailable","missing singleton is not created");
                SeaPower.Singleton<SeaPower.EncyclopedicDataManager>.Exists=true;
                ready.UnitsLoaded=true;
                ready.MuseumObjectEntries.Add(new SeaPower.MuseumSurfaceEntry());
                ready.WeaponMuseumEntries.Add(new SeaPower.MuseumWeaponEntry());
                ready.WeaponMuseumEntries.Add(new SeaPower.MuseumWeaponEntry {IniRef="hidden",DisplayName="Hidden fixture",HiddenInEncyclopedia=true});
                SeaPower.UnitMetadataProvider.Cache[("vessels","reference-frigate")]=new SeaPower.SimpleObjectParameters {
                    _sensorData=new {_maxRCS=8,_baseNoise=110,_hasPrairie=true},_taskForceCost=1200,
                    _loadouts=new Dictionary<string,object> {{"Default",new {Name="Default",DisplayName="Default reference fit",
                        AmmunitionAmounts=new Dictionary<string,int>{{"reference-round",4}}}}}
                };
                var request=ContractJson.Decode<ReferenceRequest>(ContractJson.Encode(new ReferenceRequest{RequestId="fixture",ReferenceId="vessels:reference-frigate"}));
                Dictionary<string,object?> PublicResult(ReferenceRequest q){var value=book.Lookup(q);value.Remove("request_id");return value;}
                var ship=PublicResult(request);var weapon=PublicResult(new ReferenceRequest {ReferenceId="ammunition:reference-round"});
                var sensors=PublicResult(new ReferenceRequest {Name="Test frigate",Section="sensors_ew"});
                var json=JsonSerializer.SerializeToElement(new {platform=ship,weapon,section_lookup=sensors});
                var shipSections=json.GetProperty("platform").GetProperty("reference").GetProperty("sections");
                var weaponSections=json.GetProperty("weapon").GetProperty("reference").GetProperty("sections");
                Check(shipSections.GetProperty("overview").GetProperty("speed").GetInt32()==24,"class speed is projected");
                Check(shipSections.GetProperty("armament").GetProperty("mounts")[0].GetProperty("ammunition_reference_ids")[0].GetString()=="ammunition:reference-round","weapon references are linked");
                Check(shipSections.GetProperty("sensors_ew").GetProperty("systems")[0].GetProperty("max_range_nmi").GetInt32()==22,"native length is normalized");
                Check(shipSections.GetProperty("armament").GetProperty("loadouts")[0].GetProperty("ammunition")[0].GetProperty("reference_rounds").GetInt32()==4,"resolved reference loadout, not live stores");
                Check(shipSections.GetProperty("cost").GetProperty("definition_cost_fields").GetProperty("task_force_cost").GetInt32()==1200,"cost comes from the cached definition");
                Check(weaponSections.GetProperty("performance").GetProperty("max_launch_range_nmi").GetInt32()==12,"weapon entry selected by ID");
                Check(json.GetProperty("section_lookup").GetProperty("reference").GetProperty("sections").GetProperty("sensors_ew").GetProperty("systems").GetArrayLength()==1,"section lookup returns one table");
                Check((string?)book.Lookup(new ReferenceRequest {ReferenceId="ammunition:hidden"})["status"]=="not_found","hidden game entry is excluded");
                Check((string?)book.Lookup(new ReferenceRequest {ReferenceId="track-1"})["status"]=="not_found","contact handles are not resolved");
                if(output!=null){File.WriteAllText(output,JsonSerializer.Serialize(new {fixture="Authored test data, not from a running game",data=json},new JsonSerializerOptions {WriteIndented=true}));}
            }
            finally {ready.UnitsLoaded=false;ready.MuseumObjectEntries.Clear();ready.WeaponMuseumEntries.Clear();SeaPower.UnitMetadataProvider.Cache.Remove(("vessels","reference-frigate"));SeaPower.Singleton<SeaPower.EncyclopedicDataManager>.Exists=true;}
            Console.WriteLine("Resolved reference fixtures passed (public catalog only; no Unity session).");
        }
    }
}

namespace SeaPower
{
    public sealed class EncyclopedicDataManager
    {
        public static readonly EncyclopedicDataManager Fixture=new EncyclopedicDataManager();
        public bool UnitsLoaded {get;set;}
        public List<MuseumSurfaceEntry> MuseumObjectEntries {get;}=new List<MuseumSurfaceEntry>();
        public List<MuseumWeaponEntry> WeaponMuseumEntries {get;}=new List<MuseumWeaponEntry>();
    }
    public sealed class MuseumSurfaceEntry
    {
        public string IniRef=>"reference-frigate";
        public string DisplayName=>"Test frigate";
        public string DisplayClassName=>"Test class";
        public int Speed=>24;
        public bool HiddenInEncyclopedia=>false;
        public object[] WeaponSystemEntries=>new object[]{new {DisplayName="Test launcher",FireRateText="Fixture fire rate",AmmoRefs=new[]{"reference-round"}}};
        public object[] WeaponEntries=>new object[]{new MuseumWeaponEntry()};
        public object[] SensorEntries=>new object[]{new {DisplayName="Test radar",TargetChannels=2,MaxRange=new {InNauticalMiles=22}}};
    }
    public sealed class MuseumWeaponEntry
    {
        public string IniRef {get;set;}="reference-round";
        public string DisplayName {get;set;}="Reference round";
        public string GuidanceTypeText=>"Fixture Guidance";
        public bool HiddenInEncyclopedia {get;set;}
        public object MaxLaunchRange=>new {InNauticalMiles=12};
        public object MaxVelocity=>new {InKnots=440};
    }
}
