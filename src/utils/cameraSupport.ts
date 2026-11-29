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
        'Akses kamera tidak dibenarkan atau disekat oleh pelayar / paparan terbenam. Sila benarkan kebenaran kamera dalam tetapan pelayar, buka aplikasi dalam tab penuh, atau gunakan mod simulasi.'
    };
  }

  if (
    normalized.includes('notfounderror') ||
    normalized.includes('devicesnotfounderror') ||
    normalized.includes('requested device not found')
  ) {
    return {
      code: 'NO_CAMERA',
      message: 'Tiada peranti kamera dikesan pada peranti ini.'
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
        'Kamera sedang digunakan oleh aplikasi lain atau tidak dapat dimulakan. Tutup aplikasi lain dan cuba semula.'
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
        'Pelayar atau sambungan semasa tidak menyokong akses kamera langsung (memerlukan HTTPS).'
    };
  }

  return {
    code: 'UNKNOWN',
    message: 'Kamera tidak dapat diakses buat masa ini. Sila cuba semula atau guna mod manual.'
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
