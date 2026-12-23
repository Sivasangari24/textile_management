export const BATCH_STATUS_OPTIONS = [
  { value: 'planned', label: 'Planned' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'ready_for_inspection', label: 'Ready for Inspection' },
  { value: 'inspected', label: 'Inspected' },
  { value: 'on_hold', label: 'On Hold' },
];

export const BATCH_UNIT_OPTIONS = [
  { value: 'meters', label: 'Meters' },
  { value: 'kg', label: 'Kilograms (kg)' },
  { value: 'rolls', label: 'Rolls' },
  { value: 'yards', label: 'Yards' },
];

export function formatDateInput(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

export function formatDisplayDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}
