using System;
using SeaPower;
using SeaPowerAi.Adapter.Core;
using UnityEngine;
using Groups=SeaPowerAi.Adapter.Core.CinemaGroupFraming;

namespace SeaPowerAi.PlayerBridge;

internal sealed class CinemaFormationCamera
{
    private readonly Groups.Hull[] hulls=new Groups.Hull[3];
    private Groups.Station station;
    private Quaternion anchoredView;
    private float nextCheck;
    private Groups.Style style;

    private bool Member(ObjectBase? actor,ObjectBase leader){
        if(actor==null||actor.IsDestroyed||actor.IsDespawned)return false;
        if(style==Groups.Style.Flight)
            return actor._taskforce==Globals._playerTaskforce&&leader.Formation!=null&&
                ReferenceEquals(actor.Formation,leader.Formation)&&actor is Aircraft plane&&plane._isInFlight;
        if(actor is not Vessel||actor._taskforce!=leader._taskforce)return false;
        return leader._taskforce!=Globals._playerTaskforce||
            (leader.Formation!=null&&ReferenceEquals(actor.Formation,leader.Formation));
    }

    private static Groups.Hull Hull(ObjectBase actor,Vector3 origin){
        var d=actor.getUnityPosition()-origin;float scale=Utils.unityHeightToMeter(1);bool air=actor is Aircraft;
        if(air){var dims=CinemaBounds.Airframe(actor);
            return new Groups.Hull(new Groups.Point(d.x*scale,d.y*scale,d.z*scale),actor.getHeading(),dims.LengthM,true,dims.SpanM);}
        var length=actor._obp?._length??0;if(!(length>0))length=126;
        return new Groups.Hull(new Groups.Point(d.x*scale,d.y*scale,d.z*scale),actor.getHeading(),Mathf.Clamp(length,30,550),false);
    }
    private static Vector3 Unity(Groups.Point p)=>new Vector3(p.X,p.Y,p.Z)*Utils.heightInMeterToUnity(1);
    private bool SafeEye(Vector3 eye){
        var fix=Utils.worldPositionFromUnityToLongLat(eye,Globals._currentCenterTile);
        if(fix.IsInvalid())return false;
        var floor=TerrainUtils.GetHeightAt(fix,false,false,false);
        return !float.IsNaN(floor)&&!float.IsInfinity(floor)&&eye.y>=Math.Max(0,floor)+Utils.heightInMeterToUnity(style==Groups.Style.Flight?30:4);
    }

    internal bool Begin(CameraManager cam,RenderPosition rp,ObjectBase leader,ObjectBase? first,ObjectBase? second,string move,int direction,int take){
        style=move=="flight-quarter"?Groups.Style.Flight:move=="ship-line"?Groups.Style.ShipLine:Groups.Style.Ships;
        if((style==Groups.Style.Flight||leader._taskforce==Globals._playerTaskforce)&&!leader.IsFormationLeader)return false;
        if(!Member(leader,leader)||!rp.IsCameraAttachedToTarget)return false;
        var origin=leader.getUnityPosition();hulls[0]=Hull(leader,origin);int count=1;
        if(first!=null&&first!=leader&&Member(first,leader))hulls[count++]=Hull(first,origin);
        if(second!=null&&second!=leader&&second!=first&&Member(second,leader))hulls[count++]=Hull(second,origin);
        var aspect=CameraManager.Main.aspect;
        bool Place(int n){
            for(int mirror=0;mirror<2;mirror++){
                int side=mirror==0?direction:-direction;
                if(!Groups.TryFrame(hulls,n,style,aspect,side,take,out station)||
                   !SafeEye(origin+Unity(station.Eye)))continue;
                // Native Follow updates in the game's camera pass. Set the arm and off-axis
                // aim once; do not retain or sample other members while the shot is on air.
                var arm=Vector3.up*leader.getCameraPivotHeight()-Unity(station.Eye);
                float range=arm.magnitude;
                CinemaEyeMotion.SetDirectorMode(cam,CameraManager.Mode.Follow);
                cam.setDistanceToPivot(range);
                if(Math.Abs(cam.getDistanceToPivot()-range)>range*.01f)continue;
                cam.getCurrentCamera().getCameraTransform().localRotation=Quaternion.identity;
                CinemaPan.SetPivotRotation(cam,Quaternion.LookRotation(arm));anchoredView=Quaternion.LookRotation(Unity(station.Aim-station.Eye));
                nextCheck=.9f;return true;
            }
            return false;
        }
        for(int n=style==Groups.Style.ShipLine?Math.Min(count,2):count;n>=2;n--)if(Place(n))return true;
        if(style==Groups.Style.Flight&&count==3){
            // The nearest wingmate can occlude the lead or fall outside the best station.
            hulls[1]=hulls[2];return Place(2);}
        return false;
    }

    internal bool Tick(CameraManager cam,RenderPosition rp,CinemaPan pan,ObjectBase leader,float seconds,float motionSeconds,int take){
        if(cam.CurrentMode!=CameraManager.Mode.Follow||!rp.IsCameraAttachedToTarget)return false;
        if(seconds>=nextCheck){nextCheck=seconds+.65f;
            if(!SafeEye(leader.getUnityPosition()+Unity(station.Eye)))return false;}
        if(style==Groups.Style.Flight){var sway=CinemaFraming.FlightQuarterSway(motionSeconds,take);
            pan.HoldView(anchoredView*Quaternion.Euler(sway.Pitch,sway.Yaw,0));}
        else pan.HoldView(anchoredView);
        return true;
    }
}
