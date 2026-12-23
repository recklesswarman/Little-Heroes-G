// "Last seen 5 min ago" for a member's lastSeenAt (Firestore Timestamp,
// {seconds}, millis or ISO string). Unknown -> "Last seen: unknown".
export function describeLastSeen(value, nowMs = Date.now()) {
  let ms = null;
  if (value && typeof value.toMillis === 'function') ms = value.toMillis();
  else if (value && typeof value.seconds === 'number') ms = value.seconds * 1000;
  else if (typeof value === 'number') ms = value;
  else if (typeof value === 'string') ms = Date.parse(value);
  if (!Number.isFinite(ms)) return 'Last seen: unknown';
  const mins = Math.max(0, Math.round((nowMs - ms) / 60000));
  if (mins < 2) return 'Last seen just now';
  if (mins < 60) return `Last seen ${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `Last seen ${hours} hour${hours === 1 ? '' : 's'} ago`;
  return `Last seen ${Math.round(hours / 24)} days ago`;
}
