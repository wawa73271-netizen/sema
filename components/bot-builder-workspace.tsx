"use client";

import { useEffect, useMemo, useState, type DragEvent, type MouseEvent, type ReactElement, type ReactNode } from "react";

type WidgetProps = { id: string; title: string; children: ReactNode };
type LayoutState = { order: string[]; hidden: string[] };

const STORAGE_KEY = "sema-bot-builder-layout-v2";

export function BotWidget({ children }: WidgetProps) {
  return <>{children}</>;
}

export function BotBuilderWorkspace({ children }: { children: ReactNode }) {
  const widgets = useMemo(() => {
    const nodes = (Array.isArray(children) ? children : [children]) as ReactElement<WidgetProps>[];
    return nodes.filter((node) => node && typeof node === "object" && "props" in node)
      .map((node) => ({ id: node.props.id, title: node.props.title, content: node.props.children }));
  }, [children]);

  const [order, setOrder] = useState<string[]>(() => widgets.map((widget) => widget.id));
  const [hidden, setHidden] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as LayoutState;
        const validIds = new Set(widgets.map((widget) => widget.id));
        setOrder([...parsed.order.filter((id) => validIds.has(id)), ...widgets.map((widget) => widget.id).filter((id) => !parsed.order.includes(id))]);
        setHidden(parsed.hidden.filter((id) => validIds.has(id)));
      }
    } catch {
      // Invalid saved layouts fall back to the complete default block set.
    }
    setReady(true);
  }, [widgets]);

  useEffect(() => {
    if (ready) localStorage.setItem(STORAGE_KEY, JSON.stringify({ order, hidden }));
  }, [order, hidden, ready]);

  const byId = new Map(widgets.map((widget) => [widget.id, widget]));
  const visibleWidgets = order.map((id) => byId.get(id)).filter((widget): widget is (typeof widgets)[number] => Boolean(widget) && !hidden.includes(widget!.id));

  function moveWidget(targetId: string) {
    if (!dragging || dragging === targetId) return;
    setOrder((current) => {
      const next = current.filter((id) => id !== dragging);
      const targetIndex = next.indexOf(targetId);
      next.splice(targetIndex < 0 ? next.length : targetIndex, 0, dragging);
      return next;
    });
    setDragging(null);
  }

  function openMenu(event: MouseEvent, id: string) {
    event.preventDefault();
    setMenu({ id, x: Math.min(event.clientX, window.innerWidth - 190), y: Math.min(event.clientY, window.innerHeight - 100) });
  }

  function handleDrop(event: DragEvent, id: string) {
    event.preventDefault();
    moveWidget(id);
  }

  return (
    <section className="bot-block-workspace" onClick={() => { if (menu) setMenu(null); }}>
      <div className="bot-block-toolbar">
        <span>Drag a block header to reorder it</span>
        <button type="button" onClick={() => setCustomizeOpen((open) => !open)} aria-expanded={customizeOpen}>
          {customizeOpen ? "Done" : "Customize blocks"}
        </button>
      </div>
      {customizeOpen && <div className="bot-block-customize">
        {widgets.filter((widget) => hidden.includes(widget.id)).map((widget) => <button key={widget.id} type="button" onClick={() => setHidden((current) => current.filter((id) => id !== widget.id))}>＋ {widget.title}</button>)}
        {!widgets.some((widget) => hidden.includes(widget.id)) && <span>All blocks are visible.</span>}
        <button type="button" onClick={() => { setOrder(widgets.map((widget) => widget.id)); setHidden([]); }}>Restore default order</button>
      </div>}

      <div className="bot-block-list">
        {visibleWidgets.map((widget, index) => (
          <article key={widget.id} onContextMenu={(event) => openMenu(event, widget.id)}
            onDragOver={(event) => event.preventDefault()} onDrop={(event) => handleDrop(event, widget.id)}
            className={`bot-block ${dragging === widget.id ? "bot-block-dragging" : ""} ${dragging && dragging !== widget.id ? "bot-block-drop-target" : ""}`}>
            <h3 draggable onDragStart={() => setDragging(widget.id)} onDragEnd={() => setDragging(null)}
              className="bot-block-title">
              <span aria-hidden="true">▾</span> {widget.title}
              <span className="bot-block-grip" aria-hidden="true">⠿</span>
              <span className="sr-only">Block {index + 1}; drag to reorder. Right-click to remove.</span>
            </h3>
            {widget.content}
          </article>
        ))}
      </div>

      {visibleWidgets.length === 0 && <div className="bot-block-empty">No blocks are visible. Use Customize blocks to add one.</div>}

      {menu && <div role="menu" className="bot-block-menu" style={{ left: menu.x, top: menu.y }} onClick={(event) => event.stopPropagation()}>
        <p>{byId.get(menu.id)?.title}</p>
        <button type="button" role="menuitem" onClick={() => { setHidden((current) => [...current, menu.id]); setMenu(null); }}>Remove block</button>
        <button type="button" role="menuitem" onClick={() => setMenu(null)}>Cancel</button>
      </div>}
    </section>
  );
}
