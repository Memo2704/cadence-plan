import { useId } from 'react';

/**
 * Cadence Plan mark (D-47): a white «C» whose timeline runs out through its opening to a milestone,
 * on a blue tile. The same drawing is public/favicon.svg. It is the app's own mark: the ProjectLibre
 * and OpenProj logos that CPAL requires stay top left, above it (Attribution in Sidebar).
 */
export function Logo({ size = 28, title }: { size?: number; title?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} className="logo">
      <defs>
        <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3b82f6" />
          <stop offset=".55" stopColor="#1d4ed8" />
          <stop offset="1" stopColor="#1e3a8a" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill={`url(#${id}-g)`} />
      <rect x=".5" y=".5" width="31" height="31" rx="7.5" fill="none" stroke="#fff" strokeOpacity=".2" />
      <path d="M21.5 9.6A8.5 8.5 0 1 0 21.5 22.4" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M12.6 16H19" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M24.6 13.2 27.4 16 24.6 18.8 21.8 16Z" fill="#fff" />
    </svg>
  );
}
