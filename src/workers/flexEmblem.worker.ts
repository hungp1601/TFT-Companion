/// <reference lib="webworker" />
import type { TeamBuilderDataset } from "../data/teamBuilderData";
import {
  FlexAbortError,
  solveFlexEmblems,
  type FlexInput,
  type FlexMetaComp,
  type FlexResult,
} from "../utils/flexEmblemSolver";

export type FlexWorkerRequest =
  | { type: "init"; dataset: TeamBuilderDataset; metaComps: FlexMetaComp[] }
  | { type: "solve"; id: number; input: FlexInput };

export type FlexWorkerResponse =
  | { type: "result"; id: number; results: FlexResult[] }
  | { type: "error"; id: number; message: string };

let dataset: TeamBuilderDataset | null = null;
let metaComps: FlexMetaComp[] = [];
/** Id of the newest request; anything older stops at its next checkpoint. */
let latestId = 0;

self.onmessage = async (e: MessageEvent<FlexWorkerRequest>) => {
  const msg = e.data;
  if (msg.type === "init") {
    dataset = msg.dataset;
    metaComps = msg.metaComps;
    return;
  }
  latestId = msg.id;
  if (!dataset) {
    self.postMessage({ type: "error", id: msg.id, message: "not initialised" } satisfies FlexWorkerResponse);
    return;
  }
  const id = msg.id;
  try {
    const results = await solveFlexEmblems(dataset, metaComps, msg.input, () => id !== latestId);
    if (id === latestId) self.postMessage({ type: "result", id, results } satisfies FlexWorkerResponse);
  } catch (err) {
    if (err instanceof FlexAbortError) return;
    self.postMessage({ type: "error", id, message: String(err) } satisfies FlexWorkerResponse);
  }
};
