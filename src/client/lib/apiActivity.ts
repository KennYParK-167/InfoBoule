import { useSyncExternalStore } from "react";
import { getActiveApiRequests, subscribeApiActivity } from "./api";

/** Indique combien de requêtes API sont actuellement en cours. */
export function useApiActivity(): number {
  return useSyncExternalStore(subscribeApiActivity, getActiveApiRequests, () => 0);
}
