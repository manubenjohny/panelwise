/**
 * Illustrations: drawings made of parts. The saved form is in `schema/illustration-types.ts`.
 *
 * For screens
 * - make: `readMoleculeFile`, `defaultMoleculeParams`, `drawMolecule` (preview), `addIllustration`, `addMolecule`
 * - change: `changeMolecule`, `changePart`, `changeIllustration`, `copyIllustration`, `updateMolecule`, `removePart`,
 *   `removeOriginalFile`, `keepPictureOnly`, `linkOriginalFile`, `withoutUnshownIllustrations`
 * - read: `findIllustration`, `moleculeStructure`, `describePart`, `describeIllustration`, `illustrationCredit`,
 *   `privateStructureNote`
 * - a molecule beyond its settings (`molecule-edit.ts`): pieces (`addPiece`, `movePiece`, `changePiece`,
 *   `piecesBackToStructure`), pieces added by hand (`addAddedPiece`), conformations (`addConformation`,
 *   `previewConformation`, `removeConformation`)
 * - one molecule on another by matching (`place-on.ts`): `placeOnMolecule`, `previewPlacing`, `unplaceMolecule`
 * - states (`states.ts`): `addState`, `setStateConformation`, `setStateHidden`, `illustrationInState`, and for
 *   a screen that edits a drawing in a state `stateWorld` and `editInState`
 */
export * from './sha256.js';
export * from './content-assets.js';
export * from './molecule.js';
export * from './project.js';
export * from './part-geometry.js';
export * from './drawn-parts.js';
export * from './ready-shapes.js';
export * from './silhouette.js';
export * from './cover.js';
export * from './attach.js';
export * from './drawing-page.js';
export * from './clipboard.js';
export * from './outline.js';
export * from './molecule-edit.js';
export * from './states.js';
export * from './place-on.js';
export * from './topology.js';
export { topologyDomainPlace, type DomainPlace } from './topology-domains.js';
export * from './domain-map.js';
export * from './timeline.js';
export * from './timeline-recording.js';
export * from './biology.js';
export * from './proteins.js';
export * from './ptm.js';
export * from './modifications.js';
export * from './combine.js';
export * from './uniprot.js';
export * from './library.js';
export * from './artwork.js';
export * from './online.js';
export * from './variants.js';
export * from './sources.js';
export * from './drawn-numbers.js';
export * from './starter.js';
export * from './checks.js';
export * from './mark-labels.js';
export * from './diagram-text.js';
export * from './bend.js';
export * from './groups.js';
export * from './route.js';
