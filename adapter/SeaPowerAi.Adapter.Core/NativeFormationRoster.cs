using System;
using System.Collections;
using System.Collections.Generic;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

internal sealed class NativeFormationRoster
{
    private readonly NativePlayerObservationSource source;
    private readonly Member formation,leader,stations,stationActor,disabled;

    internal NativeFormationRoster(NativePlayerObservationSource source,Type actor)
    {
        this.source=source;
        formation=B(actor,"Formation");var group=formation.ValueType;
        leader=B(group,"LeaderStation");stations=B(group,"Stations");stationActor=B(leader.ValueType,"UnitObject");disabled=B(group,"Disabled");
    }
    private static Member B(Type type,string field)=>NativePlayerObservationSource.Bind(type,field);

    internal bool TryRead(object actor,out string[] ids)
    {
        var group=formation.Read(actor);ids=Array.Empty<string>();
        if(group==null||(bool)disabled.Read(group)!||leader.Read(group) is not object lead||!ReferenceEquals(stationActor.Read(lead),actor)||
            stations.Read(group) is not IList members||members.Count>ContractValidation.MaximumOwnUnits)return false;
        var roster=new HashSet<string>(StringComparer.Ordinal);
        if(source.OwnActorId(actor) is not string leadId)return false;
        roster.Add(leadId);
        foreach(object? station in members)
            if(station!=null&&stationActor.Read(station) is object member)
            {
                if(source.OwnActorId(member) is not string id||!ReferenceEquals(formation.Read(member),group))return false;
                roster.Add(id);
            }
        if(roster.Count<2)return false;
        ids=new string[roster.Count];roster.CopyTo(ids);Array.Sort(ids,StringComparer.Ordinal);return true;
    }
}
