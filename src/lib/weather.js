export function describeWeather(code, isDay) {
    const night = isDay === 0;
    if (code === 0)
        return {
            description: 'Despejado',
            iconFile: night ? 'clear-night.svg' : 'clear-day.svg',
        };
    if (code === 1)
        return {
            description: 'Despejado',
            iconFile: night ? 'clear-night.svg' : 'clear-day.svg',
        };
    if (code === 2)
        return {
            description: 'Parc. nublado',
            iconFile: night ? 'partly-cloudy-night.svg' : 'partly-cloudy-day.svg',
        };
    if (code === 3)
        return {description: 'Nublado', iconFile: 'overcast.svg'};
    if (code === 45 || code === 48)
        return {description: 'Niebla', iconFile: 'fog.svg'};
    if (code >= 51 && code <= 57)
        return {description: 'Llovizna', iconFile: 'drizzle.svg'};
    if (code >= 61 && code <= 67)
        return {description: 'Lluvia', iconFile: 'rain.svg'};
    if (code >= 71 && code <= 77)
        return {description: 'Nieve', iconFile: 'snow.svg'};
    if (code >= 80 && code <= 82)
        return {description: 'Chubascos', iconFile: 'rain.svg'};
    if (code === 85 || code === 86)
        return {description: 'Nieve', iconFile: 'snow.svg'};
    if (code === 95 || code === 96 || code === 99)
        return {description: 'Tormenta', iconFile: 'storm.svg'};
    return {description: 'Clima', iconFile: 'cloudy.svg'};
}
