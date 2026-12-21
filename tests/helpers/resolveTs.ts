// The app imports its modules without an extension (Vite resolves them). Node does not, so a
// test that loads a module with such imports registers this first and then imports it
// dynamically.
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    const relative = specifier.startsWith("./") || specifier.startsWith("../");
    if (relative && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      try {
        return next(`${specifier}.ts`, context);
      } catch {
        // Not a .ts file: let Node report the original specifier.
      }
    }
    return next(specifier, context);
  },
});
