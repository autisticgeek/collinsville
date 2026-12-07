// src/modules/WeatherMap.jsx
import { useEffect, useState } from "react";
import { Box, Grid, Typography } from "@mui/material";
import { MapContainer, TileLayer, WMSTileLayer, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import MomsHouse from "./MomsHouse";

const REFRESH_INTERVAL_MS = 120_000; // Every 2 minutes

// Exact coordinates for Mom's house (used for weather text/chart)
const MOMS_LAT = 34.222;
const MOMS_LON = -85.848;

// Map center shifted 10 km west of Mom's house
// 10 km / (111.32 km * cos(34.222°)) ≈ 0.108648° west
const MAP_CENTER_LAT = MOMS_LAT;
const MAP_CENTER_LON = Number((MOMS_LON - 0.108648).toFixed(6)); // -85.956648

function SyncMapView({ center, zoom }) {
  const map = useMap();

  useEffect(() => {
    map.setView(center, zoom);
  }, [map, center, zoom]);

  return null;
}

function RadarMap({ title, wmsUrl, layerName, attribution, center, zoom, refreshTick }) {
  return (
    <Box sx={{ width: "100%" }}>
      <Typography
        variant="subtitle1"
        component="p"
        sx={{ mb: 1, fontWeight: 600 }}
      >
        {title}
      </Typography>
      <Box
        sx={{
          width: "100%",
          height: { xs: 420, md: 540 },
          borderRadius: 2,
          overflow: "hidden",
          border: "1px solid",
          borderColor: "divider",
          // Darkens standard OSM tiles without needing a CARTO API key
          "& .leaflet-tile-pane .leaflet-layer:first-of-type": {
            filter:
              "invert(100%) hue-rotate(180deg) brightness(92%) contrast(95%)",
          },
        }}
      >
        <MapContainer
          center={center}
          zoom={zoom}
          scrollWheelZoom={false}
          style={{ width: "100%", height: "100%" }}
        >
          <SyncMapView center={center} zoom={zoom} />

          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          />

          <WMSTileLayer
            key={`${layerName}-${refreshTick}`}
            url={wmsUrl}
            layers={layerName}
            format="image/png"
            transparent={true}
            opacity={0.75}
            attribution={attribution}
            eventHandlers={{
              tileerror: (err) => {
                console.warn(`WMS tile error (${layerName}):`, err?.error || err);
              },
            }}
          />
        </MapContainer>
      </Box>
    </Box>
  );
}

export default function WeatherMap({
  lat = MAP_CENTER_LAT,
  lon = MAP_CENTER_LON,
  zoom = 11,
  velocitySite = "KHTX",
}) {
  const [refreshTick, setRefreshTick] = useState(0);
  const center = [Number(lat), Number(lon)];
  const siteLower = velocitySite.toLowerCase();

  useEffect(() => {
    const id = setInterval(() => {
      setRefreshTick((tick) => tick + 1);
    }, REFRESH_INTERVAL_MS);

    return () => clearInterval(id);
  }, []);

  return (
    <Grid container spacing={2}>
      <MomsHouse lat={MOMS_LAT} lon={MOMS_LON} />

      <Grid size={{ xs: 12, md: 6 }}>
        <RadarMap
          title="NEXRAD Composite Reflectivity (MRMS CREF)"
          wmsUrl="https://opengeo.ncep.noaa.gov/geoserver/conus/ows"
          layerName="conus_cref_qcd"
          attribution="MRMS Composite via NOAA OpenGeo"
          center={center}
          zoom={zoom}
          refreshTick={refreshTick}
        />
      </Grid>

      <Grid size={{ xs: 12, md: 6 }}>
        <RadarMap
          title={`Base Velocity (${velocitySite} SR_BVEL)`}
          wmsUrl={`https://opengeo.ncep.noaa.gov/geoserver/${siteLower}/ows`}
          layerName={`${siteLower}_sr_bvel`}
          attribution={`NWS ${velocitySite.toUpperCase()} via NOAA OpenGeo`}
          center={center}
          zoom={zoom}
          refreshTick={refreshTick}
        />
      </Grid>
    </Grid>
  );
}