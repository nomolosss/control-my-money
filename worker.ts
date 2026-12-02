import { authorize, type AccessEnv } from "./lib/access.ts";
import { route } from "./lib/router.ts";
import { d1Sql, type D1Like } from "./lib/sql.ts";

export default {
  async fetch(request: Request, env: AccessEnv & { DB: D1Like }): Promise<Response> {
    const denied = await authorize(request, env);
    if (denied) return denied;
    return route(d1Sql(env.DB), request);
  },
};
