# Netra AI model setup and licensing

This repository does not contain trained weights. Do not use untrusted .pt files: PyTorch checkpoint deserialization can execute code. Use trusted official weights and your own training outputs. Model scores are not accuracy, and camera detections are screening signals requiring human review.

## Base models

After reviewing the applicable terms, run:

```bash
docker compose up -d --build
docker compose exec backend python install_models.py --accept-yolo-license --face
```

- **YOLO11n COCO**: detects visible cars, buses, trucks, motorcycles, bicycles, cows. Average/peak visible vehicles per sampled frame are counts, NOT vehicles/km or traffic flow. Ultralytics code and weights: AGPL-3.0 or Enterprise licensing. See https://www.ultralytics.com/license and https://docs.ultralytics.com/datasets/detect/coco. COCO annotations CC BY 4.0, individual images have separate rights. Do not ship a proprietary or hosted derivative unless your licence permits it. This project has not been assigned a distribution licence by its owner; the install flag is only an explicit acknowledgement, not a grant or proof of compliance.
- **MediaPipe Face Landmarker**: official Google model bundle via https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker ; MediaPipe code Apache 2.0, model-specific notices must be reviewed and retained. Detects facial landmarks. Netra uses sustained eye-aspect and mouth-aspect ratios (uncalibrated heuristics); it deliberately does not invent a confidence percentage for fatigue or yawning.

## Separate custom detectors

Each must be a trusted Ultralytics object detection checkpoint trained with the exact class label listed below (lowercase, spaces). Put the file in the model volume. An absent or invalid checkpoint reports missing/error rather than generating events.

| Checkpoint | Exact class | Training data and licence |
| --- | --- | --- |
| pothole.pt | pothole | RDD2022 D40, CC BY 4.0; https://doi.org/10.6084/m9.figshare.21431547.v1. Convert Pascal VOC boxes to YOLO; D40 only. Attribute authors and document changes. |
| waterlogging.pt | waterlogging | FloodNet, CDLA-Permissive 1.0, https://github.com/BinaLab/FloodNet-Supervised_v1.0. Aerial segmentation is not dashcam data; derive boxes from flooded-road/water masks only with human review; collect real street-level waterlogging and hard negatives (shadows, reflections). |
| open-drain.pt | open drain | No suitable licensed, validated dataset identified. Collect authorised Indian bus-route imagery, annotate visible open drains vs covered drains, obtain consent/rights and publish under an explicit compatible licence. |
| divider-damage.pt | divider damage | Own authorised imagery, annotate damaged rather than ordinary divider. |
| boundary-damage.pt | boundary damage | Own authorised imagery, distinguish actual damaged curb/barrier/boundary from normal curb. |
| phone-use.pt | Phone use | Driver-facing clips with consent and human labels; use exact capitalized class "Phone use". COCO cell phone presence alone does NOT establish phone use. |

Mapillary street imagery is CC BY-SA (https://help.mapillary.com/hc/en-us/articles/115001770409-CC-BY-SA-license-for-open-data); preserve image attribution/share-alike and terms. Do not assume the separate Mapillary Vistas dataset's code licence covers its dataset or permits commercial training; review the version-specific agreement before use. Vistas curb/barrier classes are not damage labels.

### Train (GPU recommended; use an authorised machine)

Prepare YOLO-format images and normalized bounding-box labels, and a data YAML e.g. for potholes:

```yaml
path: /absolute/path/pothole_dataset
train: images/train
val: images/val
test: images/test
names:
  0: pothole
```

Split by route, bus, day and video (not random neighboring frames). Include negative footage, varied camera/weather/night conditions. Then install the licensed Ultralytics package in your training environment and run:

```bash
yolo detect train model=yolo11n.pt data=pothole.yaml epochs=100 imgsz=640
yolo detect val model=runs/detect/train/weights/best.pt data=pothole.yaml split=test
docker compose cp runs/detect/train/weights/best.pt backend:/models/pothole.pt
```

Repeat with other data and exact labels, naming checkpoints as above. New jobs load models from disk. Check Models in the UI. The phone checkpoint must actually learn visible phone-use behavior, not just phone presence; for production, add a temporal action classifier.

## Accuracy protocol

No Netra accuracy result has been established. Report held-out precision, recall, mAP50 and mAP50-95 per object class using the above validation command. Store dataset version, test split, checkpoint SHA-256, device, threshold (currently 0.45) and confusion matrix. For driver heuristics, manually label start/end intervals of eyes closed and yawning on consented video; report event-level precision/recall/F1 with a stated matching tolerance and false alarms/hour. Tune thresholds only on validation clips. Measure depth MAE only against calibrated metric ground truth; monocular detection boxes cannot measure depth. Pothole depth stays null until a calibrated stereo/metric-depth pipeline is implemented. Severity is Review, not an automatic safety judgment. Sampled events are throttled per class and not tracked unique incidents.

## Deployment and privacy

The local setup binds to loopback only. No authentication, encrypted storage, per-user isolation, retention policy or production hardened upload gateway is included. Do not expose the server publicly or upload sensitive driver footage to shared hosts without authorisation. Public deployment needs HTTPS, auth, quotas, retention/deletion, access controls, security review, and compute/storage. GPS is only associated from a provided CSV/GPX within five seconds of a video event; no invented coordinates. Map tiles from OpenStreetMap require connectivity and transmit map tile requests. All reports and videos stay local unless exported. Do not treat the application as a medical, legal, or real-time safety system.

## Real sample clip

CI attempts a short transcoded extract of [Kochi traffic 20260903 182015.webm](https://commons.wikimedia.org/wiki/File:Kochi_traffic_20260903_182015.webm), L. Shyamal, CC0 1.0. The clip is a smoke test, not ground truth; no benchmark accuracy can be calculated from it.

The event integration test also attempts [Cow in Cantabria.webm](https://commons.wikimedia.org/wiki/File:Cow_in_Cantabria.webm), CC0 1.0, transcoded to an eight-second MP4. It checks that genuine model output produces event snapshots and CSV rows without GPS. Neither test clip is an accuracy benchmark.

## Repair missing base models on a Mac or Linux host

If Docker's network refuses the connection, run the following from the repository on your host after reviewing the licences:

```bash
bash scripts/repair-models.sh --accept-yolo-license
```

This downloads both official model bundles with bounded retries on the host, checks archive integrity, and atomically copies them into the existing persistent model volume. It runs an actual two-frame model engine check for Road and Driver. It does not remove videos, restart the server, or train custom detectors. A successful smoke check is not measured model accuracy. Refresh the Models page after installation. For a direct runtime check: `docker compose exec -T backend python check_models.py --require-base`.

## Optional experimental pretrained road damage detector

Source: [SafeVixAI YOLOv8n pothole detector](https://huggingface.co/SafeVixAI/pothole-detector-yolov8n), third-party model; author states MIT artifact licence and upstream Ultralytics AGPL terms. Review both, and underlying dataset terms, before use/distribution. The model card explicitly notes validation reused the training split, so its unseen-road accuracy is unknown. We load only the ONNX export, not a third-party pickle checkpoint. Its documented classes are pothole, crack and manhole. NETRA reports only pothole and crack; manhole is not open drain. No physical depth is inferred. A custom trained pothole.pt takes precedence if installed. Record source attribution in demos and reports; do not claim this is an original NETRA-trained model. The pinned dataset repository revision is 92f96fe5f6ee248129337b905966938ee825d58e; fallback is the published standalone model card repository. Model format and actual CPU inference are checked on install, not benchmark accuracy.

After reviewing terms, use `bash scripts/update-netra.sh --accept-yolo-license --road-damage` on the host. This builds both containers, installs the official base models and optional road model, and records actual local runtime check status. Omit --road-damage to install only official base models. Remaining specialized hazards still require appropriate trained checkpoints.

## Extended experimental hazard screening

Uses IDEA-Research Grounding DINO Tiny, Apache 2.0 model card: https://huggingface.co/IDEA-Research/grounding-dino-tiny (revision a2bb814dd30d776dcf7e30523b00659f4f141c71). The host downloads the official 689 MB safetensors and tokenizer/config files; local CPU inference uses Transformers, no remote code, no upload to an AI service. Run `docker compose up -d --build --wait` and `bash scripts/install-hazards.sh` after reviewing terms and installing the existing base/road models. The experimental zero-shot prompts cover possible roadside garbage/litter, waterlogging, open drains, divider/boundary sightings and possible damage, cow/buffalo/bull and possible phone use. Only complete recognized phrases are reported; detections may miss real hazards or confuse them. The model does not establish stray status, a traffic violation, infrastructure damage, or depth. Dedicated trained weights take precedence over matching possible hazard labels. Cattle remains separately detected by YOLO11; zero-shot additional cattle candidates are labeled separately. Sample interval is two video seconds for Grounding DINO, approximately five frames/s for lighter models; short events can be missed. Scores are not calibrated accuracy. Reported counts are sampled sightings, not unique animals. On CPU, analysis can take substantially longer than the clip duration. Benchmark each class on independent, authorized Indian footage before government use.

The CPU runtime is pinned to PyTorch 2.7.1 and torchvision 0.22.1 because the initial extended-model CI run on both architectures failed at timm import with PyTorch 2.16's missing `torch.jit.interface`. The Docker build now checks the Grounding DINO import before starting. The host model download cache is reused after a rebuild.
