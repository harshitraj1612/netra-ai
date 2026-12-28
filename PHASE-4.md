# Phase 4 — Driver Watch

## Start and use

Open `/onboard/`, choose **Driver** in **Camera role**, and allow camera access. NETRA opens a separate driver preview; it does not change or stop the road camera. On devices that cannot provide two simultaneous camera streams, the driver card says the camera is busy and leaves the road feed alone. Choose a second camera or a separate device if available.

Open **Monitoring settings**, enable blink/yawn analysis, head angle analysis, or both, then confirm the bus is stopped and the driver's eyes are open. Click **Start monitoring**. Both MediaPipe output modes start disabled. The UI only reports **Awake** after it has seen a face through the full ten-second calibration.

The MediaPipe Tasks runtime and Face Landmarker model are included under `public/mediapipe/` and run in a browser worker. The model does not need to be downloaded when the dashboard is used. Runtime assets are copied from the pinned npm package at `predev` and `prebuild`.

## Detection behavior

- Both eye blink blendshapes at 0.80 or higher for at least 1.5 seconds trigger a repeating critical alarm.
- Eyes closed for more than 15 percent of the rolling minute triggers a drowsy caution.
- Three mouth openings at or above 0.65, each sustained for at least 0.8 seconds, in five minutes trigger a drowsy caution. The hold duration avoids counting brief speech-like openings as yawns.
- Head pitch at least 20 degrees below its ten-second calibrated baseline for 1.5 seconds triggers an alarm.
- Alarms stay latched through face loss and clear only after five continuous seconds with eyes open and head raised. The Stop button cannot silence a latched alarm.
- A missing face changes the state to **Not monitoring** immediately; at three seconds it also sounds a repeating warning. NETRA never reports **Awake** when no face is visible.

Start unlocks sound and requests a screen wake lock. Hiding the page produces a warning because background throttling can make monitoring unreliable. The visible Test alarm plays for four seconds and does not create an event record.

The card reports the latest frame-to-result latency measured in the browser. Memory is shown as **Unavailable** because this browser does not expose a dependable worker-memory measurement.

## Privacy and limits

Frames and facial landmarks are processed in the browser worker. Driver video, face images, and landmarks are not saved or sent to a server. The MediaPipe Tasks privacy notice says its APIs may send performance and usage metrics to Google; the bundled notice is `public/mediapipe/NOTICE`. Alarm event metadata (class, timestamp, bus/route, and available GPS) is saved to local IndexedDB by the existing event store. No driver snapshot is made.

The included MediaPipe runtime is Apache-2.0; license and upstream model-card source are recorded in `public/mediapipe/LICENSE`, `NOTICE`, and `README.txt`. This model package is the general Face Landmarker, not a NETRA-trained fatigue model. Thresholds are deterministic product rules and synthetic tests only; they have not been tuned or validated on this bus, local camera placement, driver population, glasses, lighting, or infrared footage. Infrared/night behavior can be unreliable. This is not a medical diagnosis or a certified driver-safety system and cannot replace rest or an approved in-vehicle safety device.

## Verification

`node --test tests/driver-safety.cjs` exercises synthetic calibration, eye closure, head angle, sustained yawns, face loss, and alarm recovery. `tests/driver-watch.cjs` runs the real local Face Landmarker model against Chromium's synthetic camera; it checks the separate camera path, no-face state, local asset loading, sound test, stop behavior, permission denial, and a 375 px layout. Synthetic frames do not measure real detection accuracy.

For browser tests, set `CHROMIUM_EXECUTABLE` to a locally installed Playwright Chromium binary. To save a screenshot, set `NETRA_SCREENSHOTS` to a directory.
