export function canTransitionSessionStatus(currentStatus, nextStatus) {
  return (
    (currentStatus === 'OPEN' && nextStatus === 'CLOSED') ||
    (currentStatus === 'CLOSED' && (nextStatus === 'OPEN' || nextStatus === 'ARCHIVED'))
  );
}

export function normalizeSessionName(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > 200) return null;
  return trimmed;
}
