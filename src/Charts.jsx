// The charts the results show, drawn as plain SVG: a value over time, its fall from the highest value so far, how much of
// the mix could be traded, and the range of futures by year. No
// chart library: the app loads nothing it does not carry.
const W = 900, H = 260, PAD = { l: 78, r: 12, t: 10, b: 24 };

function scale(lo, hi, a, b) {
  const span = hi - lo || 1;
  return (v) => a + ((v - lo) / span) * (b - a);
}

function Axis({ lo, hi, y, format, log }) {
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((k) => (log ? lo * (hi / lo) ** k : lo + k * (hi - lo)));
  return ticks.map((v, i) => (
    <g key={i}>
      <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className="grid" />
      <text x={PAD.l - 6} y={y(v) + 4} textAnchor="end" className="tick">{format(v)}</text>
    </g>
  ));
}

// a daily series; `log`: equal distances up the chart are equal percentages, as on the website
export function Line({ days, values, format, log = false, testid = "curve" }) {
  if (!values?.length) return null;
  const lo = Math.min(...values), hi = Math.max(...values);
  const x = scale(0, values.length - 1, PAD.l, W - PAD.r);
  const at = log && lo > 0 ? Math.log : (v) => v, up = scale(at(lo), at(hi), H - PAD.b, PAD.t), y = (v) => up(at(v));
  const step = Math.max(1, Math.floor(values.length / 900));
  let d = "";
  for (let i = 0; i < values.length; i += step) d += `${i ? "L" : "M"}${x(i).toFixed(1)},${y(values[i]).toFixed(1)}`;
  d += `L${x(values.length - 1).toFixed(1)},${y(values.at(-1)).toFixed(1)}`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" data-testid={testid} role="img">
      <Axis lo={lo} hi={hi} y={y} format={format} log={log && lo > 0} />
      <path d={d} className="line" />
      <text x={PAD.l} y={H - 6} className="tick">{days[0]}</text>
      <text x={W - PAD.r} y={H - 6} textAnchor="end" className="tick">{days.at(-1)}</text>
    </svg>
  );
}

// how far each value is below the highest one so far: 0 at a new high, -0.25 a quarter below it
export function falls(values) {
  let top = -Infinity;
  return values.map((v) => { top = Math.max(top, v); return top > 0 ? Math.max(-1, v / top - 1) : 0; });
}

// how the mix's three parts change over time: `t` the core's `tradable`, `last` the last day, `words` each part's name
export const PARTS = ["traded", "simulated", "filled"];
export function Shares({ t, last, words, format }) {
  const at = (d) => Date.parse(`${d}T00:00:00Z`), first = at(t.steps[0].from), whole = at(last) - first;
  const x = (d) => ((at(d) - first) / whole) * W;
  return (
    <>
      <svg viewBox={`0 0 ${W} 60`} preserveAspectRatio="none" className="shares" data-testid="tradable-chart" role="img">
        {t.steps.map((s, i) => {
          const end = t.steps[i + 1]?.from ?? last;
          let y = 60;
          return PARTS.map((k) => {
            const h = s[k] * 60;
            y -= h;
            return h > 0.01 && <rect key={`${i}-${k}`} x={x(s.from)} y={y} width={x(end) - x(s.from)} height={h} className={`part-${k}`}>
              <title>{`${s.from}: ${format(s[k])} ${words[k]}`}</title></rect>;
          });
        })}
      </svg>
      <p className="mute">{t.steps[0].from} – {last}: {PARTS.map((k) => <span key={k} className="key"><i className={`part-${k}`} />{words[k]}</span>)}</p>
    </>
  );
}

// fan: [{year, q: [5th, 25th, 50th, 75th, 95th], ruined, withdrawal}]
export function Fan({ fan, format }) {
  if (!fan?.length) return null;
  const hi = Math.max(...fan.map((a) => a.q[3])) * 1.05;        // to the 75th: the 95th would flatten the rest
  const x = scale(0, fan.length - 1, PAD.l, W - PAD.r), y = scale(0, hi, H - PAD.b, PAD.t);
  const path = (k) => fan.map((a, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(Math.min(a.q[k], hi)).toFixed(1)}`).join("");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" data-testid="fan" role="img">
      <Axis lo={0} hi={hi} y={y} format={format} />
      {[0, 1, 3, 4].map((k) => <path key={k} d={path(k)} className="band" />)}
      <path d={path(2)} className="line" />
      <text x={PAD.l} y={H - 6} className="tick">0</text>
      <text x={W - PAD.r} y={H - 6} textAnchor="end" className="tick">{fan.at(-1).year}</text>
    </svg>
  );
}
