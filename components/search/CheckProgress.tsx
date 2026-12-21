"use client";
// Working through a list whose filing, accounts or owner filter needs every
// company checked: how far it has got, and the buttons that take it further.
// Both search screens use it, so they say the same thing.
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Icon } from "@/components/ds";
import { addStep, describeCheck, fetchStep, type ListCheck } from "@/lib/list-check";
import { toast } from "@/lib/toast";
import type { SearchResult } from "@/lib/types";

/** `onRows` receives each further step's matches. */
export function useListCheck(onRows: (rows: SearchResult[]) => void) {
  const [check, setCheck] = useState<ListCheck | null>(null);
  const [running, setRunning] = useState<"more" | "all" | null>(null);
  const run = useRef(0); // a new search, or Stop, ends the run in progress
  const params = useRef("");
  useEffect(() => () => void run.current++, []);

  /** Call when a new search starts (null) and when its first step arrives. */
  const begin = useCallback((query: string, first: ListCheck | null) => {
    run.current++;
    params.current = query;
    setCheck(first);
    setRunning(null);
  }, []);

  const stop = useCallback(() => {
    run.current++;
    setRunning(null);
  }, []);

  const go = async (mode: "more" | "all") => {
    if (!check?.next || running) return;
    const mine = ++run.current;
    setRunning(mode);
    let sofar = check;
    try {
      do {
        const step = await fetchStep(params.current, sofar.next!);
        if (mine !== run.current) return;
        sofar = addStep(sofar, step.check);
        setCheck(sofar);
        onRows(step.results);
      } while (mode === "all" && sofar.next && !sofar.busy);
    } catch (e) {
      if (mine === run.current) toast((e as Error).message, { tone: "error" });
    } finally {
      if (mine === run.current) setRunning(null);
    }
  };

  return { check, running, begin, stop, more: () => go("more"), all: () => go("all") };
}

export function CheckProgress({ list, matches, canContinue }: { list: ReturnType<typeof useListCheck>; matches: number; canContinue: boolean }) {
  const { check, running, more, all, stop } = list;
  if (!check) return null;
  return (
    <div className="cache-note check-progress">
      <Icon name="clock" size={14} />
      <span aria-live="polite">
        {describeCheck(check, matches)}
        {check.next && !check.busy ? " Each one is looked up at Companies House, so a long list takes a while." : ""}
      </span>
      {check.next && canContinue ? (
        <span className="check-progress__do">
          {running ? (
            <Button variant="secondary" size="sm" onClick={stop}>
              Checking… Stop
            </Button>
          ) : (
            <>
              <Button variant="secondary" size="sm" onClick={more}>
                Check more
              </Button>
              <Button variant="ghost" size="sm" onClick={all}>
                Check the whole list
              </Button>
            </>
          )}
        </span>
      ) : null}
    </div>
  );
}
