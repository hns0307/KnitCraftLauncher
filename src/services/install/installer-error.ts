export class InstallerError extends Error {
  readonly category: 'disk' | 'biz' | 'system' | 'cancelled';
  constructor(readonly code: 'ROOT_UNAVAILABLE' | 'NAME_CONFLICT' | 'INSTANCE_NOT_FOUND' | 'INVALID_TASK_STATE' | 'CANCEL_TOO_LATE' | 'NEEDS_RECOVERY' | 'INSTALL_FAILED' | 'CANCELLED') {
    super(code); this.name = 'InstallerError';
    this.category = code === 'CANCELLED' ? 'cancelled' : code === 'NEEDS_RECOVERY' || code === 'ROOT_UNAVAILABLE' ? 'disk' : code === 'INSTALL_FAILED' ? 'system' : 'biz';
  }
}
