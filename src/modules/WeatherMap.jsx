// src/modules/WeatherMap.jsx
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  Button,
  ButtonGroup,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Grid,
  Stack,
  Tab,
  Tabs,
  Typography,
} from "@mui/material";
import {
  GeoJSON,
  MapContainer,
  TileLayer,
  WMSTileLayer,
  useMap,
  useMapEvents,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import MomsHouse from "./MomsHouse";

const RADAR_REFRESH_MS = 120_000; // Every 2 minutes
const ALERT_REFRESH_MS = 60_000; // Every 60 seconds (catches early cancellations)
const NORMAL_HEALTH_POLL_MS = 1_800_000; // 30 minutes when quiet
const SEVERE_HEALTH_POLL_MS = 180_000; // 3 minutes during nearby severe alerts
const STALE_THRESHOLD_MS = 25 * 60_000; // Mark radar stale if scan > 25 min old
const HEALTH_TIMEOUT_MS = 7_000;

// Exact coordinates for Mom's house (used for weather text/chart)
const MOMS_LAT = 34.222;
const MOMS_LON = -85.848;

// Map center shifted 10 km west of Mom's house
// 10 km / (111.32 km * cos(34.222°)) ≈ 0.108648° west
const MAP_CENTER_LAT = MOMS_LAT;
const MAP_CENTER_LON = Number((MOMS_LON - 0.108648).toFixed(6)); // -85.956648
const DEFAULT_ZOOM = 11;

const ALERT_STATES = [
  { code: "AL", label: "Alabama" },
  { code: "GA", label: "Georgia" },
  { code: "TN", label: "Tennessee" },
];

const VELOCITY_SITES = [
  { code: "KHTX", label: "Hytop (KHTX)" },
  { code: "KBMX", label: "Birmingham (KBMX)" },
  { code: "KFFC", label: "Peachtree City (KFFC)" },
];

const DARK_MAP_BOX_SX = {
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
};

function getAlertPriority(eventName = "") {
  const ev = eventName.toLowerCase();
  if (ev.includes("tornado warning")) return 1;
  if (ev.includes("severe thunderstorm warning")) return 2;
  if (ev.includes("tornado watch")) return 3;
  if (ev.includes("severe thunderstorm watch")) return 4;
  if (ev.includes("flash flood warning")) return 5;
  if (ev.includes("flood warning")) return 6;
  return 7;
}

function getAlertChipColor(eventName = "") {
  const ev = eventName.toLowerCase();
  if (ev.includes("tornado warning")) return "error";
  if (ev.includes("severe thunderstorm warning") || ev.includes("watch")) {
    return "warning";
  }
  if (ev.includes("flood")) return "info";
  return "default";
}

function getAlertStyle(feature) {
  const eventName = (feature?.properties?.event || "").toLowerCase();

  if (eventName.includes("tornado warning")) {
    return {
      color: "#ff1744",
      weight: 2.5,
      fillColor: "#ff1744",
      fillOpacity: 0.28,
    };
  }
  if (eventName.includes("severe thunderstorm warning")) {
    return {
      color: "#ff9100",
      weight: 2,
      fillColor: "#ff9100",
      fillOpacity: 0.22,
    };
  }
  if (
    eventName.includes("flash flood warning") ||
    eventName.includes("flood warning")
  ) {
    return {
      color: "#00e676",
      weight: 2,
      fillColor: "#00e676",
      fillOpacity: 0.22,
    };
  }
  if (eventName.includes("flood")) {
    return {
      color: "#00b0ff",
      weight: 1.5,
      fillColor: "#00b0ff",
      fillOpacity: 0.16,
    };
  }
  if (eventName.includes("watch")) {
    return {
      color: "#ffd600",
      weight: 1.5,
      dashArray: "5 4",
      fillColor: "#ffd600",
      fillOpacity: 0.12,
    };
  }

  return {
    color: "#29b6f6",
    weight: 1.5,
    fillColor: "#29b6f6",
    fillOpacity: 0.14,
  };
}

function featureMatchesState(feature, stateCode) {
  const props = feature?.properties || {};
  const ugcList = props?.geocode?.UGC;
  if (Array.isArray(ugcList) && ugcList.length > 0) {
    return ugcList.some((code) => String(code).startsWith(stateCode));
  }

  const areaDesc = props.areaDesc || "";
  const stateRegex = new RegExp(`\\b${stateCode}\\b`);
  return stateRegex.test(areaDesc);
}

function isNearMomsHouse(feature, radiusDeg = 0.6) {
  const geom = feature?.geometry;
  if (!geom?.coordinates) return false;

  const rings =
    geom.type === "Polygon"
      ? geom.coordinates
      : geom.type === "MultiPolygon"
        ? geom.coordinates.flat()
        : [];

  return rings.some((ring) =>
    ring.some(
      ([lon, lat]) =>
        Math.abs(lat - MOMS_LAT) <= radiusDeg &&
        Math.abs(lon - MOMS_LON) <= radiusDeg
    )
  );
}

async function checkSingleSiteHealth(siteCode) {
  const siteLower = siteCode.toLowerCase();
  const layerName = `${siteLower}_sr_bvel`;
  const url = `https://opengeo.ncep.noaa.gov/geoserver/${siteLower}/ows?service=wms&version=1.3.0&request=GetCapabilities`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) return "down";

    const xmlText = await res.text();
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    if (doc.querySelector("parsererror")) return "down";

    const layers = Array.from(doc.querySelectorAll("Layer"));
    const targetLayer = layers.find(
      (node) =>
        node.querySelector(":scope > Name")?.textContent?.trim() === layerName
    );
    if (!targetLayer) return "down";

    const timeDim = targetLayer.querySelector('Dimension[name="time"]');
    const defaultTime = timeDim?.getAttribute("default");
    if (defaultTime) {
      const parsedMs = Date.parse(defaultTime);
      if (!Number.isNaN(parsedMs) && Date.now() - parsedMs > STALE_THRESHOLD_MS) {
        return "stale";
      }
    }

    return "ok";
  } catch {
    return "down";
  } finally {
    clearTimeout(timer);
  }
}

function SyncedMapController({ mapId, view, onViewChange, syncSourceRef }) {
  const map = useMap();

  const emitView = () => {
    if (syncSourceRef.current && syncSourceRef.current !== mapId) {
      return;
    }

    const nextCenter = map.getCenter();
    const nextZoom = map.getZoom();
    const latDiff = Math.abs(nextCenter.lat - view.center[0]);
    const lngDiff = Math.abs(nextCenter.lng - view.center[1]);

    if (latDiff > 1e-6 || lngDiff > 1e-6 || nextZoom !== view.zoom) {
      syncSourceRef.current = mapId;
      onViewChange({
        center: [nextCenter.lat, nextCenter.lng],
        zoom: nextZoom,
      });
      requestAnimationFrame(() => {
        if (syncSourceRef.current === mapId) {
          syncSourceRef.current = null;
        }
      });
    }
  };

  useMapEvents({
    move: emitView,
    zoom: emitView,
    moveend: emitView,
  });

  useEffect(() => {
    const currentCenter = map.getCenter();
    const currentZoom = map.getZoom();
    const latDiff = Math.abs(currentCenter.lat - view.center[0]);
    const lngDiff = Math.abs(currentCenter.lng - view.center[1]);

    if (latDiff > 1e-6 || lngDiff > 1e-6 || currentZoom !== view.zoom) {
      map.setView(view.center, view.zoom, { animate: false });
    }
  }, [map, view.center, view.zoom]);

  return null;
}

function RadarMap({
  mapId,
  title,
  wmsUrl,
  layerName,
  attribution,
  view,
  onViewChange,
  syncSourceRef,
  refreshTick,
  alertsGeoJson,
}) {
  const geoJsonKey = useMemo(() => {
    if (!alertsGeoJson?.features?.length) return "no-alerts";
    return alertsGeoJson.features
      .map((f, idx) => f.id || f.properties?.id || idx)
      .join("|");
  }, [alertsGeoJson]);

  return (
    <Box sx={{ width: "100%" }}>
      <Typography
        variant="subtitle1"
        component="p"
        sx={{ mb: 1, fontWeight: 600 }}
      >
        {title}
      </Typography>
      <Box sx={DARK_MAP_BOX_SX}>
        <MapContainer
          center={view.center}
          zoom={view.zoom}
          scrollWheelZoom={false}
          style={{ width: "100%", height: "100%" }}
        >
          <SyncedMapController
            mapId={mapId}
            view={view}
            onViewChange={onViewChange}
            syncSourceRef={syncSourceRef}
          />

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

          {alertsGeoJson?.features?.length > 0 && (
            <GeoJSON
              key={geoJsonKey}
              data={alertsGeoJson}
              style={getAlertStyle}
              interactive={false}
            />
          )}
        </MapContainer>
      </Box>
    </Box>
  );
}

export default function WeatherMap({
  lat = MAP_CENTER_LAT,
  lon = MAP_CENTER_LON,
  zoom = DEFAULT_ZOOM,
  defaultVelocitySite = "KHTX",
}) {
  const [refreshTick, setRefreshTick] = useState(0);
  const [velocitySite, setVelocitySite] = useState(defaultVelocitySite);
  const [alertsDialogOpen, setAlertsDialogOpen] = useState(false);
  const [selectedStateTab, setSelectedStateTab] = useState("AL");
  const [siteHealth, setSiteHealth] = useState({
    KHTX: "ok",
    KBMX: "ok",
    KFFC: "ok",
  });
  const [alertsGeoJson, setAlertsGeoJson] = useState({
    type: "FeatureCollection",
    features: [],
  });
  const [view, setView] = useState({
    center: [Number(lat), Number(lon)],
    zoom: Number(zoom),
  });
  const syncSourceRef = useRef(null);
  const siteLower = velocitySite.toLowerCase();

  useEffect(() => {
    setView({
      center: [Number(lat), Number(lon)],
      zoom: Number(zoom),
    });
  }, [lat, lon, zoom]);

  useEffect(() => {
    const id = setInterval(() => {
      setRefreshTick((tick) => tick + 1);
    }, RADAR_REFRESH_MS);

    return () => clearInterval(id);
  }, []);

  // Poll active NWS polygons across AL, GA, and TN every 60s
  useEffect(() => {
    let active = true;

    const loadAlerts = async () => {
      try {
        const res = await fetch(
          "https://api.weather.gov/alerts/active?area=AL,GA,TN",
          {
            headers: {
              Accept: "application/geo+json",
            },
          }
        );
        if (!res.ok) return;

        const data = await res.json();
        const polygonFeatures = (data?.features || []).filter((f) => {
          const geomType = f?.geometry?.type;
          return geomType === "Polygon" || geomType === "MultiPolygon";
        });

        if (active) {
          setAlertsGeoJson({
            type: "FeatureCollection",
            features: polygonFeatures,
          });
        }
      } catch {
        // Keep last valid alert polygons if network blips
      }
    };

    loadAlerts();
    const id = setInterval(loadAlerts, ALERT_REFRESH_MS);

    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);

  const alertsByState = useMemo(() => {
    const sortFeatures = (list) =>
      [...list].sort((a, b) => {
        const aNear = isNearMomsHouse(a) ? 0 : 1;
        const bNear = isNearMomsHouse(b) ? 0 : 1;
        if (aNear !== bNear) return aNear - bNear;

        return (
          getAlertPriority(a?.properties?.event) -
          getAlertPriority(b?.properties?.event)
        );
      });

    return {
      AL: sortFeatures(
        alertsGeoJson.features.filter((f) => featureMatchesState(f, "AL"))
      ),
      GA: sortFeatures(
        alertsGeoJson.features.filter((f) => featureMatchesState(f, "GA"))
      ),
      TN: sortFeatures(
        alertsGeoJson.features.filter((f) => featureMatchesState(f, "TN"))
      ),
    };
  }, [alertsGeoJson]);

  const hasNearbySevereAlerts = useMemo(() => {
    return alertsGeoJson.features.some((f) => {
      const ev = (f?.properties?.event || "").toLowerCase();
      const isConvective =
        ev.includes("tornado") ||
        ev.includes("severe thunderstorm") ||
        ev.includes("watch");
      return isConvective && isNearMomsHouse(f);
    });
  }, [alertsGeoJson]);

  const pollAllSites = useCallback(async () => {
    const entries = await Promise.all(
      VELOCITY_SITES.map(async (s) => [s.code, await checkSingleSiteHealth(s.code)])
    );
    setSiteHealth(Object.fromEntries(entries));
  }, []);

  // Adaptive health polling: every 3 min when severe alerts are nearby, every 30 min otherwise
  useEffect(() => {
    pollAllSites();
    const intervalMs = hasNearbySevereAlerts
      ? SEVERE_HEALTH_POLL_MS
      : NORMAL_HEALTH_POLL_MS;
    const id = setInterval(pollAllSites, intervalMs);

    return () => clearInterval(id);
  }, [hasNearbySevereAlerts, pollAllSites]);

  const handleOpenAlertsDialog = () => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    const firstActiveState =
      ALERT_STATES.find((s) => alertsByState[s.code].length > 0)?.code || "AL";
    setSelectedStateTab(firstActiveState);
    setAlertsDialogOpen(true);
  };

  const handleResetView = () => {
    syncSourceRef.current = null;
    setView({
      center: [MAP_CENTER_LAT, MAP_CENTER_LON],
      zoom: DEFAULT_ZOOM,
    });
  };

  const alertCount = alertsGeoJson.features.length;
  const activeTabAlerts = alertsByState[selectedStateTab] || [];

  return (
    <>
      <Grid container spacing={2}>
        <MomsHouse lat={MOMS_LAT} lon={MOMS_LON} />

        <Grid size={{ xs: 12, md: 6 }}>
          <Stack spacing={1.5}>
            <RadarMap
              mapId="reflectivity"
              title="NEXRAD Composite Reflectivity (MRMS CREF)"
              wmsUrl="https://opengeo.ncep.noaa.gov/geoserver/conus/ows"
              layerName="conus_cref_qcd"
              attribution="MRMS Composite via NOAA OpenGeo"
              view={view}
              onViewChange={setView}
              syncSourceRef={syncSourceRef}
              refreshTick={refreshTick}
              alertsGeoJson={alertsGeoJson}
            />

            <Stack
              direction="row"
              gap={1}
              alignItems="center"
              justifyContent="space-between"
              flexWrap="wrap"
            >
              <Button
                size="small"
                variant={hasNearbySevereAlerts ? "contained" : "outlined"}
                color={hasNearbySevereAlerts ? "error" : "primary"}
                disabled={alertCount === 0}
                onClick={handleOpenAlertsDialog}
              >
                {alertCount === 0
                  ? "0 Active Alerts (AL / GA / TN)"
                  : `${alertCount} Active Alert${alertCount === 1 ? "" : "s"} (AL / GA / TN) — Read`}
              </Button>
            </Stack>
          </Stack>
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <Stack spacing={1.5}>
            <RadarMap
              mapId="velocity"
              title={`Base Velocity (${velocitySite} SR_BVEL)`}
              wmsUrl={`https://opengeo.ncep.noaa.gov/geoserver/${siteLower}/ows`}
              layerName={`${siteLower}_sr_bvel`}
              attribution={`NWS ${velocitySite} via NOAA OpenGeo`}
              view={view}
              onViewChange={setView}
              syncSourceRef={syncSourceRef}
              refreshTick={refreshTick}
            />

            <Stack
              direction="row"
              gap={1}
              alignItems="center"
              justifyContent="space-between"
              flexWrap="wrap"
            >
              <ButtonGroup size="small" variant="outlined">
                {VELOCITY_SITES.map((site) => {
                  const status = siteHealth[site.code];
                  const isUnhealthy = status === "down" || status === "stale";
                  const isSelected = velocitySite === site.code;

                  return (
                    <Button
                      key={site.code}
                      color={isUnhealthy ? "error" : "primary"}
                      variant={
                        isUnhealthy || isSelected ? "contained" : "outlined"
                      }
                      onClick={() => setVelocitySite(site.code)}
                    >
                      {site.label}
                    </Button>
                  );
                })}
              </ButtonGroup>

              <Button size="small" variant="outlined" onClick={handleResetView}>
                Reset to Southern Dekalb
              </Button>
            </Stack>
          </Stack>
        </Grid>
      </Grid>

      <Dialog
        open={alertsDialogOpen}
        onClose={() => setAlertsDialogOpen(false)}
        maxWidth="md"
        fullWidth
        scroll="paper"
      >
        <DialogTitle sx={{ pb: 0 }}>
          Active NWS Alerts ({alertCount})
          <Tabs
            value={selectedStateTab}
            onChange={(_, newValue) => setSelectedStateTab(newValue)}
            sx={{ mt: 1 }}
          >
            {ALERT_STATES.map((st) => (
              <Tab
                key={st.code}
                value={st.code}
                label={`${st.label} (${alertsByState[st.code].length})`}
              />
            ))}
          </Tabs>
        </DialogTitle>

        <DialogContent dividers>
          {activeTabAlerts.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              No active polygon alerts for{" "}
              {ALERT_STATES.find((s) => s.code === selectedStateTab)?.label}.
            </Typography>
          ) : (
            <Stack spacing={2.5}>
              {activeTabAlerts.map((feature, idx) => {
                const props = feature.properties || {};
                const nearMom = isNearMomsHouse(feature);

                return (
                  <Box key={feature.id || props.id || idx}>
                    <Stack
                      direction="row"
                      spacing={1}
                      alignItems="center"
                      flexWrap="wrap"
                      sx={{ mb: 0.75 }}
                    >
                      <Chip
                        size="small"
                        label={props.event || "Weather Alert"}
                        color={getAlertChipColor(props.event)}
                      />
                      {nearMom && (
                        <Chip
                          size="small"
                          label="Near Collinsville"
                          color="error"
                          variant="outlined"
                        />
                      )}
                      {props.senderName && (
                        <Typography variant="caption" color="text.secondary">
                          {props.senderName}
                        </Typography>
                      )}
                    </Stack>

                    {props.headline && (
                      <Typography
                        variant="subtitle2"
                        sx={{ fontWeight: 600, mb: 0.5 }}
                      >
                        {props.headline}
                      </Typography>
                    )}

                    {props.areaDesc && (
                      <Typography
                        variant="body2"
                        color="text.secondary"
                        sx={{ mb: 1 }}
                      >
                        <strong>Areas:</strong> {props.areaDesc}
                      </Typography>
                    )}

                    {props.description && (
                      <Typography
                        variant="body2"
                        component="pre"
                        sx={{
                          whiteSpace: "pre-wrap",
                          fontFamily: "inherit",
                          m: 0,
                        }}
                      >
                        {props.description.trim()}
                      </Typography>
                    )}

                    {idx < activeTabAlerts.length - 1 && (
                      <Divider sx={{ mt: 2 }} />
                    )}
                  </Box>
                );
              })}
            </Stack>
          )}
        </DialogContent>

        <DialogActions>
          <Button onClick={() => setAlertsDialogOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}