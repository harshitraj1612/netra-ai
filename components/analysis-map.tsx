'use client';
import {MapContainer,TileLayer,CircleMarker,Popup,useMap} from 'react-leaflet';
import {useEffect} from 'react';
import type {LatLngTuple} from 'leaflet';
type Point={lat:number;lon:number;type:string;time:number};
function Fit({points}:{points:Point[]}){
 const map=useMap();
 useEffect(()=>{const coords=points.map(p=>[p.lat,p.lon] as LatLngTuple);if(coords.length===1)map.setView(coords[0],15);else if(coords.length>1)map.fitBounds(coords,{padding:[20,20],maxZoom:15});},[map,points]);
 return null;
}
export default function AnalysisMap({points}:{points:Point[]}){
 if(!points.length)return <p>Location not available</p>;
 return <MapContainer center={[points[0].lat,points[0].lon]} zoom={14} style={{height:320,width:'100%'}} scrollWheelZoom={false}>
 <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/>
 <Fit points={points}/>{points.map((p,i)=><CircleMarker key={i} center={[p.lat,p.lon]} radius={7} pathOptions={{color:'#2DD4BF',fillOpacity:.9}}><Popup>{p.type} · {p.time.toFixed(1)}s<br/>Latitude {p.lat.toFixed(6)}, Longitude {p.lon.toFixed(6)}</Popup></CircleMarker>)}
 </MapContainer>
}
