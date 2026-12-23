import { useRef } from "react";
import { navigationGroups, navigationGroupForView } from "./navigation";

export default function WorkspaceNavigation({ activeView, onNavigate }) {
  const rememberedViews = useRef({});
  const activeGroup = navigationGroupForView(activeView);
  rememberedViews.current[activeGroup.id] = activeView;
  return <nav className="workspace-navigation" aria-label="Hauptnavigation">
    <div className="workspace-main-tabs" role="tablist" aria-label="Bereiche">
      {navigationGroups.map((group) => <button key={group.id} type="button" role="tab" aria-selected={group.id === activeGroup.id} className={`segment-btn ${group.id === activeGroup.id ? "active" : ""}`} onClick={() => onNavigate(rememberedViews.current[group.id] || group.views[0].id)}>{group.label}</button>)}
    </div>
    {activeGroup.views.length > 1 && <div className="workspace-sub-tabs" role="tablist" aria-label="Ansichten im Bereich">
      {activeGroup.views.map((view) => <button key={view.id} type="button" role="tab" aria-selected={view.id === activeView} className={view.id === activeView ? "active" : ""} onClick={() => onNavigate(view.id)}>{view.label}</button>)}
    </div>}
  </nav>;
}
