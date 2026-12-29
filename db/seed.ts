import { floors } from "../packages/floor-engine/src/engine.ts";
import { writeFileSync } from "node:fs";
writeFileSync(
  "db/seed_floors.sql",
  "INSERT INTO tower_floors(floor_id,definition) VALUES\n" +
    floors
      .map(
        (f) =>
          "(" +
          f.floorId +
          ",'" +
          JSON.stringify(f).replaceAll("'", "''") +
          "')",
      )
      .join(",\n") +
    "\nON CONFLICT(floor_id) DO UPDATE SET definition=excluded.definition WHERE tower_floors.policy_version=1;",
);
