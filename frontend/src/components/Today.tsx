import { type Snapshot } from '../../../shared/types.ts';

function Today({ snapshot }: { snapshot: Snapshot; }) {
  const t = snapshot.today;
  const tiles: [string, string][] = [
    ['Imported', t === null ? '—' : `${t.importKWh.toFixed(2)} kWh`],
    ['Exported', t === null ? '—' : `${t.exportKWh.toFixed(2)} kWh`],
    ['Produced', t === null ? '—' : `${t.productionKWh.toFixed(2)} kWh`],
    ['Gas', t === null ? '—' : `${t.gasM3.toFixed(2)} m³`]
  ];
  return (
    <section className='card'>
      <h2>
        Today <span className='hint'>since midnight or the last server restart</span>
      </h2>
      <div className='tiles'>
        {tiles.map(([label, value]) => (
          <div className='tile' key={label}>
            <span className='label'>{label}</span>
            <span className='value'>{value}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

export default Today;
