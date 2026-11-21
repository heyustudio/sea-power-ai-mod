using System;
using System.Collections.Generic;
using System.Reflection;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

/// <summary>Reads report provenance from an already admitted receiver plot. Never reads a track's target object or true position.</summary>
internal sealed class PlayerPlotDetectionReader
{
    private const int ReportLimit=8,LocalScanLimit=50,SharedScanLimit=32;
    private readonly MethodInfo hasBuffer,getBuffer,bufferItem,sharedItem,hasLocal,getLocal,hasShared,getShared,hasFix,getFix,hasObserver,getObserver,hasDelete,ageFrom;
    private readonly Member entity,observerObject,observerName,bufferLength,bufferTrack,trackBack,localSource,localSensor,localEpoch,localMaxAge;
    private readonly Member fixPresent,fixReport,selfReport,sharedSource,observations,sharedLength,sharedSensor,sharedEpoch,sharedMaxAge,epochValue;
    private readonly object? nullEntity;

    public PlayerPlotDetectionReader(Assembly game,Type manager,Type entityType)
    {
        Type Game(string name)=>game.GetType("SeaPower."+name,true)!;
        MethodInfo BindMethod(Type owner,string name,Type type,params Type[] args)
        {
            foreach(var method in owner.GetMethods(BindingFlags.Public|BindingFlags.Instance|BindingFlags.Static))
            {
                if(method.Name!=name||!method.IsGenericMethodDefinition||method.GetGenericArguments().Length!=1)continue;
                var p=method.GetParameters();if(p.Length!=args.Length)continue;
                bool matches=true;for(int i=0;i<args.Length;i++)if(p[i].ParameterType!=args[i])matches=false;
                if(matches)return method.MakeGenericMethod(type);
            }
            throw new MissingMethodException(owner.FullName,name);
        }
        MethodInfo Has(Type type)=>BindMethod(manager,"HasComponent",type,entityType);
        MethodInfo Get(Type type)=>BindMethod(manager,"GetComponentData",type,entityType);
        var buffer=Game("TrackBufferElement");var local=Game("TrackComponent");var fix=Game("SharedSensorFix");
        var report=Game("SharedSensorReport");var shared=Game("SharedSensorObservation");var observer=Game("SPObject");
        hasBuffer=BindMethod(manager,"HasBuffer",buffer,entityType);getBuffer=BindMethod(manager,"GetBuffer",buffer,entityType,typeof(bool));
        bufferLength=B(getBuffer.ReturnType,"Length");bufferItem=getBuffer.ReturnType.GetMethod("get_Item",new[]{typeof(int)})!;
        bufferTrack=B(buffer,"Track");trackBack=B(Game("VehicleComponent"),"TrackBack");hasLocal=Has(local);getLocal=Get(local);localSource=B(local,"Source");
        localSensor=B(local,"SensorType");localEpoch=B(local,"Epoch");localMaxAge=B(local,"MaxAge");
        hasShared=Has(report);getShared=Get(report);hasFix=Has(fix);getFix=Get(fix);fixPresent=B(fix,"HasReport");fixReport=B(fix,"Report");
        selfReport=B(report,"IsSelfReport");sharedSource=B(report,"SourceObserver");observations=B(report,"Observations");
        sharedLength=B(observations.ValueType,"Length");sharedItem=observations.ValueType.GetMethod("get_Item",new[]{typeof(int)})!;
        sharedSensor=B(shared,"SensorType");sharedEpoch=B(shared,"Epoch");sharedMaxAge=B(shared,"MaxAge");
        epochValue=B(localEpoch.ValueType,"Value");ageFrom=localEpoch.ValueType.GetMethod("AgeFrom",new[]{typeof(float)})!;
        hasDelete=Has(Game("DeleteVehicle"));hasObserver=Has(observer);
        getObserver=BindMethod(manager.Assembly.GetType("Unity.Entities.EntityManagerManagedComponentExtensions",true)!,"GetComponentData",observer,manager,entityType);
        entity=B(Game("ObjectBase"),"Entity");observerObject=B(observer,"Object");observerName=B(observerObject.ValueType,"DisplayNameShort");
        nullEntity=Activator.CreateInstance(entityType);
    }
    private static Member B(Type type,string field)=>NativePlayerObservationSource.Bind(type,field);
    private static bool Has(object manager,MethodInfo operation,object? record)=>(bool)operation.Invoke(manager,new[]{record})!;
    private static object Read(object manager,MethodInfo get,object? record)=>get.Invoke(manager,new[]{record})!;

    public Dictionary<object,string> OwnObservers(Dictionary<object,string> actors)
    {
        var result=new Dictionary<object,string>();
        foreach(var actor in actors)if(entity.Read(actor.Key) is object id&&!Equals(id,nullEntity))result[id]=actor.Value;
        return result;
    }

    public void Read(object manager,object record,object component,object? state,double now,Dictionary<object,string> own,ContactDetails details)
    {
        if(Has(manager,hasDelete,record)){details.TrackState=ContactTrackState.Lost;return;}
        List<ContactDetection>? rows=null;
        bool truncated=false,scanLimited=false;int sharedBudget=SharedScanLimit;
        void Add(object? source,object? sensor,object? epoch,float maximum,string lane)
        {
            // Self is the contact's own state path, not an observation of it. In
            // particular, don't resolve its source entity to a display label.
            string? sensorLabel=sensor?.ToString();
            if(sensorLabel==null||sensorLabel=="Self"||!ContractValidation.DisplayText(sensorLabel))return;
            if(epoch==null||!(maximum>0)||float.IsInfinity(maximum)||!((float)epochValue.Read(epoch)!>=0))return;
            float age=(float)ageFrom.Invoke(epoch,new object[]{(float)now})!;
            if(!(age>=0&&age<=maximum))return;
            string? actor=null,label=null;
            if(source!=null&&!Equals(source,nullEntity))
            {
                own.TryGetValue(source,out actor);
                if(Has(manager,hasObserver,source) && getObserver.Invoke(null,new[]{manager,source}) is object wrapper && observerObject.Read(wrapper) is object observer)
                {
                    string? name=observerName.Read(observer) as string;if(name!=null&&ContractValidation.DisplayText(name))label=name;
                }
            }
            rows??=new List<ContactDetection>();
            // A shared observation may deliberately omit the observer's name. Do not invent an actor.
            var found=rows.Find(r=>r.Source==lane&&r.ObserverActorId==actor&&r.ObserverLabel==label&&r.SensorLabel==sensorLabel);
            if(found!=null){if(age<found.AgeSimulationSeconds!.Value)found.AgeSimulationSeconds=age;return;}
            int replace=-1;
            if(rows.Count>=ReportLimit)
            {
                truncated=true;int oldest=0;
                for(int i=1;i<rows.Count;i++)if(rows[i].AgeSimulationSeconds>rows[oldest].AgeSimulationSeconds)oldest=i;
                if(age>=rows[oldest].AgeSimulationSeconds)return;
                replace=oldest;
            }
            var detection=new ContactDetection{ObserverActorId=actor,ObserverLabel=label,SensorLabel=sensorLabel,AgeSimulationSeconds=age,Source=lane};
            if(replace>=0)rows[replace]=detection;else rows.Add(detection);
        }
        void Shared(object report)
        {
            if((byte)selfReport.Read(report)! != 0)return;
            object list=observations.Read(report)!;int count=(int)sharedLength.Read(list)!;
            details.DetectionsKnown=true;
            int scan=Math.Min(count,sharedBudget);sharedBudget-=scan;
            for(int i=0;i<scan;i++)
            {
                object observation=sharedItem.Invoke(list,new object[]{i})!;
                Add(sharedSource.Read(report),sharedSensor.Read(observation),sharedEpoch.Read(observation),(float)sharedMaxAge.Read(observation)!,"shared");
            }
            scanLimited|=count>scan;
        }
        if(Has(manager,hasBuffer,record))
        {
            details.DetectionsKnown=true;
            object buffer=getBuffer.Invoke(manager,new object[]{record,true})!;int count=(int)bufferLength.Read(buffer)!;
            // Native initializes all 50 slots to Entity.Null, then advances the next-write index.
            // Start immediately before it, wrap, and skip holes; padding is not a detection.
            int cursor=(int)trackBack.Read(component)!;
            int index=cursor>=0&&cursor<count?cursor:0;
            for(int i=0;i<Math.Min(count,LocalScanLimit);i++)
            {
                index=index==0?count-1:index-1;
                object? track=bufferTrack.Read(bufferItem.Invoke(buffer,new object[]{index}));
                if(track==null||Equals(track,nullEntity))continue;
                if(Has(manager,hasShared,track))Shared(Read(manager,getShared,track));
                else if(Has(manager,hasLocal,track))
                {
                    object local=Read(manager,getLocal,track);
                    Add(localSource.Read(local),localSensor.Read(local),localEpoch.Read(local),(float)localMaxAge.Read(local)!,"local");
                }
            }
            scanLimited|=count>LocalScanLimit;
        }
        void Fix(object? id)
        {
            if(!Has(manager,hasFix,id))return;
            object fix=Read(manager,getFix,id);if((byte)fixPresent.Read(fix)! == 1)Shared(fixReport.Read(fix)!);
        }
        Fix(record);if(!Equals(record,state))Fix(state);
        if(rows!=null)details.Detections=rows.ToArray();
        details.DetectionsTruncated=truncated;
        details.DetectionsScanLimited=scanLimited;
    }
}
