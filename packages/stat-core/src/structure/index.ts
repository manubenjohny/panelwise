/**
 * Molecular structures: reading PDB and mmCIF text, and the geometry the illustration maker needs.
 *
 *     const model = readStructure(text);                       // or buildAssembly(readStructure(text))
 *     const { fold } = secondaryStructure(model);              // one letter per residue
 *     const view = orientView(model, { upright: true });       // file frame → eye
 *     const screen = projectStructure(model, view);            // u, v, w per atom, Å
 *     const frame = pageFrame(0.4, 40, 40, screenBounds(model, screen)!); // Å → mm
 *     const { drawing } = drawStructure(model, view, { size: { widthMm: 85 }, groups }); // flat vector art, mm
 *
 * The model itself is described in `model.ts`.
 */
export * from './geometry.js';
export * from './model.js';
export { StructureReadError } from './cif.js';
export { readMmcif, readPdb, readStructure, STRUCTURE_READER, STRUCTURE_READER_VERSION, structureFormat, type ReadStructureOptions } from './read.js';
export { authorName, citationAuthors, citationText } from './references.js';
export { packStructure, STORED_STRUCTURE_VERSION, unpackStructure, type UnpackedStructure } from './stored-model.js';
export * from './assembly.js';
export * from './fold.js';
export * from './ranges.js';
export * from './view.js';
export * from './membrane.js';
export * from './match.js';
export * from './pieces.js';
export * from './pick.js';
export * from './draw.js';
