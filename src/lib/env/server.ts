import "server-only";
import { parseServerEnv } from "./schema";

/** Server-only environment. Importing this from client code breaks the build. */
export function getServerEnv() {
  return parseServerEnv(process.env);
}
