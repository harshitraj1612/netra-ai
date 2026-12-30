export type DetectionOption = { label: string; group: string; color: string; source: string; available: boolean };

const colors = {
  teal: '#2DD4BF', blue: '#60A5FA', amber: '#F59E0B', red: '#EF4444',
  violet: '#A78BFA', green: '#22C55E', pink: '#F472B6', cyan: '#22D3EE',
};

export const detectionOptions: DetectionOption[] = [
  {label:'possible garbage',group:'Garbage & litter',color:colors.amber,source:'Experimental Grounding DINO',available:true},
  { label: 'person', group: 'People', color: colors.blue, source: 'YOLO11 COCO', available: true },
  { label: 'car', group: 'Vehicles', color: colors.teal, source: 'YOLO11 COCO', available: true },
  { label: 'bus', group: 'Vehicles', color: colors.green, source: 'YOLO11 COCO', available: true },
  { label: 'truck', group: 'Vehicles', color: colors.cyan, source: 'YOLO11 COCO', available: true },
  { label: 'motorcycle', group: 'Vehicles', color: colors.violet, source: 'YOLO11 COCO', available: true },
  { label: 'auto-rickshaw', group: 'Vehicles', color: colors.amber, source: 'Experimental Grounding DINO', available: true },
  { label: 'bicycle', group: 'Vehicles', color: colors.pink, source: 'YOLO11 COCO', available: true },
  { label: 'garbage / litter', group: 'Garbage & litter', color: colors.amber, source: 'Experimental Grounding DINO', available: true },
  { label: 'pothole', group: 'Potholes & road', color: colors.red, source: 'Road-damage ONNX', available: true },
  { label: 'road crack', group: 'Potholes & road', color: colors.pink, source: 'Road-damage ONNX', available: true },
  { label: 'dog', group: 'Animal sightings', color: colors.amber, source: 'YOLO11 COCO and experimental screening', available: true },
  { label: 'cattle', group: 'Animal sightings', color: colors.green, source: 'YOLO11 COCO cow class', available: true },
  { label: 'possible goat', group: 'Animal sightings', color: colors.violet, source: 'Experimental Grounding DINO', available: true },
  { label: 'possible other animal', group: 'Animal sightings', color: colors.cyan, source: 'Experimental Grounding DINO', available: true },
  { label: 'horse', group: 'Other model classes', color: colors.blue, source: 'YOLO11 COCO', available: true },
  { label: 'sheep', group: 'Other model classes', color: colors.green, source: 'YOLO11 COCO', available: true },
  { label: 'cat', group: 'Other model classes', color: colors.pink, source: 'YOLO11 COCO', available: true },
  { label: 'bird', group: 'Other model classes', color: colors.cyan, source: 'YOLO11 COCO', available: true },
  { label: 'cell phone', group: 'Other model classes', color: colors.violet, source: 'YOLO11 COCO', available: true },
  { label: 'possible waterlogging', group: 'Other model classes', color: colors.blue, source: 'Experimental Grounding DINO', available: true },
  { label: 'possible open drain', group: 'Other model classes', color: colors.amber, source: 'Experimental Grounding DINO', available: true },
  { label: 'road divider sighting', group: 'Other model classes', color: colors.teal, source: 'Experimental Grounding DINO', available: true },
  { label: 'possible divider damage', group: 'Other model classes', color: colors.red, source: 'Experimental Grounding DINO', available: true },
  { label: 'road boundary sighting', group: 'Other model classes', color: colors.violet, source: 'Experimental Grounding DINO', available: true },
  { label: 'possible boundary damage', group: 'Other model classes', color: colors.pink, source: 'Experimental Grounding DINO', available: true },
  { label: 'possible driver phone use', group: 'Other model classes', color: colors.amber, source: 'Experimental Grounding DINO', available: true },
];

const otherCocoClasses = [
  'airplane', 'train', 'boat', 'traffic light', 'fire hydrant', 'stop sign', 'parking meter', 'bench',
  'backpack', 'umbrella', 'handbag', 'tie', 'suitcase', 'frisbee', 'skis', 'snowboard', 'sports ball',
  'kite', 'baseball bat', 'baseball glove', 'skateboard', 'surfboard', 'tennis racket', 'bottle',
  'wine glass', 'cup', 'fork', 'knife', 'spoon', 'bowl', 'banana', 'apple', 'sandwich', 'orange',
  'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair', 'couch', 'potted plant', 'bed',
  'dining table', 'toilet', 'tv', 'laptop', 'mouse', 'remote', 'keyboard', 'microwave', 'oven',
  'toaster', 'sink', 'refrigerator', 'book', 'clock', 'vase', 'scissors', 'teddy bear', 'hair drier',
  'toothbrush', 'elephant', 'bear', 'zebra', 'giraffe',
];
for (const label of otherCocoClasses) {
  detectionOptions.push({ label, group: 'Other COCO classes', color: colors.violet, source: 'YOLO11 COCO', available: true });
}

export const defaultVisibleClasses = detectionOptions
  .filter((option) => option.available && option.group !== 'Other COCO classes')
  .map((option) => option.label);
export const classColor = Object.fromEntries(detectionOptions.map((option) => [option.label, option.color])) as Record<string, string>;
export const detectionGroups = [...new Set(detectionOptions.map((option) => option.group))];
