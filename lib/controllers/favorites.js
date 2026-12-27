import { FunkwhaleClient } from "../funkwhale-client.js";
import * as utils from "../utils.js";

/**
 * Favorites controller
 */
export const favoritesController = {
  /**
   * JSON API for favorites
   * @type {import("express").RequestHandler}
   */
  async api(request, response, next) {
    try {
      const { funkwhaleConfig } = request.app.locals.application;

      if (!funkwhaleConfig) {
        return response.status(500).json({ error: "Not configured" });
      }

      const { instanceUrl, token, username, cacheTtl, limits } = funkwhaleConfig;
      const page = parseInt(request.query.page) || 1;
      const limit = Math.min(
        parseInt(request.query.limit) || limits.favorites || 20,
        100
      );

      const client = new FunkwhaleClient({
        instanceUrl,
        token,
        username,
        cacheTtl,
      });

      const favoritesRes = await client.getFavorites(page, limit);
      const favorites = favoritesRes.results.map((f) =>
        utils.formatFavorite(f)
      );

      response.json({
        favorites,
        total: favoritesRes.count,
        page,
        hasNext: favoritesRes.next !== null,
        hasPrev: favoritesRes.previous !== null,
      });
    } catch (error) {
      console.error("[Funkwhale] Favorites API error:", error);
      response.status(error.status || 500).json({ error: error.message });
    }
  },
};
