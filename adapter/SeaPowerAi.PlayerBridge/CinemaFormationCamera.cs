using System;
using SeaPower;
using SeaPowerAi.Adapter.Core;
using UnityEngine;
using Metres=SeaPowerAi.Adapter.Core.CinemaShipGroup.Point;

namespace SeaPowerAi.PlayerBridge;

internal sealed class CinemaFormationCamera
{
    private readonly Vessel?[] ships=new Vessel?[3];
    private readonly CinemaShipGroup.Hull[] hulls=new CinemaShipGroup.Hull[3];
    private CinemaShipGroup.Station station;
    private float nextCheck;
    private bool line;
    private int side,misses;

    private static bool Member(Vessel ship,Vessel leader)=>ship!=null&&!ship.IsDestroyed&&!ship.IsDespawned&&
        leader.Formation!=null&&ReferenceEquals(ship.Formation,leader.Formation)&&ship._taskforce==Globals._playerTaskforce;

    private static CinemaShipGroup.Hull Hull(Vessel ship,Vector3 origin){
        var d=ship.getUnityPosition()-origin;float scale=Utils.unityHeightToMeter(1);
        return new CinemaShipGroup.Hull(new Metres(d.x*scale,d.y*scale,d.z*scale),ship.getHeading(),Mathf.Clamp(ship._obp?._length??126,30,550));
    }
    private static Vector3 Unity(Metres p)=>new Vector3(p.X,p.Y,p.Z)*Utils.heightInMeterToUnity(1);
    private static bool SafeEye(Vector3 eye,out GeoPosition fix){
        fix=Utils.worldPositionFromUnityToLongLat(eye,Globals._currentCenterTile);
        if(fix.IsInvalid())return false;
        var floor=TerrainUtils.GetHeightAt(fix,false,false,false);
        return !float.IsNaN(floor)&&!float.IsInfinity(floor)&&eye.y>=Math.Max(0,floor)+Utils.heightInMeterToUnity(4);
    }

    internal bool Begin(CameraManager cam,RenderPosition rp,Vessel leader,Vessel? first,Vessel? second,bool telephoto,int direction,int take){
        if(!leader.IsFormationLeader||!Member(leader,leader))return false;
        var origin=leader.getUnityPosition();ships[0]=leader;hulls[0]=Hull(leader,origin);int count=1;
        if(first!=null&&first!=leader&&Member(first,leader)){ships[count]=first;hulls[count++]=Hull(first,origin);}
        if(second!=null&&second!=leader&&second!=first&&Member(second,leader)){ships[count]=second;hulls[count++]=Hull(second,origin);}
        line=telephoto;var aspect=CameraManager.Main.aspect;
        for(int n=line?Math.Min(count,2):count;n>=2;n--)for(int mirror=0;mirror<2;mirror++){
            side=mirror==0?direction:-direction;
            if(!CinemaShipGroup.TryFrame(hulls,n,line,aspect,side,take,out station)||
               !SafeEye(origin+Unity(station.Eye),out var fix))continue;
            CinemaEyeMotion.PlaceFree(cam,rp,fix,true);
            Look(cam,Unity(station.Aim-station.Eye));nextCheck=.9f;misses=0;return true;
        }
        return false;
    }

    internal bool Tick(CameraManager cam,RenderPosition rp,Vessel leader,float seconds){
        var forward=station.Aim-station.Eye;
        var lateral=Metres.Normalize(Metres.Cross(Metres.UnitY,forward))*(station.Drift*side*CinemaShipGroup.Slide(seconds));
        var eye=station.Eye+lateral;var aim=station.Aim+lateral;
        var origin=leader.getUnityPosition();var pos=origin+Unity(eye);
        if(seconds>=nextCheck){
            nextCheck=seconds+.65f;
            if(!SafeEye(pos,out _))return false;
            bool fits=leader.IsFormationLeader;
            for(int i=0;i<station.Count&&fits;i++){
                var ship=ships[i];fits=ship!=null&&Member(ship,leader)&&CinemaShipGroup.StillFramed(Hull(ship,origin),eye,aim,line,CameraManager.Main.aspect);}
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
