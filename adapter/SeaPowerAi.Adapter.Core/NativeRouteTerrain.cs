using System;
using System.Reflection;
using SeaPowerAi.Contracts;
using Member = SeaPowerAi.Adapter.Core.NativePlayerObservationSource.Member;

namespace SeaPowerAi.Adapter.Core;

internal sealed class NativeRouteTerrain
{
    private const double Step = 0.2 * 27.559496; // 0.2 nmi in native horizontal units.
    private const int MaxIntervals = 64;
    private readonly NativePlayerObservationSource source;
    private readonly Member position, x, z;
    private readonly ConstructorInfo vector, fromUnity;
    private readonly MethodInfo toUnity, getHeight, terrainExists;

    public NativeRouteTerrain(Assembly game, Type actor, Type geo, NativePlayerObservationSource source)
    {
        this.source=source;
        position=NativePlayerObservationSource.Bind(actor,"_geoPosition");
        toUnity=geo.GetMethod("ToUnity",Type.EmptyTypes) ?? throw new MissingMethodException("native_route_terrain_to_unity");
        var vectorType=toUnity.ReturnType;
        x=NativePlayerObservationSource.Bind(vectorType,"x");z=NativePlayerObservationSource.Bind(vectorType,"z");
        vector=vectorType.GetConstructor(new[]{typeof(float),typeof(float),typeof(float)}) ?? throw new MissingMethodException("native_route_terrain_vector");
        fromUnity=geo.GetConstructor(new[]{vectorType}) ?? throw new MissingMethodException("native_route_terrain_from_unity");
        getHeight=game.GetType("SeaPower.TerrainUtils",true)!.GetMethod("GetHeightAt",new[]{geo,typeof(bool),typeof(bool),typeof(bool)})
            ?? throw new MissingMethodException("native_route_terrain_height");
        terrainExists=game.GetType("SeaPower.TerrainManager",true)!.GetMethod("InstanceExists",BindingFlags.Public|BindingFlags.Static|BindingFlags.FlattenHierarchy,
            null,new[]{typeof(bool)},null) ?? throw new MissingMethodException("native_route_terrain_instance_exists");
    }

    // Do not let GetHeightAt's Singleton.Instance create a terrain manager for a query.
    public bool Available()=>(bool)terrainExists.Invoke(null,new object[]{false})!;
    public object? Position(object actor)=>position.Read(actor);

    private float Height(object point)
    {
        try {return (float)getHeight.Invoke(null,new[]{point,(object)false,false,false})!;}
        catch (TargetInvocationException ex) when (ex.InnerException is not OutOfMemoryException) {return float.NaN;}
    }

    // Sample the straight chord in the same native projection used by ship steering.
    // This is a rejection heuristic, not a clearance check. Large legs use coarser sampling.
    public GeoPoint? FirstLand(object? start, object end)
    {
        try {return SampleLeg(start,end);}
        catch (TargetInvocationException ex) when (ex.InnerException is not OutOfMemoryException) {return null;}
    }

    private GeoPoint? SampleLeg(object? start, object end)
    {
        if (start==null) return Land(Height(end)) ? source.Point(end) : null;
        var a=toUnity.Invoke(start,null);var b=toUnity.Invoke(end,null);
        float ax=(float)x.Read(a)!,az=(float)z.Read(a)!;
        double dx=(float)x.Read(b)!-(double)ax,dz=(float)z.Read(b)!-(double)az;
        double distance=Math.Sqrt(dx*dx+dz*dz);
        if (double.IsNaN(distance) || double.IsInfinity(distance) || distance==0)
            return Land(Height(end)) ? source.Point(end) : null;
        int intervals=(int)Math.Min(MaxIntervals,Math.Ceiling(distance/Step));
        var before=Height(start);
        if (Land(before)) return source.Point(start);
        object At(double fraction)=>fromUnity.Invoke(new[]{vector.Invoke(new object[]{(float)(ax+dx*fraction),0f,(float)(az+dz*fraction)})});
        for(int i=1;i<=intervals;i++)
        {
            double hi=(double)i/intervals;
            object hit=i==intervals ? end : At(hi);
            var sample=Height(hit);
            if (Land(sample))
            {
                if (Water(before))
                {
                    double lo=(double)(i-1)/intervals;
                    for(int refine=0;refine<6;refine++)
                    {
                        double mid=(lo+hi)/2;object test=At(mid);var height=Height(test);
                        if (Land(height)) {hi=mid;hit=test;}
                        else if (Water(height)) lo=mid;
                        else break;
                    }
                }
                return source.Point(hit);
            }
            before=sample;
        }
        return null;
    }

    private static bool Land(float height)=>height>0 && height<float.PositiveInfinity;
    // The native raw -10000 sentinel is not a confirmed water sample.
    private static bool Water(float height)=>height<0 && height>-10000f;
}
