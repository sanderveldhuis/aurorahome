function isObject(payload) {
    return typeof payload === 'object' && payload !== null;
}
export function isMeterReading(payload) {
    return isObject(payload) &&
        typeof payload.timestamp === 'number' &&
        typeof payload.importW === 'number' &&
        typeof payload.exportW === 'number' &&
        Array.isArray(payload.phasesW) && payload.phasesW.length === 3;
}
export function isGroupsReading(payload) {
    return isObject(payload) && typeof payload.timestamp === 'number' && Array.isArray(payload.groups);
}
export function isPresenceReading(payload) {
    return isObject(payload) && typeof payload.timestamp === 'number' && Array.isArray(payload.persons);
}
export function isClimateReading(payload) {
    return isObject(payload) && typeof payload.timestamp === 'number' && typeof payload.intervalMs === 'number' && Array.isArray(payload.rooms);
}
export function isSnapshot(payload) {
    return isObject(payload) && typeof payload.timestamp === 'number' && isObject(payload.sources) && Array.isArray(payload.alerts);
}
export function isHouseMsg(payload) {
    return isObject(payload) &&
        typeof payload.version === 'string' &&
        typeof payload.mainFuse === 'number' &&
        Array.isArray(payload.groups) && Array.isArray(payload.persons);
}
export function isLiveMessage(payload) {
    return isObject(payload) &&
        ((payload.type === 'snapshot' && isSnapshot(payload.snapshot)) || (payload.type === 'history' && Array.isArray(payload.points)));
}
