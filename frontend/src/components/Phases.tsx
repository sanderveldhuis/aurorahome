import { type Snapshot } from '../../../shared/types.ts';
import { formatW } from '../format.ts';

function Phases({ snapshot, mainFuse }: { snapshot: Snapshot; mainFuse: number; }) {
  return (
    <section className='card'>
      <h2>
        Phases <span className='hint'>main fuse {mainFuse} A</span>
      </h2>
      {[0, 1, 2].map(i => {
        const power = snapshot.meter?.phasesW[i] ?? null;
        const voltage = snapshot.meter?.voltagesV[i] ?? null;
        // Prefer the computed current: DSMR reports whole amperes only
        const current = power !== null ? Math.abs(power) / (voltage ?? 230) : null;
        const load = current === null ? 0 : Math.min(1, current / mainFuse);
        return (
          <div className='row' key={i}>
            <span className='row-name'>L{i + 1}</span>
            <div className='bar'>
              <div className={`bar-fill ${power !== null && power < 0 ? 'export' : ''} ${load > 0.8 ? 'danger' : ''}`} style={{ width: `${String(load * 100)}%` }} />
            </div>
            <span className='row-value'>
              {formatW(power)} · {current === null ? '—' : `${current.toFixed(1)} A`} · {voltage === null ? '—' : `${voltage.toFixed(0)} V`}
            </span>
          </div>
        );
      })}
    </section>
  );
}

export default Phases;
