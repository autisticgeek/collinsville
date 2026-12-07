// src/modules/AlabamaCams.jsx
import { useState } from "react";
import {
  Box,
  Checkbox,
  FormControlLabel,
  FormGroup,
  Grid,
  Stack,
  Typography,
} from "@mui/material";
import VideoPlayer from "../components/VideoPlayer";


const CAMS = [
  {
    id: "gadsden",
    name: "Gadsden Hazcam",
    place: "Gadsden",
    state: "AL",
    src: "https://video.hazcams.com/gadsden-al-us-002/index.m3u8",
  },
  {
    id: "albertville",
    name: "Albertville Hazcam",
    place: "Albertville",
    state: "AL",
    src: "https://video.hazcams.com/albertville-al-us-001/index.m3u8",
  },
  {
    id: "noccalula_falls",
    name: "Noccalula Falls",
    place: "Gadsden",
    state: "AL",
    src: "https://video.hazcams.com/gadsden-al-us-001/main_stream.m3u8",
  },
  {
    id: "fort_payne",
    name: "Fort Payne Hazcam",
    place: "Fort Payne",
    state: "AL",
    src: "https://video.hazcams.com/fort-payne-al-us-001/main_stream.m3u8",
  },
];

export default function AlabamaCams() {
  const [selectedIds, setSelectedIds] = useState([CAMS[2].id]);

  const toggleCam = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const activeCams = CAMS.filter((cam) => selectedIds.includes(cam.id));
  const gridSize =
    activeCams.length === 1 ? { xs: 12 } : { xs: 12, md: 6 };

  return (
    <Grid container spacing={2}>
   

      <Grid size={{ xs: 12 }}>
        <Stack spacing={2}>
          <Box
            component="fieldset"
            sx={{
              border: "1px solid",
              borderColor: "divider",
              borderRadius: 2,
              px: 2,
              py: 1,
            }}
          >
            <Typography component="legend" variant="subtitle2" sx={{ px: 0.5 }}>
              Active Cameras ({activeCams.length} selected)
            </Typography>
            <FormGroup row sx={{ gap: 2 }}>
              {CAMS.map((cam) => (
                <FormControlLabel
                  key={cam.id}
                  control={
                    <Checkbox
                      checked={selectedIds.includes(cam.id)}
                      onChange={() => toggleCam(cam.id)}
                    />
                  }
                  label={cam.name}
                />
              ))}
            </FormGroup>
          </Box>

          {activeCams.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              No cameras enabled. Check a camera above to start streaming.
            </Typography>
          ) : (
            <Grid container spacing={2}>
              {activeCams.map((cam) => (
                <Grid key={cam.id} size={gridSize}>
                  <VideoPlayer
                    id={cam.id}
                    src={cam.src}
                    name={cam.name}
                    place={cam.place}
                    state={cam.state}
                    style={{ width: "100%", borderRadius: "8px" }}
                  />
                </Grid>
              ))}
            </Grid>
          )}
        </Stack>
      </Grid>
    </Grid>
  );
}