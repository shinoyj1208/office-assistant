// "Pip": Parley's own mascot, a small rounded speech bubble with a face.
export type MascotMood = 'idle' | 'listening' | 'thinking' | 'happy' | 'alert';

export function Mascot({ mood = 'idle', size = 34, level = 0 }: { mood?: MascotMood; size?: number; level?: number }) {
  const scale = mood === 'listening' ? 1 + Math.min(level, 1) * 0.12 : 1;
  return (
    <svg
      className={`mascot mascot-${mood}`}
      width={size}
      height={size}
      viewBox="0 0 40 40"
      role="img"
      aria-label="Parley"
      style={{ transform: `scale(${scale})` }}
    >
      <defs>
        <linearGradient id="pipBody" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6fe3d2" />
          <stop offset="1" stopColor="#2aa897" />
        </linearGradient>
      </defs>
      <path d="M8 6h24a6 6 0 0 1 6 6v12a6 6 0 0 1-6 6H19l-7 6v-6H8a6 6 0 0 1-6-6V12a6 6 0 0 1 6-6z" fill="url(#pipBody)" />
      <g className="pip-eyes" fill="#0e1a1c">
        {mood === 'happy' ? (
          <>
            <path d="M12.5 18.5q2.5-3 5 0" stroke="#0e1a1c" strokeWidth="2.2" fill="none" strokeLinecap="round" />
            <path d="M22.5 18.5q2.5-3 5 0" stroke="#0e1a1c" strokeWidth="2.2" fill="none" strokeLinecap="round" />
          </>
        ) : (
          <>
            <ellipse className="pip-eye" cx="15" cy="18" rx="2.4" ry={mood === 'alert' ? 3.2 : 2.8} />
            <ellipse className="pip-eye" cx="25" cy="18" rx="2.4" ry={mood === 'alert' ? 3.2 : 2.8} />
          </>
        )}
      </g>
      {mood === 'listening' && <circle cx="20" cy="24.5" r="1.6" fill="#0e1a1c" />}
    </svg>
  );
}
