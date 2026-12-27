import assert from "node:assert/strict";
import { it } from "node:test";

import { dashboardController } from "../lib/controllers/dashboard.js";

// Indiekit's layout shows `error` as text, and fails on an object
it("shows why there is nothing on the dashboard", async () => {
  for (const config of [undefined, {}]) {
    let error;
    const response = {
      locals: { __: (key) => key },
      status: () => response,
      render: (view, locals) => ({ error } = locals),
    };
    const application = { funkwhaleConfig: config, collections: new Map() };
    await dashboardController.get(
      { app: { locals: { application } }, baseUrl: "/funkwhale" },
      response,
      assert.ifError,
    );
    assert.equal(typeof error, "string");
  }
});
