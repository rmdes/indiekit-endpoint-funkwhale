import { FunkwhaleClient } from "./funkwhale-client.js";
import { getCoverUrl, getArtistName } from "./utils.js";
import { getAllStats } from "./stats.js";

const STATS_CACHE_TTL = 3_600_000; // 1 hour

/**
 * Statistics, kept because counting them reads the whole listening history
 * @type {{stats: Promise<object>, expires: number}|undefined}
 */
let cache;

/**
 * Get the listenings collection, if Indiekit has a database
 * @param {object} application - Application instance
 * @returns {object|undefined} Collection
 */
export function getListeningsCollection(application) {
  return application.collections?.get("listenings");
}

/**
 * Get statistics, counted again after a sync saved something, or an hour
 * @param {object} collection - Listenings collection
 * @param {object} [limits] - Limits for top lists
 * @returns {Promise<object>} Stats
 */
export async function getStats(collection, limits) {
  if (!cache || cache.expires <= Date.now()) {
    const stats = getAllStats(collection, limits);
    cache = { stats, expires: Date.now() + STATS_CACHE_TTL };
    stats.catch(() => {
      if (cache?.stats === stats) cache = undefined;
    });
  }
  return cache.stats;
}

/**
 * Start background sync process
 * @param {object} application - Application instance
 * @param {object} options - Plugin options
 * @returns {Function} Stops the process
 */
export function startSync(application, options) {
  const run = () =>
    runSync(application, options).catch((error) => {
      console.error("[Funkwhale] Sync error:", error.message);
    });

  // The database opens after plugins initialise, so look for it at each run
  const initial = setTimeout(run, 5000);
  const recurring = setInterval(run, options.syncInterval || 300_000);

  return () => {
    clearTimeout(initial);
    clearInterval(recurring);
  };
}

/**
 * Run a single sync operation
 * @param {object} application - Application instance
 * @param {object} options - Plugin options
 * @returns {Promise<object>} - Sync result
 */
export async function runSync(application, options) {
  const collection = getListeningsCollection(application);
  if (!collection) {
    console.log("[Funkwhale] No database available, skipping sync");
    return { synced: 0, error: "No database" };
  }

  if (!options.instanceUrl || !options.token) {
    console.log("[Funkwhale] No instance or token configured, skipping sync");
    return { synced: 0, error: "Not configured" };
  }

  const client = new FunkwhaleClient({
    instanceUrl: options.instanceUrl,
    token: options.token,
    username: options.username,
    cacheTtl: 0, // Always ask for the latest
  });

  try {
    const result = await syncListenings(collection, client);
    if (result.synced > 0) cache = undefined;
    return result;
  } catch (error) {
    if (error.status === 404) {
      console.warn(
        "[Funkwhale] Remote API endpoint not found; skipping sync. Check FUNKWHALE_INSTANCE points to your Funkwhale server root URL."
      );
      return { synced: 0, error: "Not Found" };
    }
    throw error;
  }
}

/**
 * Convert legacy Date-typed listenedAt/syncedAt values to ISO strings
 *
 * Listenings synced before 1.0.10 stored Date objects. MongoDB sorts every
 * Date above every string, so the "latest listening" lookup kept returning the
 * last legacy record and each sync refetched everything since then.
 * Reads the listenings only if some are not strings yet.
 * @param {object} collection - listenings collection
 */
export async function migrateLegacyDates(collection) {
  const string = { $type: "string" };
  const [total, converted] = await Promise.all([
    collection.countDocuments({}),
    collection.countDocuments({ listenedAt: string, syncedAt: string }),
  ]);
  if (total === converted) return;

  for (const doc of await collection.find().toArray()) {
    const dates = ["listenedAt", "syncedAt"]
      .filter((field) => doc[field] instanceof Date)
      .map((field) => [field, doc[field].toISOString()]);
    if (dates.length === 0) continue;
    await collection.updateOne(
      { funkwhaleId: doc.funkwhaleId },
      { $set: Object.fromEntries(dates) },
    );
  }
}

/**
 * Save new listenings to the database
 * @param {object} collection - Listenings collection
 * @param {FunkwhaleClient} client - Funkwhale API client
 * @returns {Promise<object>} - Sync result
 */
export async function syncListenings(collection, client) {
  // Must run before the latest lookup below, see migrateLegacyDates()
  await migrateLegacyDates(collection);

  const [latest] = await collection
    .find()
    .sort({ listenedAt: -1 })
    .limit(1)
    .toArray();

  // First sync: get all
  const newListenings = latest
    ? await client.getNewListenings(new Date(latest.listenedAt))
    : await client.getAllListenings();

  const docs = [];
  for (const listening of newListenings) {
    try {
      docs.push(transformListening(listening));
    } catch (error) {
      console.warn(
        "[Funkwhale] Skipping malformed listening during sync:",
        error.message,
      );
    }
  }

  // Oldest first: the next sync starts from the latest one saved, so a sync
  // that stops halfway must not leave a gap before it
  docs.sort((a, b) => (a.listenedAt < b.listenedAt ? -1 : 1));
  for (const doc of docs) {
    await collection.replaceOne({ funkwhaleId: doc.funkwhaleId }, doc, {
      upsert: true,
    });
  }

  if (docs.length > 0) console.log(`[Funkwhale] Synced ${docs.length} listenings`);
  return { synced: docs.length };
}

/**
 * Transform Funkwhale listening to our schema
 * @param {object} listening - Funkwhale listening object
 * @returns {object} - Transformed document
 */
function transformListening(listening) {
  const track = listening.track || {};
  const artist = track.artist_credit?.[0]?.artist;
  const album = track.album || null;
  const upload = Array.isArray(track.uploads) ? track.uploads[0] : null;

  const stableListeningId =
    listening.fid ||
    [
      track?.fid || track?.id || "unknown-track",
      listening.creation_date || "unknown-date",
    ].join(":");

  return {
    funkwhaleId: stableListeningId,
    listeningFid: listening.fid || null,
    trackId: track.id ?? null,
    trackTitle: track.title ?? null,
    trackFid: track.fid ?? null,
    artistName: artist?.name || getArtistName(track),
    artistId: artist?.id || null,
    albumTitle: album?.title || null,
    albumId: album?.id || null,
    coverUrl: getCoverUrl(track),
    duration: upload?.duration || 0,
    listenedAt: new Date(listening.creation_date).toISOString(),
    syncedAt: new Date().toISOString(),
  };
}
