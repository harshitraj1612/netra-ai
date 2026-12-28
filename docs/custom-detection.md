# Custom detection workflow

No custom training footage or licensed dataset was present when this workflow was added. The app must keep reporting experimental or unavailable classes until a real model is trained and evaluated.

## Class rules for labels

| Class | One labeling rule |
|---|---|
| garbage_litter | Box a discarded solid item visible on the road surface or road shoulder; do not label roadside bins or natural leaves. |
| pothole | Box a discrete damaged depression in the road surface; do not include cracks, shadows, puddles or patch edges. |
| dog | Box a dog physically on the road or shoulder; image labels cannot establish whether it has an owner. |
| cattle | Box a cow, bull or buffalo on the road or shoulder; exclude statues and printed images. |
| goat | Box a goat on the road or shoulder; exclude sheep. |
| other_animal | Box a visible animal on the road or shoulder that is not a dog, cattle or goat. |

Use tight boxes around the visible object. Mark heavily occluded or ambiguous items as difficult and leave them out of training labels. Keep class names identical in every split.

## Dataset manifest and split

Collect operator camera clips under the operator's authorization and public footage only after recording the dataset name, source URL, exact license, attribution terms and permitted commercial/training use in manifest.csv. Do not include footage whose release or training rights are unclear. Store one row per source item with path, location_id, capture_day, split, license, license_url and permission. Keep every location/day group in only one of train, val or test; never split neighboring video frames randomly. The script refuses a missing license field or a group that crosses splits.

Run python3 backend/augment_custom.py /path/to/dataset to create low-light, synthetic rain and dust variants from training images only. The trainer also applies modest camera-angle and color changes. Keep validation and test images untouched. The live road-damage ONNX path now evaluates overlapping square crops to preserve small pothole detail; benchmark its speed on the deployment hardware before raising the live input rate.

## Training and report

Prepare a YOLO dataset YAML with train, val, test and the six class names above. Then run:

    python3 backend/train_custom.py \
      --data /path/to/dataset/data.yaml \
      --manifest /path/to/dataset/manifest.csv \
      --models /path/to/netra-models \
      --output /path/to/custom-evaluation \
      --device cpu

The script trains YOLO11 nano first and small second, evaluates each on the held-out test split, writes precision, recall, mAP@0.5, mAP@0.5:0.95, per-class scores, inference timing and confusion-matrix plots, then copies the model with better test mAP@0.5 to netra-custom.pt. Inspect the confusion matrix for the main misses. The reported FPS is model evaluation speed, not browser playback FPS. Do not publish accuracy until this test run exists.

Low-confidence candidates should be exported with the original frame and sent for human review before being added to the next dataset version. Keep the original raw frame and label correction history.
