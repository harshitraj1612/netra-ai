"""Real detector adapters. No synthetic events or guessed physical measurements."""
import math
import os
import json
from pathlib import Path
import cv2
import numpy as np
from hazard_screening import MODEL_NAME, MODEL_FILE, CUSTOM

MODELS = Path(os.getenv("MODEL_DIR", "models"))
ROAD = {"pothole":"pothole.pt", "waterlogging":"waterlogging.pt",
        "open drain":"open-drain.pt", "divider damage":"divider-damage.pt",
        "boundary damage":"boundary-damage.pt"}
VEHICLES = {"car", "truck", "bus", "motorcycle", "bicycle"}
WEIGHTS = {"COCO vehicles and cattle":"yolo11n.pt", **ROAD,
           "Road damage (pothole & crack)":"road-damage.onnx",
           "Driver facial landmarks":"face_landmarker.task", "Phone use":"phone-use.pt", MODEL_NAME:MODEL_FILE,
           "Custom road and animal classes":"netra-custom.pt"}

def fingerprint(file):
    try:
        s=(MODELS/file).stat()
        return [s.st_size,s.st_mtime_ns]
    except OSError: return None

def model_status():
    try: checked=json.loads((MODELS/"runtime-check.json").read_text())
    except (OSError,ValueError): checked={}
    result={}
    for name,file in WEIGHTS.items():
        fp=fingerprint(file); item=checked.get(name,{})
        if fp is None: result[name]="Model not installed"
        elif fp[0]==0: result[name]="Model error: empty file"
        elif item.get("fingerprint")==fp: result[name]=item.get("status","Weights present (not verified)")
        else: result[name]="Weights present (not verified)"
    return result

def gps_at(points, t):
    if not points:
        return None
    nearest = min(points, key=lambda p: abs(p[0]-t))
    return {"lat": nearest[1], "lon": nearest[2]} if abs(nearest[0]-t)<=5 else None

class Detector:
    def __init__(self, camera):
        self.camera = camera
        self.models = []
        self.status = {}
        self.face = None
        self.road_damage = None
        self.hazard = None
        self.custom = None
        self.hazard_time = -1e9
        self.eye_start = self.mouth_start = None
        specs = ({"COCO vehicles and cattle":"yolo11n.pt", **ROAD}
                 if camera=="Road" else {"Phone use":"phone-use.pt"})
        for name, file in specs.items():
            path = MODELS / file
            if not path.is_file():
                self.status[name] = "Model not installed"
                continue
            try:
                from ultralytics import YOLO
                model = YOLO(str(path), task="detect")
                labels = set(model.names.values())
                required = VEHICLES | {"cow"} if name=="COCO vehicles and cattle" else {name}
                if not required <= labels:
                    raise ValueError("Expected class labels: " + ", ".join(sorted(required)))
                self.models.append((name,model))
                self.status[name] = "Loaded"
            except Exception as exc:
                self.status[name] = "Model error: " + str(exc)[:250]
        if camera=="Road":
            custom_path=MODELS/"netra-custom.pt"
            if custom_path.is_file():
                try:
                    from ultralytics import YOLO
                    self.custom=YOLO(str(custom_path),task="detect")
                    self.status["Custom road and animal classes"]="Loaded"
                except Exception as exc:self.status["Custom road and animal classes"]="Model error: "+str(exc)[:250]
            else:self.status["Custom road and animal classes"]="Model not installed"
            path=MODELS/"road-damage.onnx"
            if path.is_file():
                try:
                    from road_damage import RoadDamage
                    self.road_damage=RoadDamage(path)
                    self.status["Road damage (pothole & crack)"]="Loaded"
                except Exception as exc:
                    self.status["Road damage (pothole & crack)"]="Model error: "+str(exc)[:250]
            else: self.status["Road damage (pothole & crack)"]="Model not installed"
        if (MODELS/MODEL_FILE).is_file():
            try:
                from hazard_screening import HazardScreening
                self.hazard=HazardScreening(MODELS/"grounding-dino",camera)
                self.status[MODEL_NAME]="Loaded"
            except Exception as exc:
                self.status[MODEL_NAME]="Model error: "+str(exc)[:250]
        else: self.status[MODEL_NAME]="Model not installed"
        if camera=="Driver":
            path=MODELS/"face_landmarker.task"
            if not path.is_file():
                self.status["Driver facial landmarks"]="Model not installed"
            else:
                try:
                    import mediapipe as mp
                    try:
                        vision=mp.tasks.vision
                        base_options=mp.tasks.BaseOptions
                    except AttributeError:
                        from mediapipe.tasks.python import vision, BaseOptions as base_options
                    self.mp=mp
                    self.face=vision.FaceLandmarker.create_from_options(
                        vision.FaceLandmarkerOptions(base_options=base_options(model_asset_path=str(path)),
                        running_mode=vision.RunningMode.VIDEO,num_faces=1))
                    self.status["Driver facial landmarks"]="Loaded"
                except Exception as exc:
                    self.status["Driver facial landmarks"]="Model error: "+str(exc)[:250]

    def close(self):
        if self.face:
            self.face.close()

    def infer(self, frame, t):
        detections=[]; vehicle_count=0
        for name,model in self.models:
            result=model.predict(frame, conf=0.45, imgsz=640, device="cpu", verbose=False)[0]
            for b in result.boxes:
                label=result.names[int(b.cls.item())]
                if name=="COCO vehicles and cattle":
                    if label in VEHICLES:
                        vehicle_count+=1
                    elif label!="cow":
                        continue
                    label="cattle" if label=="cow" else "vehicle: "+label
                elif label!=name:
                    continue
                detections.append({"type":label,"confidence":float(b.conf.item()),
                    "box":[int(x) for x in b.xyxy[0].tolist()],
                    "severity":"Review", "depth_cm":None,"source":name})
        if self.custom:
            mapping={"garbage_litter":"garbage / litter","garbage":"garbage / litter","litter":"garbage / litter","stray_dog":"dog","dog":"dog","goat":"possible goat","other_animal":"possible other animal","cattle":"cattle","cow":"cattle","pothole":"pothole"}
            result=self.custom.predict(frame,conf=.3,imgsz=640,device="cpu",verbose=False)[0]
            for b in result.boxes:
                label=mapping.get(str(result.names[int(b.cls.item())]).strip().lower().replace(" ","_"))
                if not label:continue
                detections.append({"type":label,"confidence":float(b.conf.item()),"box":[int(x) for x in b.xyxy[0].tolist()],"severity":"Review","depth_cm":None,"source":"Custom YOLO"})
        if self.road_damage:
            detections.extend(e for e in self.road_damage.infer(frame) if e["type"]!="pothole" or not any(name=="pothole" for name,_ in self.models))
        # Heavy zero-shot screening is limited to one sample every two video seconds.
        if self.hazard and t-self.hazard_time>=2:
            self.hazard_time=t
            loaded={name for name,_ in self.models}
            candidates=self.hazard.infer(frame)
            detections.extend(e for e in candidates
                if CUSTOM.get(e["type"]) not in loaded
                and not (e["type"]=="possible cattle" and any(q["type"]=="cattle" for q in detections)))
        if self.face:
            h,w=frame.shape[:2]
            image=self.mp.Image(image_format=self.mp.ImageFormat.SRGB,
                data=cv2.cvtColor(frame,cv2.COLOR_BGR2RGB))
            result=self.face.detect_for_video(image, int(round(t*1000)))
            if result.face_landmarks:
                p=result.face_landmarks[0]
                def dist(a,b):
                    return math.hypot((p[a].x-p[b].x)*w,(p[a].y-p[b].y)*h)
                def ratio(a,b,c,d):
                    return dist(a,b)/max(1e-6,dist(c,d))
                ear=(ratio(159,145,33,133)+ratio(386,374,362,263))/2
                mar=ratio(13,14,78,308)
                self.eye_start=(t if self.eye_start is None else self.eye_start) if ear<0.18 else None
                self.mouth_start=(t if self.mouth_start is None else self.mouth_start) if mar>0.5 else None
                box=[int(min(q.x for q in p)*w),int(min(q.y for q in p)*h),
                     int(max(q.x for q in p)*w),int(max(q.y for q in p)*h)]
                for label,start,threshold in [("possible drowsiness",self.eye_start,1.5),
                                              ("possible yawning",self.mouth_start,1.0)]:
                    if start is not None and t-start>=threshold:
                        detections.append({"type":label,"confidence":None,"box":box,
                            "severity":"Review", "depth_cm":None})
            else:
                self.eye_start=self.mouth_start=None
        return detections, vehicle_count
