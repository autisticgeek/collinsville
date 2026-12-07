import { useEffect, useState } from "react";
import { Box, Grid, Typography } from "@mui/material";
import { MapContainer, TileLayer, WMSTileLayer } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import MomsHouse from "./MomsHouse";

const REFRESH_INTERVAL_MS = 120_000; // Every 2 minutes

function RadarMap({ title, layers, center, zoom, refreshTick }) {
  return (
    <Box sx={{ width: "100%" }}>
      <Typography variant="subtitle1" sx={{ mb: 1, fontWeight: 600 }}>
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
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          />

          <WMSTileLayer
            key={`${layers}-${refreshTick}`}
            url="https://mesonet.agron.iastate.edu/cgi-bin/wms/nexrad/n0q.cgi"
            layers={layers}
            format="image/png"
            transparent={true}
            opacity={0.75}
            attribution="NEXRAD via IEM WMS"
          />
        </MapContainer>
      </Box>
    </Box>
  );
}

export default function WeatherMap({
  lat = 34.222,
  lon = -85.9493,
  zoom = 11,
}) {
  const [refreshTick, setRefreshTick] = useState(0);
  const center = [Number(lat), Number(lon)];

  useEffect(() => {
    const id = setInterval(() => {
      setRefreshTick((tick) => tick + 1);
    }, REFRESH_INTERVAL_MS);

    return () => clearInterval(id);
  }, []);

  return (
    <Grid container spacing={2}>
      <Grid size={{ xs: 12, md: 6 }}>
        <RadarMap
          title="Base Reflectivity (N0Q)"
          layers="nexrad-n0q-wmst"
          center={center}
          zoom={zoom}
          refreshTick={refreshTick}
        />
      </Grid>
      <Grid size={{ xs: 12, md: 6 }}>
        <RadarMap
          title="Base Reflectivity — Secondary View"
          layers="nexrad-n0q-wmst"
          center={center}
          zoom={zoom}
          refreshTick={refreshTick}
        />
      </Grid>

      <MomsHouse lat="34.222" lon="-85.848" />
    </Grid>
  );
}