import { Fragment } from "react";

export function Logo() {
  return (
    <svg
      width="34"
      height="36"
      viewBox="0 0 36 38"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M3 26V11L18 3l15 8v16L18 35 9 30V15l9-5 9 5v9l-9 5-3-2v-9l3-2 3 2v4"
        stroke="#b399ff"
        strokeWidth="3.8"
        strokeLinejoin="round"
      />
      <path
        d="M3 26V11L18 3"
        stroke="#7cf5da"
        strokeWidth="3.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}
const map = [
  "..#...G",
  "#.#.#..",
  "..#.#.#",
  ".#...#.",
  "...#...",
  ".#...#.",
  "S....#.",
];
const route = [
  [0, 6],
  [1, 6],
  [2, 6],
  [2, 5],
  [3, 5],
  [4, 5],
  [4, 4],
];
const place = (x: number, y: number) => [
  300 + (x - y) * 32,
  144 + (x + y) * 15,
];
const diamond = "0,-15 32,0 0,15 -32,0";
function Block({ wall, tint }: { wall: boolean; tint: number }) {
  const height = wall ? 42 : 0;
  return (
    <g>
      <polygon
        points={`-32,0 0,15 0,${29 + tint} -32,${14 + tint}`}
        fill="url(#left)"
      />
      <polygon
        points={`32,0 0,15 0,${29 + tint} 32,${14 + tint}`}
        fill="url(#right)"
      />
      <polygon
        points={diamond}
        fill="#7865c7"
        stroke="#9683fa"
        strokeWidth="1.3"
      />
      <polygon points="0,-12 27,0 0,12 -27,0" fill="#7766c7" />
      {wall && (
        <g transform={`translate(0 ${-height})`}>
          <polygon
            points="-32,0 0,15 0,57 -32,42"
            fill="url(#wallL)"
            stroke="#9981ec"
          />
          <polygon
            points="32,0 0,15 0,57 32,42"
            fill="url(#wallR)"
            stroke="#6f58bb"
          />
          <polygon
            points={diamond}
            fill="#c7baff"
            stroke="#efe8ff"
            strokeWidth="1.6"
          />
          <path
            d="M-31 5 0 20 31 5"
            stroke="#8872db"
            strokeWidth="1.6"
            fill="none"
          />
          <path
            d="M-19 23v6m4-2v8"
            stroke="#dfcdff"
            opacity=".55"
            strokeWidth="2"
          />
        </g>
      )}
    </g>
  );
}
export function Illustration() {
  return (
    <svg
      className="art"
      viewBox="0 0 600 465"
      role="img"
      aria-label="漂浮在星空中的紫色迷宫，起点机器人与金色终点旗"
    >
      <defs>
        <linearGradient id="left" x2="0" y2="1">
          <stop stopColor="#6e52b7" />
          <stop offset="1" stopColor="#36266d" />
        </linearGradient>
        <linearGradient id="right" x2="0" y2="1">
          <stop stopColor="#423185" />
          <stop offset="1" stopColor="#231c54" />
        </linearGradient>
        <linearGradient id="wallL" x2="0" y2="1">
          <stop stopColor="#ac95fa" />
          <stop offset="1" stopColor="#937adf" />
        </linearGradient>
        <linearGradient id="wallR" x2="0" y2="1">
          <stop stopColor="#8469d0" />
          <stop offset="1" stopColor="#493889" />
        </linearGradient>
        <radialGradient id="haze">
          <stop stopColor="#7550f6" stopOpacity=".63" />
          <stop offset="1" stopColor="#6c42ee" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="planet" x1="0" x2="1" y2="1">
          <stop stopColor="#a18aff" />
          <stop offset=".55" stopColor="#6251c5" />
          <stop offset="1" stopColor="#342967" />
        </linearGradient>
        <filter id="shine" x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
        <path
          id="star"
          d="M0 -7 1.6 -1.6 7 0 1.6 1.6 0 7 -1.6 1.6 -7 0 -1.6 -1.6Z"
        />
      </defs>
      <ellipse cx="302" cy="292" rx="346" ry="205" fill="url(#haze)" />
      {Array.from({ length: 95 }, (_, i) => (
        <circle
          key={i}
          cx={(i * 171.73 + 17) % 596}
          cy={(i * i * 47.121 + 29) % 431}
          r={i % 4 === 0 ? 1.6 : 0.95}
          fill="#ddd4ff"
          opacity={0.28 + (i % 6) * 0.11}
        />
      ))}
      {[
        [43, 187],
        [192, 136],
        [393, 49],
        [541, 199],
        [211, 389],
        [470, 352],
        [380, 115],
        [88, 346],
        [572, 96],
      ].map(([x, y], i) => (
        <use
          href="#star"
          key={i}
          transform={`translate(${x} ${y}) scale(${i % 2 ? 1 : 0.7})`}
          fill={i % 3 === 0 ? "#71ffde" : "#efe6ff"}
        />
      ))}
      <g transform="translate(505 79) rotate(-22)">
        <circle r="33" fill="url(#planet)" />
        <path
          d="M-30 -14 C-90 -10 -70 11 0 11S90 -10 30 -14 C81 -6 50 2 0 2S-81 -6 -30 -14"
          fill="#b3a7ff"
        />
        <circle cx="-8" cy="-20" r="4" fill="#e9ddff" opacity=".32" />
      </g>
      <path
        d="M37 147l65 -31m307 -32 42 -21M77 379l62 -30"
        fill="none"
        stroke="#9886f8"
        opacity=".4"
      />
      <g transform="translate(50 291) scale(.48)">
        <Block wall={true} tint={4} />
      </g>
      <g transform="translate(545 303) scale(.7)">
        <Block wall={true} tint={17} />
      </g>
      <g transform="translate(145 355) scale(.29)">
        <Block wall={true} tint={5} />
      </g>
      <g transform="translate(0 12)">
        {map.flatMap((row, y) =>
          [...row].map((cell, x) => {
            const [px, py] = place(x, y);
            return (
              <g key={y * 7 + x} transform={`translate(${px} ${py})`}>
                <Block
                  wall={cell === "#"}
                  tint={23 + ((x * 31 + y * 17) % 29)}
                />
                {cell === "G" && (
                  <g>
                    <polygon
                      points={diamond}
                      fill="#fcca62"
                      stroke="#ffe49f"
                      strokeWidth="2"
                    />
                    <ellipse rx="12" ry="5" fill="#834677" />
                    <path
                      d="M0 0V-67"
                      stroke="#fff4cd"
                      strokeWidth="4"
                      strokeLinecap="round"
                    />
                    <path
                      d="M2 -65Q17 -72 29 -65T56 -65L50 -51 56 -36Q44 -30 29 -37T2 -37Z"
                      fill="#ffb844"
                      stroke="#ffde8a"
                      strokeWidth="2"
                    />
                    <path
                      d="M2 -65Q17 -72 29 -65L29 -37Q13 -43 2 -37Z"
                      fill="#ffdd71"
                    />
                  </g>
                )}
                {cell === "S" && (
                  <g>
                    <polygon
                      points={diamond}
                      fill="#59efcd"
                      stroke="#c9fff4"
                      strokeWidth="2"
                    />
                    <ellipse
                      cy="-22"
                      rx="25"
                      ry="23"
                      fill="#73ffe4"
                      filter="url(#shine)"
                    />
                    <ellipse rx="17" ry="6" fill="#30517a" />
                    <path d="M0-43V-56" stroke="#abfff0" strokeWidth="3" />
                    <circle cy="-57" r="5" fill="#8dffe3" />
                    <rect
                      x="-14"
                      y="-24"
                      width="28"
                      height="22"
                      rx="8"
                      fill="#54d7c2"
                    />
                    <rect
                      x="-21"
                      y="-46"
                      width="43"
                      height="32"
                      rx="11"
                      fill="#bcfff1"
                      stroke="#f1fffc"
                      strokeWidth="2"
                    />
                    <rect
                      x="-13"
                      y="-38"
                      width="33"
                      height="19"
                      rx="8"
                      fill="#18344b"
                    />
                    <path
                      d="M-4 -31v5M10 -31v5"
                      stroke="#72ffe2"
                      strokeWidth="4"
                      strokeLinecap="round"
                    />
                  </g>
                )}
              </g>
            );
          }),
        )}
        {route.slice(1).map(([x, y], i) => {
          const [cx, cy] = place(x!, y!);
          const [prevX, prevY] = place(route[i]![0]!, route[i]![1]!);
          return (
            <Fragment key={i}>
              <ellipse cx={cx} cy={cy} rx="6.3" ry="3.5" fill="#88ffdf" />
              <ellipse
                cx={(cx! + prevX!) / 2}
                cy={(cy! + prevY!) / 2}
                rx="2.8"
                ry="1.8"
                fill="#caffed"
              />
            </Fragment>
          );
        })}
      </g>
    </svg>
  );
}
