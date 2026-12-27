import { api } from 'glidelite/frontend';
import {
  useEffect,
  useState
} from 'react';
import {
  type HouseMsg,
  isHouseMsg
} from '../../shared/types.ts';
import Alerts from './components/Alerts.tsx';
import Climate from './components/Climate.tsx';
import Groups from './components/Groups.tsx';
import Phases from './components/Phases.tsx';
import PowerFlow from './components/PowerFlow.tsx';
import Presence from './components/Presence.tsx';
import Today from './components/Today.tsx';
import Trend from './components/Trend.tsx';
import useLive from './hooks/useLive.ts';

function App() {
  const { snapshot, history, connected } = useLive();
  const [house, setHouse] = useState<HouseMsg | null>(null);

  useEffect(() => {
    api.get({ path: '/house', responseType: 'json', timeout: 3000 }).then(payload => {
      if (isHouseMsg(payload)) {
        setHouse(payload);
      }
    }).catch(() => setHouse(null));
  }, []);

  const simulated = snapshot !== null && Object.entries(snapshot.sources).filter(([, source]) => source === 'simulated').map(([name]) => name);

  return (
    <main>
      <header>
        <h1>AuroraHome</h1>
        <div className='status'>
          {simulated !== false && simulated.length > 0 && <span className='badge'>simulated: {simulated.join(', ')}</span>}
          <span className={`dot ${connected ? 'on' : ''}`} title={connected ? 'Live' : 'Disconnected'} />
        </div>
      </header>
      {snapshot === null || house === null
        ? <p className='muted'>Waiting for live data…</p>
        : (
          <div className='layout'>
            <PowerFlow snapshot={snapshot} />
            <Alerts snapshot={snapshot} />
            <Groups snapshot={snapshot} />
            <Presence snapshot={snapshot} />
            <Climate snapshot={snapshot} />
            <Phases snapshot={snapshot} mainFuse={house.mainFuse} />
            <Today snapshot={snapshot} />
            <Trend points={history} />
          </div>
        )}
    </main>
  );
}

export default App;
