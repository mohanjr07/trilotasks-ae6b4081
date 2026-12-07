// ─────────────────────────────────────────────────────────────────────────────
//  Comment box on a payment request. Used when an admin puts a payment on hold:
//  the requester and accounts reply here (everyone involved is notified).
//  Table: payment_comments (TRILO_payment_hold.sql).
// ─────────────────────────────────────────────────────────────────────────────
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { MessageSquare, Send, Loader2, PauseCircle, PlayCircle, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

type Comment = { id: string; payment_id: string; user_id: string | null; body: string; kind: "comment" | "hold" | "release"; created_at: string };

export default function PaymentComments({ paymentId, userId, nameOf, onHold }: {
  paymentId: string; userId: string; nameOf: (id?: string | null) => string | undefined; onHold?: boolean;
}) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const { data: comments = [], isLoading, error } = useQuery({
    queryKey: ["payment-comments", paymentId],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("payment_comments").select("*")
        .eq("payment_id", paymentId).order("created_at");
      if (error) throw error;
      return (data ?? []) as Comment[];
    },
    refetchInterval: 20_000,
  });
  const send = useMutation({
    mutationFn: async () => {
      const body = text.trim();
      if (!body) return;
      const { error } = await (supabase as any).from("payment_comments").insert({ payment_id: paymentId, user_id: userId, body });
      if (error) throw error;
    },
    onSuccess: () => { setText(""); qc.invalidateQueries({ queryKey: ["payment-comments", paymentId] }); },
    onError: (e: any) => toast.error(/does not exist|schema cache/i.test(e?.message ?? "") ? "Comments aren't set up yet — run TRILO_payment_hold.sql" : e?.message ?? "Couldn't send"),
  });
  const del = async (c: Comment) => {
    const { error } = await (supabase as any).from("payment_comments").delete().eq("id", c.id);
    if (error) return toast.error(error.message);
    qc.invalidateQueries({ queryKey: ["payment-comments", paymentId] });
  };

  return (
    <div className={`rounded-lg border p-3 space-y-2 ${onHold ? "border-warning/50 bg-warning-light/40" : "border-border"}`}>
      <p className="flex items-center gap-1.5 text-xs font-semibold text-ink-secondary">
        <MessageSquare className="h-3.5 w-3.5" /> Comments{comments.length ? ` (${comments.filter((c) => c.kind === "comment").length})` : ""}
        {onHold && <span className="ml-auto text-[11px] font-medium text-warning">Please reply to the hold here</span>}
      </p>
      {isLoading ? (
        <p className="text-xs text-ink-muted">Loading…</p>
      ) : error ? (
        <p className="text-xs text-ink-muted">Comments aren't available yet.</p>
      ) : comments.length === 0 ? (
        <p className="text-xs text-ink-muted">No comments yet.</p>
      ) : (
        <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
          {comments.map((c) => (
            <div key={c.id} className={`rounded-md px-2.5 py-1.5 text-sm ${
              c.kind === "hold" ? "bg-warning/15" : c.kind === "release" ? "bg-success/10" : c.user_id === userId ? "bg-primary/10" : "bg-muted"}`}>
              <div className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                {c.kind === "hold" && <PauseCircle className="h-3 w-3 text-warning" />}
                {c.kind === "release" && <PlayCircle className="h-3 w-3 text-success" />}
                <span className="font-semibold text-ink-secondary">{nameOf(c.user_id) ?? "Someone"}</span>
                <span>{c.kind === "hold" ? "put it on hold" : c.kind === "release" ? "released the hold" : ""}</span>
                <span className="ml-auto">{format(new Date(c.created_at), "d MMM, h:mm a")}</span>
                {c.kind === "comment" && c.user_id === userId && (
                  <button type="button" onClick={() => del(c)} className="text-ink-muted hover:text-destructive" aria-label="Delete comment"><Trash2 className="h-3 w-3" /></button>
                )}
              </div>
              <p className="whitespace-pre-wrap break-words text-ink-primary">{c.body}</p>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-end gap-2">
        <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder={onHold ? "Reply to the hold…" : "Write a comment…"}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send.mutate(); }} className="min-h-[60px] text-sm" />
        <Button size="sm" className="h-9 shrink-0 gap-1" disabled={!text.trim() || send.isPending} onClick={() => send.mutate()}>
          {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </Button>
      </div>
    </div>
  );
}
