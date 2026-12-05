"use client";

import { useEffect, useMemo, useState, type DragEvent, type MouseEvent, type ReactElement, type ReactNode } from "react";

type WidgetProps = { id: string; title: string; children: ReactNode };
type LayoutState = { order: string[]; hidden: string[] };

const STORAGE_KEY = "sema-bot-builder-layout-v1";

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
  const [addOpen, setAddOpen] = useState(false);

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
      // Invalid saved layouts fall back to the complete default widget set.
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
    <section className="mt-6 space-y-4" onClick={() => { if (menu) setMenu(null); }}>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div>
          <p className="text-sm font-bold text-slate-900">Customize your Bot Builder</p>
          <p className="text-xs text-slate-600">Drag cards by their headers to rearrange. Right-click a card to remove it.</p>
        </div>
        <div className="relative">
          <button type="button" onClick={() => setAddOpen((value) => !value)} className="rounded-lg border border-emerald-700 bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">＋ Add component</button>
          {addOpen && <div className="absolute right-0 z-30 mt-2 w-64 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
            <p className="px-2 py-1 text-xs font-bold uppercase tracking-wide text-slate-500">Available components</p>
            {widgets.filter((widget) => hidden.includes(widget.id)).map((widget) => <button key={widget.id} type="button" onClick={() => { setHidden((current) => current.filter((id) => id !== widget.id)); setAddOpen(false); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-100">＋ {widget.title}</button>)}
            {!widgets.some((widget) => hidden.includes(widget.id)) && <p className="px-3 py-2 text-xs text-slate-500">All components are currently on your workspace.</p>}
            <button type="button" onClick={() => { setOrder(widgets.map((widget) => widget.id)); setHidden([]); setAddOpen(false); }} className="mt-1 w-full rounded-lg border-t border-slate-100 px-3 py-2 text-left text-xs font-semibold text-slate-600">Restore default layout</button>
          </div>}
        </div>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        {visibleWidgets.map((widget) => (
          <article key={widget.id} onContextMenu={(event) => openMenu(event, widget.id)}
            onDragOver={(event) => event.preventDefault()} onDrop={(event) => handleDrop(event, widget.id)}
            className={`min-w-0 rounded-xl transition ${dragging === widget.id ? "opacity-40" : ""} ${dragging ? "border-2 border-dashed border-emerald-400" : ""}`}>
            <div draggable onDragStart={() => setDragging(widget.id)} onDragEnd={() => setDragging(null)}
              className="mb-2 flex cursor-grab items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 active:cursor-grabbing">
              <span className="flex items-center gap-2"><span aria-hidden="true" className="text-base leading-none text-slate-400">⠿</span>{widget.title}</span>
              <span className="text-slate-500">Drag · Right-click for options</span>
            </div>
            {widget.content}
          </article>
        ))}
      </div>

      {visibleWidgets.length === 0 && <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center"><p className="font-semibold text-slate-800">Your workspace is empty</p><p className="mt-1 text-sm text-slate-600">Use Add component to put panels back.</p></div>}

      {menu && <div role="menu" className="fixed z-50 min-w-44 rounded-lg border border-slate-200 bg-white p-1 shadow-xl" style={{ left: menu.x, top: menu.y }} onClick={(event) => event.stopPropagation()}>
        <p className="px-3 py-2 text-xs font-semibold text-slate-500">{byId.get(menu.id)?.title}</p>
        <button type="button" role="menuitem" onClick={() => { setHidden((current) => [...current, menu.id]); setMenu(null); }} className="w-full rounded-md px-3 py-2 text-left text-sm font-medium text-rose-700 hover:bg-rose-50">Remove component</button>
        <button type="button" role="menuitem" onClick={() => setMenu(null)} className="w-full rounded-md px-3 py-2 text-left text-sm text-slate-600 hover:bg-slate-100">Cancel</button>
      </div>}
    </section>
  );
}
