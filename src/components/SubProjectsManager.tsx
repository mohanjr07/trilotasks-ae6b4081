// Admins and Anu: add / rename / delete payment subprojects and the sub-categories under each.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronRight, Pencil, Plus, Trash2, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { useSubProjects, type SubItem } from "@/lib/subProjects";

const sb = supabase as any;
const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30) || "item";

export default function SubProjectsManager({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { tops, childrenOf, missing } = useSubProjects();
  const [openKey, setOpenKey] = useState<string | null>(null);     // subproject whose sub-categories are shown
  const [newTop, setNewTop] = useState("");
  const [newChild, setNewChild] = useState("");
  const [renaming, setRenaming] = useState<{ key: string; label: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["payment-sub-projects"] });
  const nice = (m: string) => /duplicate|unique/i.test(m) ? "That name already exists there" : /foreign key|violates/i.test(m) ? "It's used by payments — rename it instead of deleting" : m;

  const add = async (label: string, parent: string | null) => {
    const name = label.trim(); if (!name) return false;
    const key = (parent ? parent + "__" : "") + slug(name) + "_" + Math.random().toString(36).slice(2, 6);
    const sort = (parent ? childrenOf(parent).length : tops.length) + 1;
    const { error } = await sb.from("payment_sub_projects").insert({ key, label: name, parent_key: parent, sort });
    if (error) { toast.error(nice(error.message)); return false; }
    refresh(); return true;
  };
  const rename = async () => {
    if (!renaming?.label.trim()) return;
    const { error } = await sb.from("payment_sub_projects").update({ label: renaming.label.trim() }).eq("key", renaming.key);
    if (error) { toast.error(nice(error.message)); return; }
    setRenaming(null); refresh();
  };
  const remove = async (x: SubItem) => {
    const kids = childrenOf(x.key).length;
    if (!confirm(`Delete "${x.label}"?${kids ? `\n\nIts ${kids} sub-categor${kids === 1 ? "y" : "ies"} will be deleted too.` : ""}`)) return;
    if (kids) { const { error } = await sb.from("payment_sub_projects").delete().eq("parent_key", x.key); if (error) { toast.error(nice(error.message)); return; } }
    const { error } = await sb.from("payment_sub_projects").delete().eq("key", x.key);
    if (error) { toast.error(nice(error.message)); refresh(); return; }
    toast.success("Deleted"); refresh();
  };

  const Row = ({ x, child }: { x: SubItem; child?: boolean }) => (
    <div className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${child ? "bg-muted/40" : "bg-card"}`}>
      {renaming?.key === x.key ? (
        <>
          <Input autoFocus value={renaming.label} onChange={(e) => setRenaming({ ...renaming, label: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter") rename(); if (e.key === "Escape") setRenaming(null); }} className="h-8 flex-1" />
          <button type="button" onClick={rename} className="p-1 text-success" aria-label="Save"><Check className="h-4 w-4" /></button>
          <button type="button" onClick={() => setRenaming(null)} className="p-1 text-ink-muted" aria-label="Cancel"><X className="h-4 w-4" /></button>
        </>
      ) : (
        <>
          {!child ? (
            <button type="button" onClick={() => { setOpenKey(openKey === x.key ? null : x.key); setNewChild(""); }} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
              <ChevronRight className={`h-4 w-4 shrink-0 text-ink-muted transition-transform ${openKey === x.key ? "rotate-90" : ""}`} />
              <span className="truncate text-sm font-medium text-ink-primary">{x.label}</span>
              <span className="text-xs text-ink-muted">· {childrenOf(x.key).length} sub-categor{childrenOf(x.key).length === 1 ? "y" : "ies"}</span>
            </button>
          ) : <span className="min-w-0 flex-1 truncate pl-6 text-sm text-ink-primary">{x.label}</span>}
          <button type="button" onClick={() => setRenaming({ key: x.key, label: x.label })} className="p-1 text-ink-muted hover:text-ink-primary" aria-label="Rename"><Pencil className="h-3.5 w-3.5" /></button>
          <button type="button" onClick={() => remove(x)} className="p-1 text-ink-muted hover:text-destructive" aria-label="Delete"><Trash2 className="h-3.5 w-3.5" /></button>
        </>
      )}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Subprojects & sub-categories</DialogTitle>
          <DialogDescription>Add, rename or delete subprojects, and the sub-categories under each (click a subproject to open it).</DialogDescription>
        </DialogHeader>
        {missing ? (
          <p className="rounded-lg border border-warning/40 bg-warning-light p-3 text-sm text-warning">Run <b>TRILO_payment_subproject_categories.sql</b> in Supabase to switch this on.</p>
        ) : (
          <div className="space-y-1.5">
            {tops.map((x) => (
              <div key={x.key} className="space-y-1">
                {Row({ x })}
                {openKey === x.key && (
                  <div className="space-y-1 pl-4">
                    {childrenOf(x.key).map((c) => <div key={c.key}>{Row({ x: c, child: true })}</div>)}
                    <div className="flex gap-2 pl-6">
                      <Input value={newChild} onChange={(e) => setNewChild(e.target.value)} placeholder={`New sub-category under ${x.label} — e.g. Cables`} className="h-8"
                        onKeyDown={async (e) => { if (e.key === "Enter" && (await add(newChild, x.key))) setNewChild(""); }} />
                      <Button size="sm" className="h-8" disabled={!newChild.trim()} onClick={async () => { if (await add(newChild, x.key)) setNewChild(""); }}><Plus className="mr-1 h-3.5 w-3.5" /> Add</Button>
                    </div>
                  </div>
                )}
              </div>
            ))}
            <div className="flex gap-2 pt-2">
              <Input value={newTop} onChange={(e) => setNewTop(e.target.value)} placeholder="New subproject — e.g. Civil, Painting" className="h-9"
                onKeyDown={async (e) => { if (e.key === "Enter" && (await add(newTop, null))) setNewTop(""); }} />
              <Button size="sm" className="h-9" disabled={!newTop.trim()} onClick={async () => { if (await add(newTop, null)) setNewTop(""); }}><Plus className="mr-1 h-4 w-4" /> Add subproject</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
