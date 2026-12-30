'use client';
import { MapContainer, Marker, TileLayer, Polyline, Tooltip, useMap } from 'react-leaflet';
import { useEffect, useState } from 'react';
import { icon, type LatLngTuple } from 'leaflet';
import pin from 'leaflet/dist/images/marker-icon.png';
import retinaPin from 'leaflet/dist/images/marker-icon-2x.png';
import shadow from 'leaflet/dist/images/marker-shadow.png';
import 'leaflet/dist/leaflet.css';

// Leaflet's default relative image URLs break on the exported /onboard/ route.
const markerIcon = icon({
  iconUrl: pin.src, iconRetinaUrl: retinaPin.src, shadowUrl: shadow.src,
  iconSize: [25, 41], iconAnchor: [12, 41], tooltipAnchor: [16, -28], shadowSize: [41, 41],
});

import {label,type EventRecord as MapEvent} from '../lib/onboard-events';
function Follow({ position: [lat, lng] }: { position: LatLngTuple }) {
  const map = useMap();
  useEffect(() => { map.setView([lat, lng], map.getZoom(), { animate: false }); }, [map, lat, lng]);
  return null;
}
export default function OnboardMap({position,events=[]}:{position:LatLngTuple;events?:MapEvent[]}){
  const [trail,setTrail]=useState<LatLngTuple[]>([]);
  useEffect(()=>setTrail(old=>{const last=old.at(-1);if(last&&Math.abs(last[0]-position[0])<0.00001&&Math.abs(last[1]-position[1])<0.00001)return old;return [...old,position].slice(-200)}),[position]);
  return <MapContainer center={position} zoom={15} scrollWheelZoom={false} style={{height:190,width:'100%',borderRadius:8}}>
    <Follow position={position}/>
    <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/>
    <Marker icon={markerIcon} alt="Current device GPS" position={position}><Tooltip permanent>Current device GPS</Tooltip></Marker>
    {events.filter(e=>e.lat!==null&&e.lng!==null).map(e=><Marker key={e.id} icon={markerIcon} alt={label(e)} position={[e.lat!,e.lng!]}><Tooltip>{label(e)} · {e.confidence===null?'Unscored':Math.round(e.confidence*100)+'%'} · {new Date(e.time).toLocaleTimeString()}</Tooltip></Marker>)}
    {trail.length>1&&<Polyline positions={trail} pathOptions={{color:'#42c9e8',weight:3}}/>}
  </MapContainer>;
}
