const radians=Math.PI/180;

/** Great-circle distance and course from the first fix. Inputs are in radians. */
export function groundDisplacement(a:{lat:number;lon:number},b:{lat:number;lon:number}){
  const dLon=b.lon-a.lon,dLat=b.lat-a.lat;
  const h=Math.sin(dLat/2)**2+Math.cos(a.lat)*Math.cos(b.lat)*Math.sin(dLon/2)**2;
  const distance=2*3440.065*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));
  const deg=Math.atan2(Math.sin(dLon)*Math.cos(b.lat),Math.cos(a.lat)*Math.sin(b.lat)-Math.sin(a.lat)*Math.cos(b.lat)*Math.cos(dLon))/radians;
  return {distance,course:(Math.round(deg)+360)%360};
}
