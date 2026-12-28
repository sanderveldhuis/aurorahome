import {} from "./types.js";
/** Combines a new poll with the previous reading: a sensor that does not answer keeps its last known values and age */
export function updateClimate(previous, values, config, now) {
    const rooms = config.rooms.map((room) => {
        const value = values.get(room.id) ?? null;
        if (value !== null && (value.temperatureC !== null || value.humidity !== null)) {
            return { id: room.id, name: room.name, temperatureC: value.temperatureC, humidity: value.humidity, updatedAt: now };
        }
        const before = previous?.rooms.find(r => r.id === room.id);
        return { id: room.id, name: room.name, temperatureC: before?.temperatureC ?? null, humidity: before?.humidity ?? null, updatedAt: before?.updatedAt ?? null };
    });
    return { timestamp: now, intervalMs: config.pollMs, rooms };
}
