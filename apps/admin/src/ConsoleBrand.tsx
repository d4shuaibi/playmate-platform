// 同一套波纹用于登录页和经营数据条，纯 SVG 不依赖外部图片。
export function Waves() {
  return (
    <svg className="ld-waves" viewBox="0 0 1000 220" preserveAspectRatio="none" aria-hidden="true">
      {Array.from({ length: 38 }, (_, i) => (
        <path
          key={i}
          d={`M-50 ${190 + i * 3} C230 ${30 + i * 7} 370 ${330 - i * 3} 620 ${127 + i * 2} S865 ${-62 + i * 6} 1070 ${120 - i * 4}`}
          fill="none"
          stroke={i % 4 === 0 ? "#9eeaff" : "#c0aaff"}
          strokeWidth=".9"
          opacity={0.22 + i * 0.009}
        />
      ))}
    </svg>
  );
}

export function Brand() {
  return (
    <div className="ld-brand">
      <svg viewBox="0 0 44 44" fill="none" aria-hidden="true">
        <rect width="44" height="44" rx="13" fill="url(#ld-icon)" />
        <path fill="#fff" d="M7 29 18 10h7L14 29zm10 5 11-19h7L24 34z" />
        <path d="m27 34 5-9 5 9z" fill="#94f6ff" />
        <defs>
          <linearGradient id="ld-icon" x2="1" y2="1">
            <stop stopColor="#9b89ff" />
            <stop offset="1" stopColor="#5137eb" />
          </linearGradient>
        </defs>
      </svg>
      <div>
        澜动电竞<small>LANDONG ESPORTS</small>
      </div>
    </div>
  );
}
