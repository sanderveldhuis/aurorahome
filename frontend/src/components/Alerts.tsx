import { type Snapshot } from '../../../shared/types.ts';

function Alerts({ snapshot }: { snapshot: Snapshot; }) {
  if (snapshot.alerts.length === 0) {
    return null;
  }
  return (
    <section className='card alerts'>
      {snapshot.alerts.map(a => <div className={`alert ${a.level}`} key={a.id}>{a.message}</div>)}
    </section>
  );
}

export default Alerts;
