using System;
using System.Reflection;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

/// <summary>Fitted operating modes that aren't the sensor's power or deployment switch.</summary>
internal sealed class NativeSensorModes
{
    private readonly Type sonarSystem,submarine;
    private readonly Member sonar,sonarParameters,active,activeValue,activeOnly,capable,subParameters,snorkel;
    private readonly MethodInfo snorkelOut,raiseSnorkel,lowerSnorkel;

    public NativeSensorModes(Assembly game)
    {
        sonarSystem=game.GetType("SeaPower.SensorSystemSonar",true)!;submarine=game.GetType("SeaPower.Submarine",true)!;
        sonar=Bind(sonarSystem,"_sonar");sonarParameters=Bind(sonar.ValueType,"_sp");capable=Bind(sonarSystem,"IsActiveSensor");
        activeOnly=Bind(sonarParameters.ValueType,"_isActiveOnly");active=Bind(sonar.ValueType,"IsActive");activeValue=Bind(active.ValueType,"Value");
        subParameters=Bind(submarine,"SP");snorkel=Bind(subParameters.ValueType,"_snorkelMast");
        snorkelOut=Method(submarine,"isSnorkelMastOut");raiseSnorkel=Method(snorkel.ValueType,"Enable",typeof(bool));
        lowerSnorkel=Method(snorkel.ValueType,"disable",typeof(bool));
    }

    private static Member Bind(Type type,string field)=>NativePlayerObservationSource.Bind(type,field);
    private static MethodInfo Method(Type type,string name,params Type[] args)=>type.GetMethod(name,BindingFlags.Instance|BindingFlags.Public|BindingFlags.NonPublic,null,args,null)
        ?? throw new MissingMethodException(type.FullName,name);
    private object? Mode(object device)=>sonarSystem.IsInstanceOfType(device) && (bool)capable.Read(device)! && sonar.Read(device) is object head &&
        sonarParameters.Read(head) is object fit && !(bool)activeOnly.Read(fit)! ? active.Read(head) : null;
    private object? Snorkel(object actor)=>submarine.IsInstanceOfType(actor) && subParameters.Read(actor) is object fit ? snorkel.Read(fit) : null;

    public bool? ActiveSonar(object device)=>sonarSystem.IsInstanceOfType(device) && (bool)capable.Read(device)! &&
        sonar.Read(device) is object head && active.Read(head) is object state ? (bool)activeValue.Read(state)! : (bool?)null;

    public PlatformSetting? SonarMode(PlatformSetting sensor,object device,bool powered)
    {
        if (Mode(device) is not object mode) return null;
        return new PlatformSetting {SettingId="mode-"+sensor.SettingId,Label=sensor.Label.Length<=122 ? "Mode: "+sensor.Label : sensor.Label,
            Value=(bool)activeValue.Read(mode)! ? "active" : "passive",
            Choices=powered && sensor.Choices.Length>0 ? new[]{"active","passive"} : Array.Empty<string>()};
    }

    public bool TrySetSonarMode(object device,bool powered,string? value)
    {
        if (!powered || (value!="active" && value!="passive") || Mode(device) is not object mode) return false;
        // Stock sonar-mode helpers set this reactive native property. Use the exact fitted device, not a bulk group toggle.
        activeValue.Write(mode,value=="active");return true;
    }

    public PlatformSetting? SnorkelSetting(object actor)=>Snorkel(actor)==null ? null : new PlatformSetting {SettingId="snorkel",Label="Snorkel mast",
        Value=(bool)snorkelOut.Invoke(actor,null)! ? "raised" : "lowered",Choices=new[]{"raise","lower"}};

    public bool TrySetSnorkel(object actor,string? value)
    {
        if ((value!="raise" && value!="lower") || Snorkel(actor) is not object mast) return false;
        (value=="raise" ? raiseSnorkel : lowerSnorkel).Invoke(mast,new object[]{false});return true;
    }
}
