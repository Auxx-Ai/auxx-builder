/**
 * Shared snap engine: settings, the record-independent inference core, angle snapping for any
 * increment, target builders, ranked pick candidates with Tab cycling, rotation snapping and
 * acquired tracking points. Every drawing and editing tool snaps through this module;
 * `editor/sketch` re-exports the core for its existing consumers.
 */
export * from './acquisition'
export * from './acquisition-tracker'
export * from './candidates'
export * from './cycling'
export * from './direction'
export * from './inference'
export * from './point-inference'
export * from './rotation'
export * from './scalar'
export * from './settings'
export * from './targets'
