import { Hono } from "hono";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function themeRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../data/themes");
}

export function createThemeRoutes() {
  const app = new Hono();
  app.get("/themes", (c) => {
    const root = themeRoot();
    const ids = fs.readdirSync(root).filter((d) => fs.existsSync(path.join(root, d, "theme.json")));
    const themes = ids.map((id) => JSON.parse(fs.readFileSync(path.join(root, id, "theme.json"), "utf8")));
    return c.json({ themes });
  });
  app.get("/themes/:id", (c) => {
    const file = path.join(themeRoot(), c.req.param("id"), "theme.json");
    if (!fs.existsSync(file)) return c.json({ error: "Not found" }, 404);
    return c.json(JSON.parse(fs.readFileSync(file, "utf8")));
  });
  return app;
}
