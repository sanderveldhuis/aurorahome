import { type Snapshot } from '../../../shared/types.ts';
import { formatDuration } from '../format.ts';

function humidityLabel(humidity: number): string | null {
  if (humidity < 35) {
    return 'dry';
  }
  return humidity > 65 ? 'humid' : null;
}

function temperatureClass(temperature: number): string {
  if (temperature < 17) {
    return 'cold';
  }
  return temperature > 25 ? 'warm' : '';
}

function Climate({ snapshot }: { snapshot: Snapshot; }) {
  const rooms = snapshot.climate?.rooms ?? [];
  const intervalMin = snapshot.climate === null ? null : Math.round(snapshot.climate.intervalMs / 60000);
  // One missed poll is tolerated, battery sensors and Wi-Fi hiccups make the odd late reading normal
  const staleAfterMs = (snapshot.climate?.intervalMs ?? 0) * 2;

  return (
    <section className='card'>
      <h2>
        Climate{' '}
        <span className='hint'>
          {snapshot.climate === null ? '' : `every ${String(intervalMin)} min · updated ${formatDuration(snapshot.timestamp - snapshot.climate.timestamp)}${snapshot.timestamp - snapshot.climate.timestamp < 60000 ? '' : ' ago'}`}
        </span>
      </h2>
      <div className='rooms'>
        {rooms.map(room => {
          const stale = room.updatedAt === null || snapshot.timestamp - room.updatedAt > staleAfterMs;
          const label = room.humidity === null ? null : humidityLabel(room.humidity);
          return (
            <div className={`room ${stale ? 'stale' : ''}`} key={room.id} title={room.updatedAt === null ? 'No reading yet' : `Last reading ${new Date(room.updatedAt).toLocaleTimeString()}`}>
              <span className='label'>{room.name}</span>
              <span className={`value ${room.temperatureC === null ? '' : temperatureClass(room.temperatureC)}`}>
                {room.temperatureC === null ? '—' : `${room.temperatureC.toFixed(1)} °C`}
              </span>
              <span className={`sub ${label ?? ''}`}>
                {room.humidity === null ? '— %' : `${String(Math.round(room.humidity))} %`}
                {label !== null && ` · ${label}`}
                {stale && room.updatedAt !== null && ` · ${formatDuration(snapshot.timestamp - room.updatedAt)} old`}
                {room.updatedAt === null && ' · offline'}
              </span>
            </div>
          );
        })}
        {rooms.length === 0 && <p className='muted'>No climate data yet</p>}
      </div>
    </section>
  );
}

export default Climate;
