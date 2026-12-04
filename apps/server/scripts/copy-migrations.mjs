// Copies drizzle SQL migrations next to the compiled output so the built server finds them at runtime.
// Run by the "build" script after tsc. Reads only src/db/migrations; writes only dist/db/migrations.
import { cpSync } from 'node:fs';

cpSync('src/db/migrations', 'dist/db/migrations', { recursive: true });
