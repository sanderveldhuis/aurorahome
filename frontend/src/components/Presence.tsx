import { type Snapshot } from '../../../shared/types.ts';
import { formatDuration } from '../format.ts';

function Presence({ snapshot }: { snapshot: Snapshot; }) {
  const persons = snapshot.presence?.persons ?? [];
  const homeCount = persons.filter(p => p.home).length;
  return (
    <section className='card'>
      <h2>
        Presence <span className='hint'>{persons.length === 0 ? '' : homeCount === 0 ? 'nobody home' : `${String(homeCount)} of ${String(persons.length)} home`}</span>
      </h2>
      <div className='persons'>
        {persons.map(p => (
          <div className={`person ${p.home ? 'home' : 'away'}`} key={p.name}>
            <span className='avatar'>{p.name.slice(0, 1)}</span>
            <div>
              <div>{p.name}</div>
              <div className='hint'>{p.home ? 'Home' : 'Away'} · {formatDuration(snapshot.timestamp - p.since)}</div>
            </div>
          </div>
        ))}
        {persons.length === 0 && <p className='muted'>No presence data yet</p>}
      </div>
    </section>
  );
}

export default Presence;
