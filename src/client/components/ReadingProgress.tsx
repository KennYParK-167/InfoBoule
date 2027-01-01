import { useEffect, useRef, useState, type RefObject } from "react";
import { useAuth } from "../auth";
import { apiPost } from "../lib/api";

/**
 * Barre de progression de lecture + enregistrement de la progression
 * (utilisateurs connectés uniquement, avec temporisation).
 */
export function ReadingProgress({
  targetRef,
  resourceType,
  resourceId,
}: {
  targetRef: RefObject<HTMLElement | null>;
  resourceType: "page" | "article";
  resourceId: string;
}) {
  const { user } = useAuth();
  const [progress, setProgress] = useState(0);
  const lastSent = useRef(0);
  const timer = useRef<number | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    let frame = 0;
    const compute = () => {
      frame = 0;
      const element = targetRef.current;
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const absoluteTop = rect.top + window.scrollY;
      const current = window.scrollY + window.innerHeight * 0.5;
      const ratio = Math.min(1, Math.max(0, (current - absoluteTop) / Math.max(rect.height, 1)));
      const rounded = Math.round(ratio * 100) / 100;
      setProgress(rounded);
      latest.current = rounded;
    };
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(compute);
    };
    compute();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [targetRef, resourceId]);

  useEffect(() => {
    if (!user) return;
    if (latest.current < 0.05) return;
    if (Math.abs(latest.current - lastSent.current) < 0.05) return;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const value = latest.current;
      lastSent.current = value;
      apiPost("/progress", { resourceType, resourceId, progress: value }).catch(() => undefined);
    }, 1500);
  }, [progress, user, resourceType, resourceId]);

  useEffect(() => {
    return () => {
      if (!user) return;
      if (timer.current) window.clearTimeout(timer.current);
      if (latest.current >= 0.05 && Math.abs(latest.current - lastSent.current) >= 0.02) {
        apiPost("/progress", {
          resourceType,
          resourceId,
          progress: latest.current,
        }).catch(() => undefined);
      }
    };
  }, [user, resourceType, resourceId]);

  return (
    <div className="reading-progress" aria-hidden="true">
      <div className="reading-progress-bar" style={{ width: `${Math.round(progress * 100)}%` }} />
    </div>
  );
}
