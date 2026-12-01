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
    private readonly System.Action<Camera> rendered;
    public CinemaPan(System.Action<Camera> rendered){this.rendered=rendered;}
    private (float X,float Y,float Along,float Cant) offset;
    private Vector3 forwardOverRange,focusOverRange;
    private Quaternion? heldView;
    private bool sample;private int misses;private Vector3 centre,extent,span;private Vector3? second;
    public bool Missed=>misses>=2;
    public void ResetSample(){sample=false;misses=0;}
    public void Sample(Vector3 at,Vector3 length,Vector3 width,Vector3? peer){centre=at;extent=length;span=width;second=peer;sample=true;}
    private static bool Inside(Vector3 p)=>p.z>0&&p.x>.02f&&p.x<.98f&&p.y>.02f&&p.y<.98f;
    public void Acquire(CameraManager cam){
        world=CameraManager.Main;particles=AccessTools.Field(typeof(CameraManager),"_particleCamera")?.GetValue(cam) as Camera;
        offset=default;Camera.onPreCull+=Before;Camera.onPostRender+=After;active=true;
    }
    public void Set((float X,float Y,float Along,float Cant) point,Vector3 unitForwardOverRange,Vector3 pairFocus=default){offset=point;forwardOverRange=unitForwardOverRange;focusOverRange=pairFocus;heldView=null;}
    public void BeginFixedView(CameraManager cam,Quaternion rotation){
        var angles=rotation.eulerAngles;
        cam.getCurrentCamera().setPivotAngles(Mathf.DeltaAngle(0,angles.x),angles.y);
        HoldView(rotation);
    }
    public void HoldView(Quaternion rotation){heldView=rotation;}
    private void Before(Camera c){
        if((c!=world&&c!=particles)||writing!=null)return;
        if(heldView is Quaternion rotation){var tr=c.transform;original=tr.localRotation;tr.rotation=rotation;written=tr.localRotation;writing=c;}
        else if(offset!=default){
        float tangent=Mathf.Tan(c.fieldOfView*Mathf.Deg2Rad*.5f);
        var tr=c.transform;var aim=tr.InverseTransformDirection(forwardOverRange*offset.Along+focusOverRange);float z=Mathf.Max(.1f,1+aim.z);
        float x=Mathf.Clamp(aim.x/z-2*offset.X*c.aspect*tangent,-.48f*c.aspect*tangent,.48f*c.aspect*tangent);
        float y=Mathf.Clamp(aim.y/z-2*offset.Y*tangent,-.34f*tangent,.34f*tangent);
        original=tr.localRotation;written=original*Quaternion.LookRotation(new Vector3(x,y,1),Vector3.up)*Quaternion.AngleAxis(offset.Cant,Vector3.forward);
        writing=c;tr.localRotation=written;}
        if(sample&&c==world){sample=false;var p=c.WorldToViewportPoint(centre);
            var a=c.WorldToViewportPoint(centre+extent)-p;var b=c.WorldToViewportPoint(centre+span)-p;
            var readable=Inside(p)&&Mathf.Max(Mathf.Abs(a.x),Mathf.Abs(a.y),Mathf.Abs(b.x),Mathf.Abs(b.y))>.035f;
            misses=readable&&(!second.HasValue||Inside(c.WorldToViewportPoint(second.Value)))?0:misses+1;}
    }
    private void After(Camera c){if(c==world)rendered(c);if(writing==c)Restore();}
    public void Restore(){var c=writing;writing=null;if(c!=null&&c.transform.localRotation==written)c.transform.localRotation=original;}
    public void Release(){if(!active)return;active=false;Camera.onPreCull-=Before;Camera.onPostRender-=After;Restore();world=particles=null;offset=default;heldView=null;}
}
