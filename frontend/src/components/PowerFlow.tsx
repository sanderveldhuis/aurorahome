import { type Snapshot } from '../../../shared/types.ts';
import { formatW } from '../format.ts';

function PowerFlow({ snapshot }: { snapshot: Snapshot; }) {
  const b = snapshot.balance;
  const exporting = b !== null && b.gridW < 0;
  return (
    <section className='card flow'>
      <div className='flow-node solar'>
        <span className='label'>Solar</span>
        <span className='value'>{formatW(b?.productionW)}</span>
        <span className='sub'>{b?.selfConsumption != null ? `${String(Math.round(b.selfConsumption * 100))}% used at home` : 'no production'}</span>
      </div>
      <div className='flow-arrow'>→</div>
      <div className='flow-node home'>
        <span className='label'>Home</span>
        <span className='value big'>{formatW(b?.homeW)}</span>
        <span className='sub'>total consumption</span>
      </div>
      <div className={`flow-arrow ${exporting ? 'reverse' : ''}`}>{exporting ? '→' : '←'}</div>
      <div className={`flow-node grid ${exporting ? 'exporting' : ''}`}>
        <span className='label'>Grid</span>
        <span className='value'>{formatW(b === null ? null : Math.abs(b.gridW))}</span>
        <span className='sub'>{b === null ? 'no meter' : exporting ? 'exporting' : 'importing'}</span>
      </div>
    </section>
  );
}

export default PowerFlow;
