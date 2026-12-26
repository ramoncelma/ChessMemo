// Two pieces on a corner of a board, for the panel that opens the home screen. Drawn here
// so that it's there offline and in both themes. Decorative.

const W = 23; // half a square, across and down
const H = 12.5;
const TOP = 62;

const squares = Array.from({ length: 16 }, (_, i) => {
  const [r, c] = [Math.floor(i / 4), i % 4];
  const [x, y] = [100 + (c - r) * W, TOP + (c + r) * H];
  return { dark: (r + c) % 2 === 1, d: `M${x} ${y}l${W} ${H}l${-W} ${H}l${-W} ${-H}z` };
});

function Base({ fill, top }: { fill: string; top: string }) {
  return (
    <>
      <ellipse cx="7" cy="1" rx="23" ry="7" fill="#2a2150" opacity="0.18" />
      <path d="M-17-9v6a17 6.5 0 0 0 34 0v-6z" fill={fill} />
      <ellipse cy="-9" rx="17" ry="6.5" fill={top} />
    </>
  );
}

export function HeroArt() {
  return (
    <svg className="hero-art" viewBox="0 0 200 176" aria-hidden="true">
      <defs>
        <linearGradient id="ha-pearl">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.45" stopColor="#f3f0ff" />
          <stop offset="1" stopColor="#b9b2e0" />
        </linearGradient>
        <radialGradient id="ha-pearl-ball" cx="0.35" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.5" stopColor="#f1edff" />
          <stop offset="1" stopColor="#aea6dc" />
        </radialGradient>
        <linearGradient id="ha-plum">
          <stop offset="0" stopColor="#c3a2ff" />
          <stop offset="0.4" stopColor="#8a63ee" />
          <stop offset="1" stopColor="#4a2fae" />
        </linearGradient>
        <linearGradient id="ha-square" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#a99bf0" />
          <stop offset="1" stopColor="#f0a5cb" />
        </linearGradient>
      </defs>
      <path d={`M8 ${TOP + 4 * H}v9l92 ${4 * H}l92 ${-4 * H}v-9l-92 ${4 * H}z`} fill="#8478c8" />
      {squares.map((s) => (
        <path key={s.d} d={s.d} fill={s.dark ? "url(#ha-square)" : "#fbf9ff"} />
      ))}
      <g transform="translate(100 104)">
        <Base fill="url(#ha-plum)" top="#a883fa" />
        <path d="M-13-10C-7-20-6-34-5.5-50h11C6-34 7-20 13-10a13 4.5 0 0 1-26 0z" fill="url(#ha-plum)" />
        <ellipse cy="-50" rx="11" ry="4" fill="url(#ha-plum)" />
        <ellipse cy="-54" rx="8.5" ry="3" fill="#b294fb" />
        <path d="M0-86C14-73 13-61 6.5-54a6.5 2.2 0 0 1-13 0C-13-61-14-73 0-86z" fill="url(#ha-plum)" />
        <path d="M3-76 8-66" stroke="#3b2394" strokeWidth="2.6" strokeLinecap="round" />
        <circle cy="-88" r="4" fill="#b294fb" />
      </g>
      <g transform="translate(146 129)">
        <Base fill="url(#ha-pearl)" top="#ffffff" />
        <path d="M-13-10C-7-17-6-25-5.5-33h11C6-25 7-17 13-10a13 4.5 0 0 1-26 0z" fill="url(#ha-pearl)" />
        <ellipse cy="-33" rx="10.5" ry="3.8" fill="url(#ha-pearl)" />
        <circle cy="-44" r="11.5" fill="url(#ha-pearl-ball)" />
      </g>
    </svg>
  );
}
