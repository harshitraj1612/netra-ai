"""Experimental open-vocabulary visual screening, not a trained hazard classifier."""
import re
import math
import cv2

ROAD_PROMPTS = {
    "pile of roadside garbage":"possible garbage", "scattered litter on road":"possible garbage",
    "heap of discarded waste":"possible garbage", "overflowing garbage on roadside":"possible garbage",
    "flooded road":"possible waterlogging", "standing water on road":"possible waterlogging",
    "open roadside drain":"possible open drain", "uncovered drainage ditch":"possible open drain",
    "road median barrier":"road divider sighting", "concrete road divider":"road divider sighting",
    "broken concrete road divider":"possible divider damage", "damaged median barrier":"possible divider damage",
    "roadside boundary wall":"road boundary sighting", "roadside guardrail":"road boundary sighting",
    "broken roadside boundary wall":"possible boundary damage", "damaged roadside guardrail":"possible boundary damage",
    "water buffalo":"possible cattle", "cow":"possible cattle", "bull":"possible cattle",
    "goat":"possible goat", "a goat on the road":"possible goat",
    "animal on the roadside":"possible other animal", "stray animal":"possible other animal",
    "dog on the road":"dog", "stray dog":"dog",
    "auto rickshaw":"auto-rickshaw", "auto-rickshaw":"auto-rickshaw",
    "three wheeled auto rickshaw":"auto-rickshaw",
    "garbage on the road":"garbage / litter", "litter on the road":"garbage / litter",
    "trash on the road":"garbage / litter",
}
DRIVER_PROMPTS = {"person holding a mobile phone":"possible driver phone use",
                  "person talking on a mobile phone":"possible driver phone use"}
CUSTOM = {"possible waterlogging":"waterlogging", "possible open drain":"open drain",
          "possible divider damage":"divider damage", "possible boundary damage":"boundary damage",
          "possible driver phone use":"Phone use", "possible goat":"goat",
          "possible other animal":"other animal", "dog":"dog",
          "auto-rickshaw":"auto-rickshaw", "garbage / litter":"garbage"}
MODEL_NAME = "Grounding DINO hazard screening"
MODEL_FILE = "grounding-dino/model.safetensors"
def normalize(s):
    return re.sub(r"[^a-z0-9 ]"," ",str(s).lower()).strip().replace("  "," ")

def select_events(labels,scores,boxes,prompts,w,h,threshold=.35):
    """Only accept complete recognized phrases, not ambiguous partial words."""
    grouped={}
    for label,score,box in zip(labels,scores,boxes):
        kind=prompts.get(normalize(label))
        score=float(score)
        if not kind or not math.isfinite(score) or not threshold<=score<=1: continue
        if len(box)!=4 or not all(math.isfinite(float(x)) for x in box): continue
        x1,y1,x2,y2=map(int,box)
        x1,x2=max(0,min(w-1,x1)),max(0,min(w-1,x2))
        y1,y2=max(0,min(h-1,y1)),max(0,min(h-1,y2))
        if x2<=x1 or y2<=y1: continue
        grouped.setdefault(kind,[]).append(([x1,y1,x2-x1,y2-y1],score))
    out=[]
    for kind,items in grouped.items():
        keep=cv2.dnn.NMSBoxes([i[0] for i in items],[i[1] for i in items],threshold,.45)
        for j in list(keep):
            j=int(j)
            (x,y,bw,bh),score=items[j]
            out.append({"type":kind,"confidence":score,"box":[x,y,x+bw,y+bh],
                        "severity":"Review","depth_cm":None,"source":MODEL_NAME})
    return out

class HazardScreening:
    def __init__(self,path,camera):
        import torch
        from transformers import AutoProcessor, AutoModelForZeroShotObjectDetection
        self.torch=torch
        self.prompts=ROAD_PROMPTS if camera=="Road" else DRIVER_PROMPTS
        self.processor=AutoProcessor.from_pretrained(str(path),local_files_only=True,trust_remote_code=False)
        self.model=AutoModelForZeroShotObjectDetection.from_pretrained(
            str(path),local_files_only=True,trust_remote_code=False,use_safetensors=True,
            disable_custom_kernels=True).to("cpu").eval()
        self.text=". ".join(self.prompts)+"."
    def infer(self,frame):
        h,w=frame.shape[:2]
        # Smaller CPU input, original frame coordinates restored in post-processing.
        image=cv2.cvtColor(frame,cv2.COLOR_BGR2RGB)
        inputs=self.processor(images=image,text=self.text,return_tensors="pt",
                              size={"shortest_edge":480,"longest_edge":800})
        with self.torch.inference_mode():
            outputs=self.model(**inputs)
        r=self.processor.post_process_grounded_object_detection(
            outputs,inputs.input_ids,threshold=.35,text_threshold=.25,target_sizes=[(h,w)])[0]
        return select_events(r.get("text_labels",r.get("labels",[])),r["scores"].tolist(),r["boxes"].tolist(),self.prompts,w,h)
