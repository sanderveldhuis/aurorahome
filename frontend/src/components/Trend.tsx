import { type LivePoint } from '../../../shared/types.ts';
import { formatW } from '../format.ts';

const WIDTH = 600;
const HEIGHT = 140;

function Trend({ points }: { points: LivePoint[]; }) {
  if (points.length < 2) {
    return (
      <section className='card'>
        <h2>Last 2 hours</h2>
        <p className='muted'>Collecting data…</p>
      </section>
    );
  }
  const t0 = points[0].t;
  const span = Math.max(1, points[points.length - 1].t - t0);
  const max = Math.max(500, ...points.map(p => Math.max(p.homeW, p.productionW, Math.abs(p.gridW))));
  const min = Math.min(0, ...points.map(p => p.gridW));
  const x = (t: number) => ((t - t0) / span) * WIDTH;
  const y = (w: number) => HEIGHT - ((w - min) / (max - min)) * HEIGHT;
  const line = (pick: (p: LivePoint) => number) => points.map(p => `${x(p.t).toFixed(1)},${y(pick(p)).toFixed(1)}`).join(' ');

  return (
    <section className='card'>
      <h2>
        Last 2 hours <span className='hint'>peak {formatW(max)}</span>
      </h2>
      <svg className='trend' viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`} preserveAspectRatio='none'>
        <line x1='0' x2={WIDTH} y1={y(0)} y2={y(0)} className='zero' />
        <polyline points={line(p => p.productionW)} className='solar' />
        <polyline points={line(p => p.gridW)} className='grid' />
        <polyline points={line(p => p.homeW)} className='home' />
      </svg>
      <div className='legend'>
        <span className='home'>Home</span>
        <span className='solar'>Solar</span>
        <span className='grid'>Grid (below zero = export)</span>
      </div>
    </section>
  );
}

export default Trend;
