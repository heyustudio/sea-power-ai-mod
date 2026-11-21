using System.Runtime.Serialization;

namespace SeaPowerAi.Contracts;

[DataContract]
public sealed class ReferenceRequest : StrictMessage
{
    [DataMember(Name="request_id",IsRequired=true)] public string RequestId {get;set;}="";
    [DataMember(Name="reference_id",EmitDefaultValue=false)] public string? ReferenceId {get;set;}
    [DataMember(Name="name",EmitDefaultValue=false)] public string? Name {get;set;}
    [DataMember(Name="kind",EmitDefaultValue=false)] public string? Kind {get;set;}
    [DataMember(Name="section",EmitDefaultValue=false)] public string? Section {get;set;}
}
