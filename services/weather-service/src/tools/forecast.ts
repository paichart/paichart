import { z } from 'zod';
import { weatherClient } from '../client/openweather-client.js';

export const forecastSchema = z.object({
  location: z.string().describe('City name, country code'),
  days: z.number().min(1).max(5).optional().default(5)
    .describe('Number of days to forecast (1-5)'),
  units: z.enum(['metric', 'imperial']).optional().default('metric')
});

export async function getForecast(args: z.infer<typeof forecastSchema>) {
  try {
    const forecast = await weatherClient.getForecast(args.location, args.days, args.units);

    const tempUnit = args.units === 'metric' ? '°C' : '°F';

    // Period values computed HERE, so agents quote them instead of taking maxima, averages or day counts by hand
    // (pattern source-computed-derived-claims, 2026-12-10). Thresholds are fixed and returned with the result.
    const metric = args.units === 'metric';
    const t = metric
      ? { hotDayTempMaxAtLeast: 35, coldDayTempMinAtMost: 0, highWindAtLeast: 9, lowWindAtMost: 4.5 }
      : { hotDayTempMaxAtLeast: 95, coldDayTempMinAtMost: 32, highWindAtLeast: 20, lowWindAtMost: 10 };
    const round1 = (v: number) => Math.round(v * 10) / 10;
    const dates = (f: (d: typeof forecast[number]) => boolean) => forecast.filter(f).map(d => d.date);
    const longestRun = (f: (d: typeof forecast[number]) => boolean) => {
      let best = 0; let cur = 0;
      for (const d of forecast) { cur = f(d) ? cur + 1 : 0; if (cur > best) best = cur; }
      return best;
    };
    const n = forecast.length;
    const maxDay = n ? forecast.reduce((a, d) => (d.tempMax > a.tempMax ? d : a)) : null;
    const minDay = n ? forecast.reduce((a, d) => (d.tempMin < a.tempMin ? d : a)) : null;
    const isHighWind = (d: typeof forecast[number]) => d.windSpeed >= t.highWindAtLeast;
    const isLowWind = (d: typeof forecast[number]) => d.windSpeed <= t.lowWindAtMost;
    const period = {
      days: n,
      tempUnit,
      windUnit: metric ? 'm/s' : 'mph',
      maxTemp: maxDay ? round1(maxDay.tempMax) : null,
      maxTempDate: maxDay ? maxDay.date : null,
      minTemp: minDay ? round1(minDay.tempMin) : null,
      minTempDate: minDay ? minDay.date : null,
      avgDailyMax: n ? round1(forecast.reduce((s, d) => s + d.tempMax, 0) / n) : null,
      avgDailyMin: n ? round1(forecast.reduce((s, d) => s + d.tempMin, 0) / n) : null,
      totalPrecipitationMm: round1(forecast.reduce((s, d) => s + d.precipitation, 0)),
      hotDays: dates(d => d.tempMax >= t.hotDayTempMaxAtLeast),
      coldDays: dates(d => d.tempMin <= t.coldDayTempMinAtMost),
      highWindDays: dates(isHighWind),
      lowWindDays: dates(isLowWind),
      longestHighWindRunDays: longestRun(isHighWind),
      longestLowWindRunDays: longestRun(isLowWind),
      clearDays: dates(d => d.conditions === 'Clear'),
      cloudyOrWetDays: dates(d => d.conditions !== 'Clear'),
      thresholds: t,
      method: 'computed by weather-service over the days returned; a day\'s windSpeed and conditions are its first forecast slot; lists are dates; counts are list lengths below',
      counts: {} as Record<string, number>
    };
    period.counts = {
      hotDays: period.hotDays.length, coldDays: period.coldDays.length, highWindDays: period.highWindDays.length,
      lowWindDays: period.lowWindDays.length, clearDays: period.clearDays.length, cloudyOrWetDays: period.cloudyOrWetDays.length
    };

    return {
      success: true,
      data: forecast,
      period,
      summary: `${args.days}-day forecast for ${args.location}:\n` +
        forecast.map(day =>
          `${day.date}: ${day.tempMin}-${day.tempMax}${tempUnit}, ${day.description}`
        ).join('\n')
    };
  } catch (error: any) {
    return {
      success: false,
      error: error.message
    };
  }
}
