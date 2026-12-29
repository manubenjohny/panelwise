/**
 * Import Excel worker: reads a workbook away from the window's own thread, so the window stays
 * usable while a large file is read, and keeps a large workbook here while its recipe is edited.
 * What it does with each message is in `excelWorkerHandler.ts`.
 */
import { createExcelWorkerHandler, type ExcelWorkerRequest, type ExcelWorkerResponse } from './excelWorkerHandler';

const workerSelf = globalThis as unknown as {
  onmessage: ((ev: MessageEvent<ExcelWorkerRequest>) => void) | null;
  postMessage: (msg: ExcelWorkerResponse) => void;
};

const handle = createExcelWorkerHandler((message) => workerSelf.postMessage(message));

workerSelf.onmessage = (event: MessageEvent<ExcelWorkerRequest>) => {
  if (event.data) void handle(event.data);
};
