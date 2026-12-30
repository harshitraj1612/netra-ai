# NETRA AI — Road and driver video intelligence

Next.js frontend, FastAPI/OpenCV backend, persistent SQLite job queue and history, local model volume. The public GitHub Pages site is only a static frontend; a backend is required for real upload/inference.

## Start on a computer with Docker Desktop / Docker Compose

```bash
git clone -b real-analysis https://github.com/harshitraj1612/netra-ai.git
cd netra-ai
docker compose up --build
```

Open http://localhost:3000. The stack runs with no weights; it explicitly shows Model not installed and can test upload, preview, processing, exports and history. After reviewing [MODEL_SETUP.md](MODEL_SETUP.md), enable the base detectors using:

```bash
docker compose exec backend python install_models.py --accept-yolo-license --face
```

Alternatively, explicitly accept the model terms first and start with `NETRA_INSTALL_MODELS=1 docker compose up --build` (macOS/Linux shell). Custom weights must be trained separately. The model and data volumes survive restarts; do not use `down -v` unless you intend to delete them.

## How to use

1. Choose New Analysis, drop one or more MP4/MOV/AVI/MKV videos up to 500 MiB each. Select Road or Driver, optional metadata and GPS. Browser-compatible originals preview immediately; fallback preview is a 20-second transcoded excerpt after upload. GPX needs exact video start date/time (UI local timezone converted to ISO UTC); CSV needs `seconds,lat,lon` columns, relative to video start.
2. Upload each or Upload queued videos. Click Netra Analysis for a validated upload or all ready items. A single persistent background worker analyses queued jobs; progress and stage are polled, cancellation is cooperative.
3. History contains the five newest analysis records. Older completed records move to a 24-hour undo window before permanent removal; active jobs are preserved. Select a completed job to play annotated MP4, seek from timeline/events, inspect model status, GPS map (only actual matched data), and download MP4/CSV/PDF.
4. Models lists locally present checkpoints; load errors are reported per completed analysis.

## Tests and scope

```bash
docker compose exec backend python -m unittest -v test_gps
python -m pip install requests
python backend/smoke.py
python backend/smoke.py --video /path/to/your/traffic.mp4 --expect-coco
```

Smoke script requires FFmpeg and validates API upload, invalid media rejection, queue, preview, annotated MP4, CSV and PDF, history and cancellation. The GitHub integration workflow also attempts a rights-cleared real traffic clip and checks history after restart. These are integration checks, not an accuracy benchmark. Check Actions for actual results. No validated accuracy numbers are claimed. See [model setup](MODEL_SETUP.md) for licences, required datasets, training and evaluation.

Current limitations: up to 5 sampled frames per second (all frames written; unsampled frames have no boxes), no tracking/deduplication across distinct objects of the same type, CPU inference may be slow, no audio in exported MP4, no physical pothole depth or road-length density calculation, unvalidated driver heuristics, no production authentication or multi-user isolation. This is a single-user local research prototype, not a certified safety system. No fabricated events or GPS.

The earlier simulated dashboard code remains in source history but is no longer rendered.

### Vehicle and location evidence
Enter a bus registration number and route before selecting videos; these defaults are copied into each new queue item and can be edited before upload. Manual GPS is one known video-timed point (not a route and not verified); it is associated only within the same five-second tolerance as a GPS file. A GPS file replaces the manual point. Registration, route, GPS source and recording start are persisted and included in the PDF and event CSV. The header shows live Indian Standard Time; it is separate from the recording time.

### One-command model repair (host)
After reviewing MODEL_SETUP.md, finish current jobs and run `bash scripts/update-netra.sh --accept-yolo-license --road-damage`. This checks container health, installs base models with fallback network paths and the optional experimental third-party ONNX model, then records actual local inference status. It never deletes volumes. Native ARM64 CI checks the Apple Silicon Linux container architecture separately from x86_64.

### Extended hazard model
After base model setup, rebuild and run `bash scripts/install-hazards.sh` for local experimental Grounding DINO hazard screening. See MODEL_SETUP.md for limitations and model terms. The installer uses a pinned upstream revision, verifies actual inference on both camera types, and does not remove the persistent data volume.

### Evidence control room
Overview, Events, GPS Map, Fleet, Driver Safety and Analytics use `/api/overview` and real saved analyses, not live tracking or mock data. Statistics use the latest 100 completed jobs, with a maximum of 500 recent event rows; filters and CSV exports operate on this disclosed subset. Fleet registration is operator supplied, not independently verified. Missing GPS remains unavailable. Existing upload, model, history and report workflows are unchanged.

### Live detection and profiling
Open **Live Detection**, choose a camera or local video, and Start detection. Playback is a native video element; a separate canvas draws motion-smoothed boxes and retains short misses. One WebSocket frame is outstanding at a time; stale frames are skipped rather than queued. The worker performs JPEG encoding on supported browsers; YOLO11n is cached in the backend and uses 320/416 px by default. The server selects CUDA or native MPS if actually available and otherwise CPU. Linux Docker on Apple Silicon does not expose MPS. Run 640 px reference then 320 or 416 px against the same source to measure comparable FPS, capture, encoding, inference, transport residual, drawing, and end-to-end capture-to-overlay latency. Export JSON from the panel. The old upload-only analysis did not have live metrics; the 640 reference is not a historical baseline. Live preview includes COCO objects plus the installed road-damage and Grounding DINO specialist lanes; the menu labels experimental prompt classes, and a trained `netra-custom.pt` remains optional. Full offline analysis remains available. Live preview does not save video or events. Up to four live connections share one inference slot; stop heavy background analyses for representative measurements.

Optional native Mac GPU: install Python 3.11, run `bash scripts/start-mps-live.sh` in one terminal, then in a second terminal run the displayed command to route only live WebSockets to host.docker.internal:8765. Native process binds loopback only; if Docker Desktop cannot reach it, revert to backend:8000. Verify the displayed device; MPS fallback may execute unsupported operations on CPU. This native path is optional and has not been tested on the user's Mac. The default Docker path is CPU. The CI live smoke test prints actual serial roundtrip timing for 640 and 320 on a real traffic clip, not browser playback FPS or Mac performance.

The live browser test measures real video playback and capture-to-overlay decisions at both reference and fast sizes. Results older than 500 ms or from before a seek are suppressed rather than painted onto unrelated frames. FPS is a callback-based estimate where the browser does not support requestVideoFrameCallback. The downloadable comparison uses whole-session average frame rates after model warmup.

## NETRA Fleet pilot
Run `bash scripts/start-fleet.sh` on the host. It generates private random administrator/database credentials in .env.fleet on first use and starts the opt-in PostgreSQL + Node.js overlay alongside the existing services. The terminal prints the administrator password; do not share it. Command Center requires an HTTP-only session cookie, and each enrolled vehicle gets a unique token (stored hashed in PostgreSQL). Paste that token into the Onboard Unit on an authorized camera device. Start a camera, explicitly enable live sharing and optionally device GPS and alert snapshots. Open the Command Center on another browser or device; select an online vehicle for direct WebRTC video and separate candidate metadata. Stop sharing to end feeds. The current pilot supports up to four direct peers per device/viewer and up to four active AI sessions per Python inference process (one inference at a time; busy frames are dropped). WebRTC direct connections may fail across restricted NATs; no TURN or SFU is included. Video isn't recorded by the application unless the onboard operator starts local recording; optional alert snapshots are stored in PostgreSQL. Existing offline analysis and SQLite history remain separate and unchanged. Login protects fleet APIs, not the legacy offline-analysis API; keep the entire deployment private on Tailscale. This is a prototype, not a hardened production service: no multi-user RBAC, device token revocation UI, alert retention or encryption-at-rest policy yet. Do not use sensitive footage without authorization. All candidate alerts are human-review items, not automated safety decisions. The browser CI uses a synthetic camera solely to verify actual WebRTC media flow; it does not establish model accuracy.

### Model comparison, training and GPU deployment
Review model licenses before running `bash scripts/install-small.sh --accept-yolo-license`. For a local benchmark copy an authorized clip into the existing data volume (e.g. `docker compose cp /path/clip.mp4 backend:/data/benchmark.mp4`) then run `docker compose exec -T backend python benchmark_fleet.py --video /data/benchmark.mp4 --output /data/fleet-benchmark.json` and copy the report back with `docker compose cp backend:/data/fleet-benchmark.json ./fleet-benchmark.json`. Use `--data /data/dataset/data.yaml` only with independently labeled held-out test footage. Report precision, recall, mAP50 and mAP50-95; use a separate validation split to select confidence and NMS thresholds, and do not tune on test. Label actual road hazards and negatives with bounding boxes using CVAT or Label Studio, split by bus/route/date rather than adjacent frames, export YOLO format, and follow MODEL_SETUP.md to train specialist checkpoints. COCO phone-object presence is not proof of use. Use the existing live performance report for capture-to-overlay timings. Nano/Small local benchmarks are still required before choosing a model.
On a Linux NVIDIA GPU host with a compatible driver and NVIDIA Container Toolkit, use `docker compose --env-file .env.fleet -f compose.yaml -f compose.fleet.yaml -f compose.cuda.yaml up -d --build --wait` to build CUDA 12.6 PyTorch and reserve a GPU; verify actual device in the live preview. This CUDA deployment option is not tested in CPU-only CI. The existing optional native Mac MPS process remains the alternative; Docker on macOS cannot access MPS. Use a GPU VM or dedicated host for FastAPI, Node, PostgreSQL and TURN/SFU if needed, not GitHub Pages/Vercel static export. Keep secrets server-side, TLS and access controls in place; a production deployment needs stronger isolation and security review.

### Bus and route coordination
Recorded Operations pages now offer bus-registration and route selectors. The `/api/overview?bus_id=...&route=...` endpoint filters jobs before computing summary totals, charts and the recent evidence window. Options come from existing job metadata (up to 2,000 distinct combinations); selecting a bus narrows route options. A new analysis carries selected metadata forward. GPS remains actual event-linked recorded coordinates, never invented. The original logo file remains in the repository; the sidebar and favicon use the new scalable cyan vector mark.

### Public bus tracker and cleanup administration
The public tracker is available at `/bus`. It accepts only authorized static GTFS and GTFS-Realtime feeds; empty or unavailable feeds produce an explicit no-data state. Configure `GTFS_STATIC_HOST_DIR` in `.env.fleet` to the host directory containing the authority's extracted `routes.txt`, `stops.txt`, `trips.txt`, and `stop_times.txt` files. Configure `GTFS_RT_VEHICLE_POSITIONS_URL`, `GTFS_RT_TRIP_UPDATES_URL`, and `GTFS_RT_ALERTS_URL` with official endpoints. Optional `GTFS_RT_API_KEY` stays in the server environment. The importer reloads static schedules at startup and hourly; realtime responses cache for 20 seconds. See [docs/bus-tracking.md](docs/bus-tracking.md) for feed and approval notes. No sample vehicle locations or schedules are bundled.

The authenticated Command Center links to `/admin/cleanup`. It requires an active administrator session plus password re-confirmation, exact category/date previews, typing `CONFIRM`, a 24-hour undo for server data, and an audit record. Browser Cache Storage clears on the current device and rebuilds as needed; it cannot be restored by the server-side undo.

### Clean live workspace and persistent overlay
Live Detection and Onboard Unit use the charcoal/teal palette, Inter (with local browser font fallback), desktop video-first split, mobile single-column layout, settings and diagnostics drawers. The browser retains each local track through low-confidence results (default acquisition 0.50, retention 0.30) and brief misses (400 ms from first accepted miss). Stable IDs use ByteTrack where available and IoU association; geometry/score are smoothed. Last valid boxes stay visible during ordinary inference gaps; stale overlays are suppressed after two seconds without a current result, and a seek, source change, or disconnect resets tracks. Each video frame request is serial, busy responses are dropped, sequence mismatches are ignored, and resizing only happens when the displayed video geometry changes. The Command Center uses the same track smoothing; remote overlays are approximate because video and metadata travel separately. Held boxes are not sent as fresh alert evidence. `node --test tests/live-tracks.test.mjs` tests deterministic moving and stationary traces: each of 30 updates includes 9 missing/low-score results grouped in 6 dropout episodes under the old 0.40 single-threshold rule, and the new overlay retains the object through all 6 episodes. These are scripted detection traces, not measured accuracy on footage. `python backend/ui_stability_smoke.py` exercises actual browser canvas drawing with scripted detections and desktop/mobile responsive layout; the existing integration workflow tests real YOLO inference/video playback. New measurements must be collected on the user's device before claiming real-world FPS or flicker rates.

### Complete pilot setup / repair
After reviewing MODEL_SETUP.md, run `bash scripts/setup-all.sh --accept-model-licenses`. It starts Docker Desktop on macOS if needed, starts the combined fleet and legacy Compose services, checks the existing model files by running inference, installs missing downloadable base/road/Grounding DINO and official YOLO11 Small weights, verifies Nano and Small live inference with ByteTrack, and checks both HTTP APIs. No persistent volumes are deleted. It does not install unvalidated specialist checkpoints or enable native GPU by default. The administrator credentials are in `.env.fleet`; read them privately on your own host. Reanalyze old footage to use newly installed models. Actual accuracy and device performance still need measured footage. The optional native GPU script now preserves the fleet Compose configuration when switching the live upstream.

### Independent live road hazards
Road camera Live Detection and Onboard Unit enable separate pothole/crack ONNX and extended Grounding DINO streams by default. Both have one outstanding frame per lane; road requests at most 4/s and extended at most 0.4/s. The original COCO stream remains independent and can use native MPS; hazard streams use Docker CPU. Settings can disable either before starting detection. The Objects filter includes all hazard labels. Separate timings and latest sampled counts are shown in the side panel; road boxes are suppressed past 750 ms from capture and extended past 1200 ms. Late results are explicitly labeled sampled, not drawn on unrelated frames or sent as fresh alerts. CPU resource contention can still reduce throughput; measure with the same footage and toggles. No model accuracy claim or guaranteed FPS. Specialist uploaded-video analysis remains unchanged. Fleet hazard alerts are candidates; independent hazard snapshots are not captured from a later video frame. No new weight download if existing models are installed.

### NETRA Onboard Unit
Open [http://localhost:3000/onboard/](http://localhost:3000/onboard/) after starting the existing Compose stack. Enter the actual bus ID and route, choose **Camera** or **Play local video**, then start detection in the preview. Camera access is requested only after pressing Camera. GPS starts only after **Enable GPS**. Traffic counts and the 60-second trend use current real detector results. Location-tagged road-defect, animal and garbage candidate events are stored in browser IndexedDB and remain available after reload; status updates and CSV export use that same record. Candidate duplicates merge by class, radius and time window; guest settings save in local storage. The GPS map follows only browser-reported coordinates and displays stored event pins.

The onboard page uses the repository's current Next.js/React app, FastAPI detector and Leaflet map setup. It does not introduce Vite, TensorFlow.js, Zustand, Recharts or a Google Maps key. Existing Leaflet/OpenStreetMap is used because there is no Google Maps key in this project. There is no server event-sync endpoint yet, so onboard events stay local and display as offline; no sync is claimed. Snapshot capture is disabled because this codebase has no verified face and number-plate redaction path. The currently installed road damage and prompt screening are experimental/model-dependent; trained garbage pile, overflowing bin, plastic litter and construction debris weights are not installed. Live map positions from other buses require the separately configured fleet service. Camera, GPS and an actual bus ID are needed to create mapped event records. Memory use and detector timing remain unavailable until the detector reports measurements.

CI runs an isolated COCO baseline and then `backend/live_hazard_browser.py` on the same real traffic clip with hazards disabled/enabled. It reports actual video FPS, COCO FPS, mean capture-to-overlay decision latency and separate real hazard sample FPS/inference times. The positive UI test uses scripted pothole/crack/waterlogging replies only to check wiring; real hazard detection recall requires independent labeled footage.

### Roadside garbage screening
Grounding DINO's road prompts include piles of roadside garbage, scattered litter, discarded waste heaps and overflowing roadside garbage. Results are explicitly labeled `possible garbage` (review required). They use existing sampled live and offline hazard lanes, live object filter, generic event/GPS/export pipeline and fleet alerts. No new checkpoint is needed; enable Extended hazard screening with the Road camera. Garbage bins alone are not a garbage event. Accuracy on actual litter footage has not been measured; small litter, darkness and motion blur can cause misses. The unit and scripted browser tests check class mapping/deduplication and UI wiring, not model accuracy.

## Phase 3 SOS

See [PHASE-3.md](PHASE-3.md) for SOS setup, validation, delivery semantics and operational limits. The fleet service owns emergency records; the public bus API never publishes them.

## Phase 4 Driver Watch

See [PHASE-4.md](PHASE-4.md) for the separate driver camera, on-device MediaPipe face cues, alarm thresholds, privacy behavior, setup, and test coverage. Driver Watch keeps the road view independent and reports **Not monitoring** if it cannot see a face. Its threshold rules have only synthetic tests and have not been validated on bus footage; it is not a certified safety system.
