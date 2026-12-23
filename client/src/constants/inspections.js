export const INSPECTION_TYPE_OPTIONS = [
  { value: 'in_process', label: 'In-Process Check' },
  { value: 'final_fabric', label: 'Final Fabric Inspection' },
  { value: 'shrinkage_gsm', label: 'Shrinkage & GSM Test' },
  { value: 'visual_defect', label: 'Visual Defect Audit' },
];

export const INSPECTION_RESULT_OPTIONS = [
  { value: 'pending', label: 'Pending' },
  { value: 'passed', label: 'Passed' },
  { value: 'conditional_pass', label: 'Conditional Pass' },
  { value: 'failed', label: 'Failed' },
];

export const INSPECTION_TYPE_LABELS = Object.fromEntries(
  INSPECTION_TYPE_OPTIONS.map((item) => [item.value, item.label])
);

export const AI_CATEGORY_OPTIONS = [
  { value: 'damage', label: 'Damage / Fraying / Broken Yarn' },
  { value: 'uneven_thickness', label: 'Uneven Thickness / Slubs' },
  { value: 'strain_deformation', label: 'Strain / Stretching / Deformation' },
  { value: 'foreign_material', label: 'Foreign Material / Thorn-like Burr' },
  { value: 'other_irregularity', label: 'Other Visible Irregularity' },
];

export const AI_CATEGORY_LABELS = Object.fromEntries(
  AI_CATEGORY_OPTIONS.map((item) => [item.value, item.label])
);
