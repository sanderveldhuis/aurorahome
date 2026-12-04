import { type Snapshot } from '../../../shared/types.ts';
import { formatW } from '../format.ts';

function Groups({ snapshot }: { snapshot: Snapshot; }) {
  const groups = snapshot.groups?.groups ?? [];
  const consumers = groups.filter(g => g.role === 'consumer').sort((a, b) => (b.powerW ?? -1) - (a.powerW ?? -1));
  const unaccounted = snapshot.balance?.unaccountedW ?? null;
  const scale = Math.max(1, snapshot.balance?.homeW ?? 0, ...consumers.map(g => g.powerW ?? 0));

  return (
    <section className='card'>
      <h2>
        Groups <span className='hint'>where the power goes</span>
      </h2>
      {consumers.map(g => (
        <div className='row' key={g.id}>
          <span className='row-name'>
            {g.name} <span className='hint'>{g.phase}</span>
          </span>
          <div className='bar'>
            <div className='bar-fill' style={{ width: `${String(((g.powerW ?? 0) / scale) * 100)}%` }} />
          </div>
          <span className={`row-value ${g.powerW === null ? 'muted' : ''}`}>{g.powerW === null ? 'offline' : formatW(g.powerW)}</span>
        </div>
      ))}
      {unaccounted !== null && (
        <div className='row unaccounted' title='Meter total minus every group meter: appliances without a meter, or a meter that is off'>
          <span className='row-name'>Unaccounted</span>
          <div className='bar'>
            <div className='bar-fill' style={{ width: `${String((Math.max(0, unaccounted) / scale) * 100)}%` }} />
          </div>
          <span className='row-value'>{formatW(unaccounted)}</span>
        </div>
      )}
      {groups.length === 0 && <p className='muted'>No group measurements yet</p>}
    </section>
  );
}

export default Groups;
