/**
 * WGS84 -> UTM 50N (EPSG:32650) -> local Three.js coordinates.
 * Source GeoJSON is retained in WGS84 and must never be overwritten.
 * Three.js convention: X=east, Y=height, Z=-north; horizontal unit is metre.
 */
const A=6378137,F=1/298.257223563,K0=.9996,E2=F*(2-F),EP2=E2/(1-E2),DEG=Math.PI/180;
export const DEFAULT_ORIGIN=Object.freeze({longitude:115.755,latitude:28.61});
function meridionalArc(p){const e4=E2*E2,e6=e4*E2;return A*((1-E2/4-3*e4/64-5*e6/256)*p-(3*E2/8+3*e4/32+45*e6/1024)*Math.sin(2*p)+(15*e4/256+45*e6/1024)*Math.sin(4*p)-(35*e6/3072)*Math.sin(6*p));}
export function wgs84ToUtm50([longitude,latitude]){
 const lon=longitude*DEG,lat=latitude*DEG,lon0=117*DEG,s=Math.sin(lat),c0=Math.cos(lat),t0=Math.tan(lat),n=A/Math.sqrt(1-E2*s*s),t=t0*t0,c=EP2*c0*c0,aa=c0*(lon-lon0),m=meridionalArc(lat);
 return [500000+K0*n*(aa+(1-t+c)*aa**3/6+(5-18*t+t*t+72*c-58*EP2)*aa**5/120),K0*(m+n*t0*(aa**2/2+(5-t+9*c+4*c*c)*aa**4/24+(61-58*t+t*t+600*c-330*EP2)*aa**6/720))];
}
export function wgs84ToLocal(point,origin=DEFAULT_ORIGIN){
 const [e,n]=wgs84ToUtm50(point),[oe,on]=wgs84ToUtm50([origin.longitude,origin.latitude]);return [e-oe,-(n-on)];
}
function mapCoordinates(v,fn){if(!Array.isArray(v))return v;if(v.length>=2&&typeof v[0]==="number"&&typeof v[1]==="number")return fn(v);return v.map(x=>mapCoordinates(x,fn));}
export function projectFeatureCollection(fc,origin=DEFAULT_ORIGIN){
 if(fc?.type!=="FeatureCollection"||!Array.isArray(fc.features))throw new TypeError("Expected a GeoJSON FeatureCollection");
 return {...fc,features:fc.features.map(f=>({...f,geometry:f.geometry?{...f.geometry,coordinates:mapCoordinates(f.geometry.coordinates,p=>wgs84ToLocal(p,origin))}:null}))};
}
