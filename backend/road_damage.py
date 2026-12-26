"""Experimental third-party road damage ONNX model; no pickle checkpoint is loaded.
Source: https://huggingface.co/SafeVixAI/pothole-detector-yolov8n
Model card: 640x640 RGB, output [1,7,8400], classes pothole/crack/manhole.
Only pothole and crack are reported; manhole does NOT establish an open drain.
"""
import cv2
import numpy as np

def decode(raw,w,h,threshold=.45):
    if raw.shape!=(1,7,8400):
        raise ValueError(f"Unexpected road model output {raw.shape}")
    rows=raw[0].T
    cls=np.argmax(rows[:,4:],axis=1)
    scores=rows[np.arange(len(rows)),4+cls]
    out=[]
    for index,label in ((0,"pothole"),(1,"road crack")):
        selected=np.flatnonzero((cls==index)&(scores>=threshold)&np.isfinite(rows).all(axis=1))
        boxes=[]; conf=[]
        for i in selected:
            cx,cy,bw,bh=rows[i,:4]
            x1=max(0,min(w-1,int((cx-bw/2)*w/640)))
            y1=max(0,min(h-1,int((cy-bh/2)*h/640)))
            x2=max(0,min(w-1,int((cx+bw/2)*w/640)))
            y2=max(0,min(h-1,int((cy+bh/2)*h/640)))
            if x2<=x1 or y2<=y1: continue
            boxes.append([x1,y1,x2-x1,y2-y1]); conf.append(float(scores[i]))
        if not boxes: continue
        keep=cv2.dnn.NMSBoxes(boxes,conf,threshold,.45)
        for j in np.asarray(keep).reshape(-1):
            x,y,bw,bh=boxes[int(j)]
            out.append({"type":label,"confidence":conf[int(j)],"box":[x,y,x+bw,y+bh],"severity":"Review","depth_cm":None})
    return out

class RoadDamage:
    def __init__(self,path):
        import onnxruntime as ort
        opts=ort.SessionOptions()
        opts.intra_op_num_threads=2
        opts.inter_op_num_threads=1
        self.session=ort.InferenceSession(str(path),sess_options=opts,providers=["CPUExecutionProvider"])
        inputs=self.session.get_inputs()
        if len(inputs)!=1 or list(inputs[0].shape)!=[1,3,640,640] or inputs[0].type!="tensor(float)":
            raise ValueError("Unexpected road model input format")
        self.input=inputs[0].name
    def infer(self,frame,threshold=.45):
        h,w=frame.shape[:2]
        rgb=cv2.cvtColor(cv2.resize(frame,(640,640)),cv2.COLOR_BGR2RGB)
        blob=np.ascontiguousarray(rgb.transpose(2,0,1)[None],dtype=np.float32)/255
        return decode(self.session.run(None,{self.input:blob})[0],w,h,threshold)
