import { viewFromHash } from "./navigation";

export const entryRouteFromHash = (hash) => {
  const route = String(hash || "").replace(/^#/, "");
  if (!route || route === "start") return { mode: "start" };
  if (route === "book" || route === "booking") return { mode: "booking" };
  if (route === "log") return { mode: "logging" };
  return { mode: "workspace", view: viewFromHash(`#${route.replace(/^workspace\/?/, "")}`) };
};

const accessKey = "eigernordvan-workspace-unlocked";
export const isWorkspaceUnlocked = () => {
  try { return window.sessionStorage.getItem(accessKey) === "yes"; }
  catch { return false; }
};
export const saveWorkspaceAccess = (unlocked) => {
  try {
    if (unlocked) window.sessionStorage.setItem(accessKey, "yes");
    else window.sessionStorage.removeItem(accessKey);
  } catch { /* Access still works until the page is reloaded. */ }
};
