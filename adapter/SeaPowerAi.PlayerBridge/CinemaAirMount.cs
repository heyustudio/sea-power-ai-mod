using System;
using SeaPower;
using SeaPowerAi.Adapter.Core;
using UnityEngine;

namespace SeaPowerAi.PlayerBridge;

internal sealed class CinemaAirMount
{
    private Vector3 point;
    private Quaternion view;
    private float nextClearance;
    private bool canFollowRoll;

    internal bool Begin(Aircraft plane,string move,float length,int side,int take,bool takeoff){
        canFollowRoll=takeoff;
        if(plane._taskforce!=Globals._playerTaskforce||!plane._isInFlight&&!canFollowRoll)return false;
        for(int i=0;i<2;i++){
            var pose=CinemaFraming.AirMount(move,i==0?side:-side,take);
            // Find clearance without turning the underwing view into a side view.
            for(int offset=0;offset<3;offset++){
                point=length*(move=="air-mount-under"?new Vector3(pose.X,pose.Y-offset*.055f,pose.Z):
                    new Vector3(pose.X+Mathf.Sign(pose.X)*offset*.08f,pose.Y,pose.Z));
                if(!Clear(plane))continue;
                view=Quaternion.Euler(pose.Pitch,pose.Yaw,0);nextClearance=0;return true;
            }
        }
        return false;
    }
    internal bool Hold(Aircraft plane,CinemaPan pan,float now){
        if(!plane._isInFlight&&!canFollowRoll)return false;
        if(now>=nextClearance){nextClearance=now+.2f;if(!Clear(plane))return false;}
        pan.HoldMount(plane.transform,point,view);return true;
    }
    private bool Clear(Aircraft plane){
        var eye=plane.transform.TransformPoint(point);
        var geo=Utils.worldPositionFromUnityToLongLat(eye,Globals._currentCenterTile);
        if(geo.IsInvalid())return false;
        var floor=TerrainUtils.GetHeightAt(geo,false,false,false);
        var clearance=Utils.heightInMeterToUnity(1);
        return !float.IsNaN(floor)&&!float.IsInfinity(floor)&&eye.y>=Math.Max(0,floor)+clearance&&
            !Physics.CheckSphere(eye,clearance*.65f,~0,QueryTriggerInteraction.Ignore);
    }
}
