using System;
using SeaPower;
using SeaPowerAi.Adapter.Core;
using UnityEngine;
using Groups=SeaPowerAi.Adapter.Core.CinemaGroupFraming;
using Metres=SeaPowerAi.Adapter.Core.CinemaGroupFraming.Point;

namespace SeaPowerAi.PlayerBridge;

internal sealed class CinemaFormationCamera
{
    private readonly ObjectBase?[] members=new ObjectBase?[3];
    private readonly Groups.Hull[] hulls=new Groups.Hull[3];
    private Groups.Station station;
    private float nextCheck;
    private Groups.Style style;
    private int side,misses;

    private bool Member(ObjectBase? actor,ObjectBase leader)=>actor!=null&&!actor.IsDestroyed&&!actor.IsDespawned&&
        leader.Formation!=null&&ReferenceEquals(actor.Formation,leader.Formation)&&actor._taskforce==Globals._playerTaskforce&&
        (style==Groups.Style.Flight?actor is Aircraft plane&&plane._isInFlight:actor is Vessel);

    private static Groups.Hull Hull(ObjectBase actor,Vector3 origin){
        var d=actor.getUnityPosition()-origin;float scale=Utils.unityHeightToMeter(1);bool air=actor is Aircraft;
        var length=actor._obp?._length??0;if(!(length>0))length=air?17:126;
        return new Groups.Hull(new Metres(d.x*scale,d.y*scale,d.z*scale),actor.getHeading(),Mathf.Clamp(length,air?7:30,air?90:550),air);
    }
    private static Vector3 Unity(Metres p)=>new Vector3(p.X,p.Y,p.Z)*Utils.heightInMeterToUnity(1);
    private bool SafeEye(Vector3 eye,out GeoPosition fix){
        fix=Utils.worldPositionFromUnityToLongLat(eye,Globals._currentCenterTile);
        if(fix.IsInvalid())return false;
        var floor=TerrainUtils.GetHeightAt(fix,false,false,false);
        return !float.IsNaN(floor)&&!float.IsInfinity(floor)&&eye.y>=Math.Max(0,floor)+Utils.heightInMeterToUnity(style==Groups.Style.Flight?30:4);
    }

    internal bool Begin(CameraManager cam,RenderPosition rp,ObjectBase leader,ObjectBase? first,ObjectBase? second,string move,int direction,int take){
        style=move=="flight-quarter"?Groups.Style.Flight:move=="ship-line"?Groups.Style.ShipLine:Groups.Style.Ships;
        if(!leader.IsFormationLeader||!Member(leader,leader))return false;
        var origin=leader.getUnityPosition();members[0]=leader;hulls[0]=Hull(leader,origin);int count=1;
        if(first!=null&&first!=leader&&Member(first,leader)){members[count]=first;hulls[count++]=Hull(first,origin);}
        if(second!=null&&second!=leader&&second!=first&&Member(second,leader)){members[count]=second;hulls[count++]=Hull(second,origin);}
        var aspect=CameraManager.Main.aspect;
        bool Place(int n){
            for(int mirror=0;mirror<2;mirror++){
                side=mirror==0?direction:-direction;
                if(!Groups.TryFrame(hulls,n,style,aspect,side,take,out station)||
                   !SafeEye(origin+Unity(station.Eye),out var fix))continue;
                CinemaEyeMotion.PlaceFree(cam,rp,fix,true);
                Look(cam,Unity(station.Aim-station.Eye));nextCheck=.9f;misses=0;return true;
            }
            return false;
        }
        for(int n=style==Groups.Style.ShipLine?Math.Min(count,2):count;n>=2;n--)if(Place(n))return true;
        if(style==Groups.Style.Flight&&count==3){
            // The nearest wingmate can occlude the lead or fall outside the best station.
            members[1]=members[2];hulls[1]=hulls[2];return Place(2);}
        return false;
    }

    internal bool Tick(RenderPosition rp,ObjectBase leader,float seconds){
        var forward=station.Aim-station.Eye;
        var lateral=Metres.Normalize(Metres.Cross(Metres.UnitY,forward))*(station.Drift*side*Groups.Slide(seconds));
        var eye=station.Eye+lateral;var aim=station.Aim+lateral;
        var origin=leader.getUnityPosition();var pos=origin+Unity(eye);
        if(seconds>=nextCheck){
            nextCheck=seconds+.65f;
            if(!SafeEye(pos,out _))return false;
            bool fits=leader.IsFormationLeader;
            for(int i=0;i<station.Count&&fits;i++){
                var member=members[i];if(member==null||!Member(member,leader)){fits=false;break;}
                hulls[i]=Hull(member,origin);fits=Groups.StillFramed(hulls[i],eye,aim,style,CameraManager.Main.aspect);}
            if(fits&&style==Groups.Style.Flight)fits=Groups.StillSeparated(hulls,station.Count,eye,aim,CameraManager.Main.aspect);
            misses=fits?0:misses+1;
            if(misses>=3)return false;
        }
        var fix=Utils.worldPositionFromUnityToLongLat(pos,Globals._currentCenterTile);if(fix.IsInvalid())return false;
        rp.setGlobalPosition(fix,true);return true;
    }
    private static void Look(CameraManager cam,Vector3 ray){
        var angles=Quaternion.LookRotation(ray).eulerAngles;
        cam.getCurrentCamera().setPivotAngles(Mathf.DeltaAngle(0,angles.x),angles.y);
    }
}
