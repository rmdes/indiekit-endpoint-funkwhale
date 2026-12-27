import { FunkwhaleClient } from "../funkwhale-client.js";
import * as utils from "../utils.js";

/**
 * Listenings controller
 */
export const listeningsController = {
  /**
   * JSON API for listenings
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
        parseInt(request.query.limit) || limits.listenings || 20,
        100
      );

      const client = new FunkwhaleClient({
        instanceUrl,
        token,
        username,
        cacheTtl,
      });

      const listeningsRes = await client.getListenings(page, limit);
      const listenings = listeningsRes.results.map((l) =>
        utils.formatListening(l)
      );

      response.json({
        listenings,
        total: listeningsRes.count,
        page,
        hasNext: listeningsRes.next !== null,
        hasPrev: listeningsRes.previous !== null,
      });
    } catch (error) {
      console.error("[Funkwhale] Listenings API error:", error);
      response.status(error.status || 500).json({ error: error.message });
    }
  },
};
