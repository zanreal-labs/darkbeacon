import { config } from 'zod';

/**
 * Runs in the browser before the app's own code (Next.js `instrumentation-client`). Zod would
 * otherwise probe for eval (`new Function`) the first time it parses an object, which the pages'
 * Content-Security-Policy refuses and reports as a violation. Without the probe it parses the
 * same way, only without compiling a fast path.
 */
config({ jitless: true });
