using HarmonyLib;
using SeaPower;
using UnityEngine;

namespace SeaPowerAi.PlayerBridge;

// Apply the operator's pan only while rendering the world cameras. Native Follow can track its
// pivot normally; it never reads yesterday's optical offset and counter-steers it away.
internal sealed class CinemaPan
{
    private Camera? world,particles,writing;
    private Quaternion original,written;
    private bool active;
    private (float X,float Y,float Along,float Cant) offset;
    private Vector3 forwardOverRange;
    public void Acquire(CameraManager cam){
        world=CameraManager.Main;particles=AccessTools.Field(typeof(CameraManager),"_particleCamera")?.GetValue(cam) as Camera;
        offset=default;Camera.onPreCull+=Before;Camera.onPostRender+=After;active=true;
    }
    public void Set((float X,float Y,float Along,float Cant) point,Vector3 unitForwardOverRange){offset=point;forwardOverRange=unitForwardOverRange;}
    private void Before(Camera c){
        if((c!=world&&c!=particles)||offset==default||writing!=null)return;
        float tangent=Mathf.Tan(c.fieldOfView*Mathf.Deg2Rad*.5f);
        var tr=c.transform;var aim=tr.InverseTransformDirection(forwardOverRange)*offset.Along;float z=Mathf.Max(.1f,1+aim.z);
        float x=Mathf.Clamp(aim.x/z-2*offset.X*c.aspect*tangent,-.48f*c.aspect*tangent,.48f*c.aspect*tangent);
        float y=Mathf.Clamp(aim.y/z-2*offset.Y*tangent,-.34f*tangent,.34f*tangent);
        original=tr.localRotation;written=original*Quaternion.LookRotation(new Vector3(x,y,1),Vector3.up)*Quaternion.AngleAxis(offset.Cant,Vector3.forward);
        writing=c;tr.localRotation=written;
    }
    private void After(Camera c){if(writing==c)Restore();}
    public void Restore(){var c=writing;writing=null;if(c!=null&&c.transform.localRotation==written)c.transform.localRotation=original;}
    public void Release(){if(!active)return;active=false;Camera.onPreCull-=Before;Camera.onPostRender-=After;Restore();world=particles=null;offset=default;}
}
