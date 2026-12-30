/**
 * The window's side of `molecule.worker.ts`: read a structure file, draw a molecule, look for the membrane.
 *
 * Drawing is "the newest wins": while one picture is being drawn only the newest request waits, and the ones
 * between are answered with null. A slider that is dragged across thirty values draws two or three pictures.
 *
 * Where there is no worker (tests, a restricted web view) the same code runs here, after the window has had a
 * moment to draw.
 */
import type { MembraneSlab, MoleculeDrawing, MoleculeFile, MoleculePartParams } from '@sigcurve/stat-core';
import { createMoleculeWorkerHandler, type MoleculeWorkerRequest, type MoleculeWorkerResponse } from './moleculeWorkerHandler';

/** A picture with the settings it was drawn from. */
export interface DrawnMolecule {
  params: MoleculePartParams;
  drawn: MoleculeDrawing;
  /** The picture as SVG text at its own size. */
  svg: string;
  /** How long the drawing took. */
  ms: number;
}

type Request = MoleculeWorkerRequest extends infer R ? (R extends { jobId: number } ? Omit<R, 'jobId'> : never) : never;

interface Waiting {
  key: string;
  params: MoleculePartParams;
  resolve: (value: DrawnMolecule | null) => void;
  reject: (reason: unknown) => void;
}

export class MoleculeClient {
  private worker: Worker | null = null;
  private inThread: ((request: MoleculeWorkerRequest) => void) | null = null;
  private nextJobId = 1;
  private pending = new Map<number, { resolve: (value: MoleculeWorkerResponse) => void; reject: (reason: unknown) => void }>();
  private loaded = new Set<string>();
  private drawing = false;
  private waiting: Waiting | null = null;

  private settle(message: MoleculeWorkerResponse): void {
    const job = this.pending.get(message.jobId);
    if (!job) return;
    this.pending.delete(message.jobId);
    if (message.type === 'error') job.reject(new Error(message.message));
    else job.resolve(message);
  }

  private ensureWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    if (this.worker) return this.worker;
    try {
      const worker = new Worker(new URL('./molecule.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (ev: MessageEvent<MoleculeWorkerResponse>) => this.settle(ev.data);
      worker.onerror = (err) => {
        for (const [, job] of this.pending) job.reject(new Error(err.message || 'The molecule worker stopped'));
        this.pending.clear();
        this.loaded.clear();
        this.worker = null;
      };
      this.worker = worker;
      return worker;
    } catch {
      return null;
    }
  }

  private send(request: Request): Promise<MoleculeWorkerResponse> {
    const jobId = this.nextJobId++;
    const message = { ...request, jobId } as MoleculeWorkerRequest;
    return new Promise((resolve, reject) => {
      this.pending.set(jobId, { resolve, reject });
      const worker = this.ensureWorker();
      if (worker) {
        try {
          worker.postMessage(message);
        } catch (err) {
          this.pending.delete(jobId);
          reject(err);
        }
        return;
      }
      this.inThread ??= createMoleculeWorkerHandler((answer) => this.settle(answer));
      const run = this.inThread;
      setTimeout(() => run(message), 0);
    });
  }

  /** Reads a structure file, also gzipped. Rejects with a sentence for the user when it cannot be read. */
  async read(name: string, bytes: Uint8Array, model?: number): Promise<MoleculeFile> {
    const answer = await this.send({ type: 'read', name, bytes, ...(model === undefined ? {} : { model }) });
    if (answer.type !== 'read') throw new Error('The file could not be read');
    this.loaded.add(answer.file.structure.id);
    return answer.file;
  }

  /** Hands over a structure that is in the project already (`data`: its asset, base64). Needed before `draw`. */
  async load(key: string, data: string): Promise<void> {
    if (this.loaded.has(key)) return;
    await this.send({ type: 'load', key, data });
    this.loaded.add(key);
  }

  /** Draws a molecule. Null when a newer request came before this one was begun. */
  draw(key: string, params: MoleculePartParams): Promise<DrawnMolecule | null> {
    return new Promise((resolve, reject) => {
      this.waiting?.resolve(null);
      this.waiting = { key, params, resolve, reject };
      this.next();
    });
  }

  private next(): void {
    if (this.drawing || !this.waiting) return;
    const { key, params, resolve, reject } = this.waiting;
    this.waiting = null;
    this.drawing = true;
    this.send({ type: 'draw', key, params })
      .then((answer) => resolve(answer.type === 'drawn' ? { params, drawn: answer.drawn, svg: answer.svg, ms: answer.ms } : null), reject)
      .finally(() => {
        this.drawing = false;
        this.next();
      });
  }

  /** Where the membrane would be, by the oily residues. Always gives an answer: see `findMembrane`. */
  async membrane(key: string, assembly?: string): Promise<MembraneSlab> {
    const answer = await this.send({ type: 'membrane', key, ...(assembly === undefined ? {} : { assembly }) });
    if (answer.type !== 'membrane') throw new Error('The membrane could not be looked for');
    return answer.slab;
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.inThread = null;
    this.waiting?.resolve(null);
    this.waiting = null;
    this.drawing = false;
    for (const [, job] of this.pending) job.reject(new Error('The dialog was closed'));
    this.pending.clear();
    this.loaded.clear();
  }
}
