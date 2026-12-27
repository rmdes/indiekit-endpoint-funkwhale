import { getListeningTrends } from "../stats.js";
import { getListeningsCollection, getStats } from "../sync.js";
import { formatTotalTime } from "../utils.js";

/**
 * Stats controller
 */
export const statsController = {
  /**
   * JSON API for all stats
   * @type {import("express").RequestHandler}
   */
  async api(request, response) {
    try {
      const { application } = request.app.locals;
      const collection = getListeningsCollection(application);
      if (!collection) {
        return response.status(503).json({ error: "Database not available" });
      }

      const stats = await getStats(collection, application.funkwhaleConfig.limits);
      const summary = Object.fromEntries(
        Object.entries(stats.summary).map(([period, each]) => [
          period,
          {
            ...each,
            totalDurationFormatted: formatTotalTime(each.totalDuration),
          },
        ]),
      );

      response.json({ ...stats, summary });
    } catch (error) {
      console.error("[Funkwhale] Stats API error:", error);
      response.status(500).json({ error: error.message });
    }
  },

  /**
   * JSON API for trends only (for charts)
   * @type {import("express").RequestHandler}
   */
  async apiTrends(request, response) {
    try {
      const collection = getListeningsCollection(request.app.locals.application);
      if (!collection) {
        return response.status(503).json({ error: "Database not available" });
      }

      const days = Math.min(Math.max(parseInt(request.query.days) || 30, 1), 90);
      const trends = await getListeningTrends(collection, days);
      response.json({ trends, days });
    } catch (error) {
      console.error("[Funkwhale] Trends API error:", error);
      response.status(500).json({ error: error.message });
    }
  },
};
