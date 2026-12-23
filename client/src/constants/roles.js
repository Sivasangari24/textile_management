export const ROLES = Object.freeze({
  ADMIN: 'admin',
  PRODUCTION_MANAGER: 'production_manager',
  PRODUCTION_INSPECTOR: 'production_inspector',
});

export const ROLE_LABELS = Object.freeze({
  admin: 'Admin',
  production_manager: 'Production Manager',
  production_inspector: 'Production Inspector',
});

export function getRoleNavItems(role) {
  if (role === ROLES.ADMIN) {
    return [
      { to: '/', label: 'Dashboard', end: true },
      { to: '/batches', label: 'All Production Batches' },
      { to: '/inspections', label: 'All Quality Inspections' },
      { to: '/yarn-inspections', label: 'Yarn Inspections' },
      { to: '/history', label: 'Inspection History' },
      { to: '/reports', label: 'Reports' },
      { to: '/users', label: 'User Management' },
    ];
  }

  if (role === ROLES.PRODUCTION_MANAGER) {
    return [
      { to: '/', label: 'Dashboard', end: true },
      { to: '/batches', label: 'My Production Batches' },
      { to: '/inspections', label: 'Quality Inspections' },
      { to: '/yarn-inspections', label: 'Yarn Inspections' },
      { to: '/history', label: 'Inspection History' },
      { to: '/reports', label: 'Reports' },
    ];
  }

  if (role === ROLES.PRODUCTION_INSPECTOR) {
    return [
      { to: '/', label: 'Dashboard', end: true },
      { to: '/batches', label: 'Assigned Batches' },
      { to: '/inspections', label: 'My Inspections' },
      { to: '/yarn-inspections', label: 'Yarn Inspections' },
      { to: '/history', label: 'Inspection History' },
      { to: '/reports', label: 'Reports' },
    ];
  }

  return [];
}
