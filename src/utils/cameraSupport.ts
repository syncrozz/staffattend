export type CameraErrorCode =
  | 'PERMISSION_DENIED'
  | 'NO_CAMERA'
  | 'CAMERA_IN_USE'
  | 'UNSUPPORTED'
  | 'UNKNOWN';

export interface CameraErrorInfo {
  code: CameraErrorCode;
  message: string;
}

export function classifyCameraError(error: unknown): CameraErrorInfo {
  const raw =
    typeof error === 'string'
      ? error
      : error instanceof Error
      ? `${error.name} ${error.message}`
      : String(error ?? '');
  const normalized = raw.toLowerCase();

  if (
    normalized.includes('notallowederror') ||
    normalized.includes('permission denied') ||
    normalized.includes('permissiondismissederror') ||
    normalized.includes('securityerror')
  ) {
    return {
      code: 'PERMISSION_DENIED',
      message:
        'Camera access was denied or blocked by the browser or embedded view. Please allow camera permissions in your browser settings, open the app in a full tab, or use simulation mode.'
    };
  }

  if (
    normalized.includes('notfounderror') ||
    normalized.includes('devicesnotfounderror') ||
    normalized.includes('requested device not found')
  ) {
    return {
      code: 'NO_CAMERA',
      message: 'No camera device was detected on this device.'
    };
  }

  if (
    normalized.includes('notreadableerror') ||
    normalized.includes('trackstarterror') ||
    normalized.includes('could not start video source')
  ) {
    return {
      code: 'CAMERA_IN_USE',
      message:
        'The camera is currently in use by another application or could not be started. Close other apps and try again.'
    };
  }

  if (
    normalized.includes('mediadevices') ||
    normalized.includes('not supported') ||
    normalized.includes('insecure')
  ) {
    return {
      code: 'UNSUPPORTED',
      message:
        'The current browser or connection does not support live camera access (HTTPS is required).'
    };
  }

  return {
    code: 'UNKNOWN',
    message: 'Camera cannot be accessed right now. Please try again or use manual mode.'
  };
}

export async function getCameraPermissionState(): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unknown';
  }
  try {
    const status = await navigator.permissions.query({ name: 'camera' as PermissionName });
    if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
      return status.state;
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}
