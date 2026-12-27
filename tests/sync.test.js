import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";

import FunkwhaleEndpoint from "../index.js";
import { dashboardController } from "../lib/controllers/dashboard.js";
import { favoritesController } from "../lib/controllers/favorites.js";
import { listeningsController } from "../lib/controllers/listenings.js";
import { nowPlayingController } from "../lib/controllers/now-playing.js";
import { statsController } from "../lib/controllers/stats.js";
import { FunkwhaleClient } from "../lib/funkwhale-client.js";
import { runSync } from "../lib/sync.js";
import { call, createApplication } from "./support/database.js";

const DAY = 24 * 60 * 60 * 1000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();

const listening = (id, date, track = {}) => ({
  id,
  fid: `https://fw.example/l/${id}`,
  creation_date: date,
  track: {
    id,
    title: `Track ${id}`,
    fid: `https://fw.example/t/${id}`,
    artist_credit: [{ artist: { id: 1, name: "Ada" } }],
    album: { id: 7, title: "Engines" },
    uploads: [{ duration: 60 }],
    ...track,
  },
});

const saved = (id, listenedAt, more = {}) => ({
  funkwhaleId: `https://fw.example/l/${id}`,
  trackId: id,
  trackTitle: `Track ${id}`,
  artistId: 1,
  artistName: "Ada",
  albumId: 7,
  albumTitle: "Engines",
  coverUrl: null,
  duration: 60,
  listenedAt,
  syncedAt: ago(0),
  ...more,
});

const realFetch = globalThis.fetch;
let requests;
let history;

beforeEach(() => {
  new FunkwhaleClient().clearCache();
  requests = [];
  history = [];
  globalThis.fetch = async (url) => {
    requests.push(new URL(url));
    if (history instanceof Response) return history.clone();
    return Response.json({
      count: history.length,
      next: null,
      previous: null,
      results: history,
    });
  };
  mock.method(console, "log", () => {});
  mock.method(console, "warn", () => {});
  mock.method(console, "error", () => {});
});
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.restoreAll();
});

const options = {
  instanceUrl: "https://fw.example",
  token: "secret",
  username: "ada",
  cacheTtl: 900_000,
  limits: { topArtists: 2, topAlbums: 2 },
};
const setUp = (listenings = []) => {
  const application = createApplication({ listenings });
  application.funkwhaleConfig = options;
  application.funkwhaleEndpoint = "/funkwhale";
  return application;
};
const docs = (application) => application.collections.get("listenings").docs;

test("saves the listening history, then only what is new", async () => {
  const application = setUp();
  history = [listening(2, ago(DAY)), listening(1, ago(2 * DAY))];
  assert.equal((await runSync(application, options)).synced, 2);

  history = [listening(3, ago(1000)), ...history];
  assert.equal((await runSync(application, options)).synced, 1);
  assert.equal(docs(application).length, 3);
});

test("saves the oldest first, so that an interrupted sync resumes", async () => {
  const application = setUp();
  history = [listening(2, ago(DAY)), listening(1, ago(2 * DAY))];
  await runSync(application, options);
  assert.deepEqual(docs(application).map((doc) => doc.trackId), [1, 2]);
});

test("saves a track without album, artist, cover or upload", async () => {
  const application = setUp();
  history = [
    { fid: "x", creation_date: ago(1), track: { title: "Bare" } },
    { fid: "broken", creation_date: "?" },
  ];
  assert.equal((await runSync(application, options)).synced, 1);
  assert.equal(docs(application)[0].trackId, null);
});

test("converts the Date objects of old versions before looking for the latest", async () => {
  const application = setUp([
    saved(1, ago(DAY)),
    saved(2, new Date(Date.now() - 9 * DAY), { syncedAt: new Date() }),
  ]);
  history = [listening(3, ago(1000)), listening(1, ago(DAY + 5000))];
  assert.equal((await runSync(application, options)).synced, 1);
  for (const doc of docs(application)) {
    assert.equal(typeof doc.listenedAt, "string");
    assert.equal(typeof doc.syncedAt, "string");
  }
});

test("syncs nothing without a database, or without an instance and token", async () => {
  assert.equal((await runSync({}, options)).synced, 0);
  assert.equal((await runSync(setUp(), { ...options, token: "" })).synced, 0);
  assert.equal(requests.length, 0);
});

test("asks for the owner's listenings only", async () => {
  await runSync(setUp(), { ...options, username: "" });
  assert.equal(requests[0].searchParams.get("scope"), "me");
});

test("statistics", async () => {
  const application = setUp([
    saved(1, ago(1000)),
    saved(1, ago(2000), { funkwhaleId: "b" }),
    saved(2, ago(10 * DAY), { artistId: 2, artistName: "Bob", albumId: null }),
    saved(3, ago(100 * DAY), { artistId: 3, artistName: "Cy", albumId: 9 }),
    saved(4, ago(100 * DAY), { artistId: null, albumId: null }),
  ]);
  await runSync(application, options);
  const { body } = await call(statsController.api, application);

  assert.deepEqual(body.summary.all, {
    totalPlays: 5,
    totalDuration: 300,
    uniqueTracks: 4,
    uniqueArtists: 3,
    uniqueAlbums: 2,
    totalDurationFormatted: "5 minutes",
  });
  assert.equal(body.summary.month.totalPlays, 3);
  assert.equal(body.summary.week.totalPlays, 2);
  assert.deepEqual(body.topArtists.all, [
    { _id: 1, name: "Ada", playCount: 2, totalDuration: 120 },
    { _id: 2, name: "Bob", playCount: 1, totalDuration: 60 },
  ]);
  assert.deepEqual(body.topAlbums.week, [
    {
      _id: 7,
      title: "Engines",
      artist: "Ada",
      coverUrl: null,
      playCount: 2,
      totalDuration: 120,
    },
  ]);
  const plays = body.trends.reduce((sum, { count }) => sum + count, 0);
  assert.equal(plays, 3);
  assert.deepEqual(body.trends[0], {
    date: ago(10 * DAY).slice(0, 10),
    count: 1,
    duration: 60,
  });

  const trends = await call(statsController.apiTrends, application, {
    query: { days: "5" },
  });
  assert.equal(trends.body.days, 5);
  assert.equal(trends.body.trends.at(-1).date, ago(1000).slice(0, 10));
});

test("reads the whole history once, until something new is saved", async () => {
  const application = setUp([saved(1, ago(DAY))]);
  await runSync(application, options);
  const collection = application.collections.get("listenings");
  const find = mock.method(collection, "find");
  const reads = () =>
    find.mock.calls.filter(({ arguments: [query] }) => !query).length;

  await call(statsController.api, application);
  await call(statsController.api, application);
  await runSync(application, options);
  const before = reads();
  history = [listening(2, ago(1000))];
  await runSync(application, options);
  const { body } = await call(statsController.api, application);
  assert.equal(body.summary.all.totalPlays, 2);
  assert.ok(reads() > before);
  const after = reads();
  await call(statsController.api, application);
  assert.equal(reads(), after);
});

test("answers 503 without a database", async () => {
  const application = { funkwhaleConfig: options };
  for (const handler of [statsController.api, statsController.apiTrends]) {
    assert.equal((await call(handler, application)).statusCode, 503);
  }
});

test("shares Funkwhale's answers between requests", async () => {
  const application = setUp();
  history = [listening(1, ago(1000))];
  for (const { api } of [nowPlayingController, listeningsController]) {
    requests = [];
    assert.equal((await call(api, application)).statusCode, 200);
    await call(api, application);
    assert.equal(requests.length, 1);
  }
});

test("passes an error of Funkwhale on, instead of an empty list", async () => {
  history = Response.json({ detail: "Not found." }, { status: 404 });
  for (const { api } of [
    nowPlayingController,
    listeningsController,
    favoritesController,
  ]) {
    const { statusCode, body } = await call(api, setUp());
    assert.equal(statusCode, 404);
    assert.equal(body.error, "Funkwhale: Not found.");
  }
  history = new Response("<h1>Bad gateway</h1>", { status: 502 });
  const { statusCode, body } = await call(listeningsController.api, setUp());
  assert.equal(statusCode, 502);
  assert.equal(body.error, "Funkwhale: 502");
});

test("syncs on demand", async () => {
  const application = setUp();
  history = [listening(1, ago(1000))];
  const { body } = await call(dashboardController.sync, application);
  assert.equal(body.synced, 1);
});

test("links to a public page only where there can be one", async () => {
  const application = setUp();
  history = [];
  let { body } = await call(dashboardController.get, application);
  assert.equal(body.publicUrl, undefined);
  application.funkwhaleEndpoint = "/funkwhaleapi";
  ({ body } = await call(dashboardController.get, application));
  assert.equal(body.publicUrl, "/funkwhale");
});

test("starts without a database, and stops", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const application = {};
  const added = [];
  const plugin = new FunkwhaleEndpoint(options);
  plugin.init({
    config: { application },
    addEndpoint() {},
    addCollection: (...parameters) => added.push(parameters),
    get database() {
      throw new Error("Not open yet");
    },
  });
  assert.equal(added[0][0], "listenings");
  assert.deepEqual(added[0][1][0], { key: { funkwhaleId: 1 }, unique: true });
  // SQLite only has ascending indexes
  for (const { key } of added[0][1]) assert.deepEqual(Object.values(key), [1]);

  let looked = 0;
  application.collections = { get: () => void looked++ };
  t.mock.timers.tick(5000);
  assert.equal(looked, 1);
  plugin.destroy();
  t.mock.timers.tick(3_600_000);
  assert.equal(looked, 1);
});
