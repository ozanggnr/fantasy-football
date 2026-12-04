import type { Db } from '../db/client';

/** Handle passed into `db.transaction` callbacks. Not assignable to `Db`, so services that write take this. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
