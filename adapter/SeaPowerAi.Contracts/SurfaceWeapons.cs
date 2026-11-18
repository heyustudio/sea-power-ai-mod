using System;
using System.Runtime.Serialization;

namespace SeaPowerAi.Contracts;

[DataContract]
public sealed class SurfaceWeapon : StrictMessage
{
    [DataMember(Name="weapon_id",IsRequired=true)] public string WeaponId {get;set;}="";
    [DataMember(Name="label",IsRequired=true)] public string? Label {get;set;}
    [DataMember(Name="available_rounds",IsRequired=true)] public int? AvailableRounds {get;set;}
    [DataMember(Name="also_air_defense",EmitDefaultValue=false)] public bool AlsoAirDefense {get;set;}
    [DataMember(Name="gun_window_sim_s",EmitDefaultValue=false)] public int GunWindowSeconds {get;set;}
}

/// <summary>Supported owned surface engagement entries only, not a complete loadout.</summary>
[DataContract]
public sealed class SurfaceWeapons : StrictMessage
{
    [DataMember(Name="known",IsRequired=true)] public bool Known {get;set;}
    [DataMember(Name="reason_code",IsRequired=true)] public string ReasonCode {get;set;}="not_captured";
    [DataMember(Name="remaining_request_budget",IsRequired=true)] public int RemainingRequestBudget {get;set;}
    [DataMember(Name="entries",IsRequired=true)] public SurfaceWeapon[] Entries {get;set;}=Array.Empty<SurfaceWeapon>();
}
