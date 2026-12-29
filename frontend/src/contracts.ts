// The browser condition binds #validation to Vite's precompiled validators.
// Keep the Stop fence and the schema checks identical to the shared reducers.
export type * from '@pikachu/contracts'
export { acceptEvent, redirect, parse, verifyBrief } from '@pikachu/contracts'
