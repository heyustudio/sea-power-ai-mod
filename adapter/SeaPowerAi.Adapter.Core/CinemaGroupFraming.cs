using System;
using Vector3=SeaPowerAi.Adapter.Core.CinemaGroupFraming.Point;

namespace SeaPowerAi.Adapter.Core;

// Small, bounded projection search at acquisition, in east/up/north metres. Silhouette
// boxes are conservative proxies, not meshes. Reject a picture rather than zooming out.
public static class CinemaGroupFraming
{
    public enum Style { Ships, ShipLine, Flight }
    public readonly struct Point
    {
        public readonly float X,Y,Z;
        public Point(float x,float y,float z){X=x;Y=y;Z=z;}
        public static Point UnitY=>new Point(0,1,0);
        public static Point operator +(Point a,Point b)=>new Point(a.X+b.X,a.Y+b.Y,a.Z+b.Z);
        public static Point operator -(Point a,Point b)=>a+b*-1;
        public static Point operator -(Point a)=>a*-1;
        public static Point operator *(Point a,float k)=>new Point(a.X*k,a.Y*k,a.Z*k);
        public static Point operator /(Point a,float k)=>a*(1/k);
        public static float Dot(Point a,Point b)=>a.X*b.X+a.Y*b.Y+a.Z*b.Z;
        public static Point Cross(Point a,Point b)=>new Point(a.Y*b.Z-a.Z*b.Y,a.Z*b.X-a.X*b.Z,a.X*b.Y-a.Y*b.X);
        public static float Distance(Point a,Point b){var d=a-b;return (float)Math.Sqrt(Dot(d,d));}
        public static Point Normalize(Point a){float length=(float)Math.Sqrt(Dot(a,a));return length>0?a/length:default;}
    }
    public readonly struct Hull
    {
        public readonly Vector3 Centre;
        public readonly float Length;
        internal readonly Vector3 Bow,Beam;
        internal readonly bool Air;
        public Hull(Vector3 centre,float heading,float length,bool air=false){
            Centre=centre;Length=length;Air=air;Bow=Bearing(heading)*length*.53f;Beam=Bearing(heading+90)*length*(air?.40f:.13f);}
    }
    public readonly struct Station
    {
        public readonly Vector3 Eye,Aim;
        public readonly float Drift;
        public readonly int Count;
        public Station(Vector3 eye,Vector3 aim,float drift,int count){Eye=eye;Aim=aim;Drift=drift;Count=count;}
    }
    private readonly struct Rect
    {
        public readonly float L,R,B,T;
        public Rect(float l,float r,float b,float t){L=l;R=r;B=b;T=t;}
        public float Size=>Math.Max((R-L)*.5f,(T-B)*.5f);
        public bool Fits=>L>-.87f&&R<.87f&&B>-.84f&&T<.86f;
        public float Area=>Math.Max(0,R-L)*Math.Max(0,T-B);
        public float Overlap(Rect other)=>Math.Max(0,Math.Min(R,other.R)-Math.Max(L,other.L))*Math.Max(0,Math.Min(T,other.T)-Math.Max(B,other.B));
    }
    private const float Rad=(float)(Math.PI/180);
    private static Vector3 Bearing(float angle)=>new Vector3((float)Math.Sin(angle*Rad),0,(float)Math.Cos(angle*Rad));
    private static bool Project(Hull hull,Vector3 eye,Vector3 right,Vector3 up,Vector3 forward,float tan,float aspect,out Rect rect){
        var relative=hull.Centre-eye;var bow=hull.Bow;var beam=hull.Beam;
        float l=float.PositiveInfinity,r=float.NegativeInfinity,b=l,t=r;
        for(int i=0;i<8;i++){
            var vertical=hull.Air?((i&4)==0?-.16f:.18f):((i&4)==0?-.02f:.23f);
            var corner=relative+((i&1)==0?bow:-bow)+((i&2)==0?beam:-beam)+Vector3.UnitY*(hull.Length*vertical);
            float z=Vector3.Dot(corner,forward);if(!(z>1)){rect=default;return false;}
            float x=Vector3.Dot(corner,right)/(z*tan*aspect),y=Vector3.Dot(corner,up)/(z*tan);
            l=Math.Min(l,x);r=Math.Max(r,x);b=Math.Min(b,y);t=Math.Max(t,y);}
        rect=new Rect(l,r,b,t);return true;
    }
    private static float Fov(Style style)=>style==Style.Flight?CinemaFraming.FlightQuarterFov:style==Style.ShipLine?CinemaFraming.ShipLineFov:CinemaFraming.ShipFormationFov;
    public static bool TryFrame(Hull[] hulls,int count,Style style,float aspect,int side,int take,out Station best){
        best=default;if(count<2||count>3||count>hulls.Length||!(aspect>=.5f&&aspect<=4))return false;
        bool air=style==Style.Flight,line=style==Style.ShipLine;
        if(line)count=2;
        var lead=hulls[0];var delta=hulls[1].Centre-lead.Centre;
        float axis=(float)(Math.Atan2(-delta.X,-delta.Z)/Rad),largest=lead.Length;
        var centre=lead.Centre;
        for(int i=1;i<count;i++){centre+=hulls[i].Centre;largest=Math.Max(largest,hulls[i].Length);}
        centre=centre/count+Vector3.UnitY*(air?0:largest*.085f);
        float tan=(float)Math.Tan(Fov(style)*Rad*.5),highScore=float.NegativeInfinity;
        var rects=new Rect[3];
        side=side<0?-1:1;take&=3;
        // The drawn take prefers one quarter/elevation. Geometry can veto it.
        for(int a=0;a<(air?12:line?8:24);a++)for(int h=0;h<(air?5:line?2:4);h++){
            float angle=air?axis+side*(1+a*1.35f):line?axis+side*(1+a*.62f):axis+side*(a<12?5+a*7.5f:185+(a-12)*7.5f);
            float pitch=air?(float)(Math.Atan2(-delta.Y,Math.Sqrt(delta.X*delta.X+delta.Z*delta.Z))/Rad)-5+h*2.5f:
                line?1.15f+h*.85f:5+5*h;
            var bearing=Bearing(angle);var offset=bearing*(float)Math.Cos(pitch*Rad)+Vector3.UnitY*(float)Math.Sin(pitch*Rad);
            for(float range=Math.Max(air?65:90,largest*.9f);range<=(air?2200:line?7000:5100);range*=1.13f){
                var eye=centre+offset*range;
                if(!air&&eye.Y<(line?8:22))continue;
                var aim=centre;bool valid=true;
                for(int pass=0;pass<3;pass++){
                    var forward=Vector3.Normalize(aim-eye);var right=Vector3.Normalize(Vector3.Cross(Vector3.UnitY,forward));var up=Vector3.Cross(forward,right);
                    float l=1e6f,r=-1e6f,b=l,t=r;
                    for(int i=0;i<count;i++){
                        if(!Project(hulls[i],eye,right,up,forward,tan,aspect,out rects[i])){valid=false;break;}
                        var box=rects[i];l=Math.Min(l,box.L);r=Math.Max(r,box.R);b=Math.Min(b,box.B);t=Math.Max(t,box.T);}
                    if(!valid)break;
                    if(pass<2){var depth=Vector3.Distance(aim,eye);aim+=right*((l+r)*.5f*aspect*tan*depth)+up*((t+b+.06f)*.5f*tan*depth);}}
                if(!valid||rects[0].Size<(air?.145f:line?.18f:.10f))continue;
                float smallest=1,total=0;
                for(int i=0;i<count&&valid;i++){
                    var box=rects[i];if(!box.Fits||box.Size<(air?.052f:line?.075f:.065f)){valid=false;break;}
                    for(int j=0;j<i;j++)if(box.Overlap(rects[j])>(air?.12f:line?.30f:.18f)*Math.Min(box.Area,rects[j].Area)){valid=false;break;}
                    smallest=Math.Min(smallest,box.Size);total+=box.Size;}
                if(!valid)continue;
                var prefer=air?Math.Abs(h-(take+1))*.018f+Math.Abs(Vector3.Dot(Vector3.Normalize(lead.Bow),bearing))*.14f:
                    line?Math.Abs(a-(take+2))*.005f+Math.Abs(h-(take&1))*.012f:
                    Math.Abs(h-take)*.016f+(a/12==(take>>1)?0:.012f);
                float span=0;
                if(line)span=Math.Max(rects[0].R,rects[1].R)-Math.Min(rects[0].L,rects[1].L);
                // In the long shot, keep the escort near the leader rather than stretching
                // the pair to the frame edges and losing the sense of a single column.
                var score=smallest*1.6f+total*.27f+rects[0].Size*.22f-prefer-span*.18f;
                if(score>highScore){highScore=score;best=new Station(eye,aim,Math.Min(range*.012f,largest*.22f),count);}
                break; // The first suitable range gives the most readable picture here.
            }}
        return best.Count!=0;
    }

    public static bool StillFramed(Hull hull,Vector3 eye,Vector3 aim,Style style,float aspect){
        var forward=Vector3.Normalize(aim-eye);var right=Vector3.Normalize(Vector3.Cross(Vector3.UnitY,forward));
        var tan=(float)Math.Tan(Fov(style)*Rad*.5);
        return Project(hull,eye,right,Vector3.Cross(forward,right),forward,tan,aspect,out var box)&&
            box.L>-1&&box.R<1&&box.B>-1&&box.T<1&&box.Size>(style==Style.Flight?.043f:.055f);
    }

    internal static bool StillSeparated(Hull[] hulls,int count,Vector3 eye,Vector3 aim,float aspect){
        var forward=Vector3.Normalize(aim-eye);var right=Vector3.Normalize(Vector3.Cross(Vector3.UnitY,forward));var up=Vector3.Cross(forward,right);
        var tan=(float)Math.Tan(Fov(Style.Flight)*Rad*.5);
        if(!Project(hulls[0],eye,right,up,forward,tan,aspect,out var lead)||!Project(hulls[1],eye,right,up,forward,tan,aspect,out var wing)||Crowded(lead,wing))return false;
        return count==2||Project(hulls[2],eye,right,up,forward,tan,aspect,out var third)&&!Crowded(lead,third)&&!Crowded(wing,third);
    }
    private static bool Crowded(Rect a,Rect b)=>a.Overlap(b)>.26f*Math.Min(a.Area,b.Area);

    // One slow lateral adjustment, not an orbit or a continuous zoom.
    public static float Slide(float time){var t=Math.Min(1,Math.Max(0,time/18));return t*t*(3-2*t);}
}
