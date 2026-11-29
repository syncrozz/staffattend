export function canTransitionSessionStatus(currentStatus, nextStatus) {
  return (
    (currentStatus === 'OPEN' && nextStatus === 'CLOSED') ||
    (currentStatus === 'CLOSED' && (nextStatus === 'OPEN' || nextStatus === 'ARCHIVED'))
  );
}
