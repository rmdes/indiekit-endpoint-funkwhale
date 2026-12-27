const DAY = 24 * 60 * 60 * 1000;

const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();

/**
 * Count plays and add up durations, for each value of a field
 * @param {Array<object>} listenings - Listenings
 * @param {string} key - Field to group by. Listenings without it are left out
 * @param {Function} describe - Gets what to show from the first listening
 * @param {number} limit - Number of groups to return
 * @returns {Array<object>} Groups, most played first
 */
function getTop(listenings, key, describe, limit) {
  const groups = new Map();
  for (const listening of listenings) {
    const id = listening[key] ?? null;
    if (id === null) continue;
    if (!groups.has(id)) {
      groups.set(id, {
        _id: id,
        ...describe(listening),
        playCount: 0,
        totalDuration: 0,
      });
    }
    const group = groups.get(id);
    group.playCount++;
    group.totalDuration += listening.duration || 0;
  }
  return [...groups.values()]
    .toSorted((a, b) => b.playCount - a.playCount)
    .slice(0, limit);
}

const getTopArtists = (listenings, limit) =>
  getTop(listenings, "artistId", ({ artistName }) => ({ name: artistName }), limit);

const getTopAlbums = (listenings, limit) =>
  getTop(
    listenings,
    "albumId",
    ({ albumTitle, artistName, coverUrl }) => ({
      title: albumTitle,
      artist: artistName,
      coverUrl,
    }),
    limit,
  );

function getSummary(listenings) {
  const unique = (key) =>
    new Set(listenings.map((each) => each[key] ?? null).filter((id) => id !== null))
      .size;
  return {
    totalPlays: listenings.length,
    totalDuration: listenings.reduce((sum, each) => sum + (each.duration || 0), 0),
    uniqueTracks: unique("trackId"),
    uniqueArtists: unique("artistId"),
    uniqueAlbums: unique("albumId"),
  };
}

/**
 * Get listening trends (daily counts)
 * @param {object} collection - Listenings collection
 * @param {number} days - Number of days to look back
 * @returns {Promise<Array>} Daily listening counts, oldest first
 */
export async function getListeningTrends(collection, days = 30) {
  const start = daysAgo(days).slice(0, 10);
  const listenings = await collection
    .find({ listenedAt: { $gte: start } })
    .sort({ listenedAt: 1 })
    .toArray();

  const trends = new Map();
  for (const { listenedAt, duration } of listenings) {
    const date = listenedAt.slice(0, 10);
    if (!trends.has(date)) trends.set(date, { date, count: 0, duration: 0 });
    const day = trends.get(date);
    day.count++;
    day.duration += duration || 0;
  }
  return [...trends.values()];
}

/**
 * Get all stats for all time periods
 * @param {object} collection - Listenings collection
 * @param {object} limits - Limits for top lists
 * @returns {Promise<object>} All stats
 */
export async function getAllStats(collection, limits = {}) {
  const all = await collection.find().toArray();
  const since = (days) => {
    const start = daysAgo(days);
    return all.filter(({ listenedAt }) => listenedAt >= start);
  };
  const periods = Object.entries({ all, month: since(30), week: since(7) });
  const byPeriod = (count) =>
    Object.fromEntries(periods.map(([period, each]) => [period, count(each)]));

  return {
    summary: byPeriod(getSummary),
    topArtists: byPeriod((each) => getTopArtists(each, limits.topArtists || 10)),
    topAlbums: byPeriod((each) => getTopAlbums(each, limits.topAlbums || 10)),
    trends: await getListeningTrends(collection),
  };
}
