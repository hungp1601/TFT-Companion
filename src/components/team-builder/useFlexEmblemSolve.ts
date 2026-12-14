import { useEffect, useRef, useState } from "react";
import type { TeamBuilderDataset } from "../../data/teamBuilderData";
import {
  FlexAbortError,
  flexInputKey,
  solveFlexEmblems,
  type FlexInput,
  type FlexMetaComp,
  type FlexResult,
} from "../../utils/flexEmblemSolver";
import type { FlexWorkerRequest, FlexWorkerResponse } from "../../workers/flexEmblem.worker";
import { invokeCmd, type MetaComp } from "../meta-comps/metaCompsUtils";

const CACHE_LIMIT = 24;

function createWorker(): Worker | null {
  try {
    return new Worker(new URL("../../workers/flexEmblem.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return null;
  }
}

/**
 * Runs the emblem-flex solver in a Web Worker (main-thread fallback) for the submitted input,
 * with results cached per input. Pass `null` until the user asks for a solve; passing it
 * again clears the results. A newer request supersedes the running one inside the worker.
 */
export function useFlexEmblemSolve(dataset: TeamBuilderDataset | null, input: FlexInput | null) {
  const [metaComps, setMetaComps] = useState<FlexMetaComp[] | null>(null);
  const [results, setResults] = useState<FlexResult[] | null>(null);
  const [solving, setSolving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const cacheRef = useRef(new Map<string, FlexResult[]>());
  const pendingKeyRef = useRef<string | null>(null);

  // Meta comps load once; solving waits for them so the first open is not solved twice.
  useEffect(() => {
    if (metaComps !== null) return;
    let alive = true;
    invokeCmd<MetaComp[]>("get_meta_comps", { limit: 100 })
      .then((c) => {
        if (!alive) return;
        setMetaComps(
          (c ?? []).map(({ cluster_id, name, units, avg_placement }) => ({
            cluster_id,
            name,
            units,
            avg_placement,
          }))
        );
      })
      .catch(() => {
        if (alive) setMetaComps([]);
      });
    return () => {
      alive = false;
    };
  }, [metaComps]);

  // One worker per dataset + meta snapshot.
  useEffect(() => {
    if (!dataset || metaComps === null) return;
    const worker = createWorker();
    workerRef.current = worker;
    cacheRef.current.clear();
    if (!worker) return;
    worker.onmessage = (e: MessageEvent<FlexWorkerResponse>) => {
      const msg = e.data;
      if (msg.id !== reqIdRef.current) return;
      if (msg.type === "result") {
        const key = pendingKeyRef.current;
        if (key) {
          cacheRef.current.set(key, msg.results);
          if (cacheRef.current.size > CACHE_LIMIT) {
            cacheRef.current.delete(cacheRef.current.keys().next().value as string);
          }
        }
        setResults(msg.results);
        setError(null);
      } else {
        setError(msg.message);
      }
      setSolving(false);
    };
    worker.onerror = () => {
      setSolving(false);
      setError("worker");
    };
    worker.postMessage({ type: "init", dataset, metaComps } satisfies FlexWorkerRequest);
    return () => {
      worker.terminate();
      if (workerRef.current === worker) workerRef.current = null;
    };
  }, [dataset, metaComps]);

  const key = input ? flexInputKey(input) : null;
  useEffect(() => {
    if (key === null || input === null) {
      ++reqIdRef.current;
      setResults(null);
      setSolving(false);
      return;
    }
    if (!dataset || metaComps === null) return;
    const cached = cacheRef.current.get(key);
    const id = ++reqIdRef.current;
    if (cached) {
      setResults(cached);
      setSolving(false);
      return;
    }
    setSolving(true);
    const timer = window.setTimeout(() => {
      pendingKeyRef.current = key;
      const worker = workerRef.current;
      if (worker) {
        worker.postMessage({ type: "solve", id, input } satisfies FlexWorkerRequest);
        return;
      }
      solveFlexEmblems(dataset, metaComps, input, () => id !== reqIdRef.current)
        .then((r) => {
          if (id !== reqIdRef.current) return;
          cacheRef.current.set(key, r);
          setResults(r);
          setSolving(false);
        })
        .catch((err) => {
          if (err instanceof FlexAbortError || id !== reqIdRef.current) return;
          setError(String(err));
          setSolving(false);
        });
    }, 0);
    return () => window.clearTimeout(timer);
    // `input` is captured through `key`, which covers every field the solver reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataset, metaComps, key]);

  // A submitted solve waiting on meta comps is still "solving" for the UI.
  const waiting = input !== null && metaComps === null;
  return { results, solving: solving || waiting, error, metaComps };
}
