// Fill in a form digitally and send it for approval (or edit + resubmit a
// rejected one). Requested by = the logged-in user, Approved by = Hari (Anu for Asset Submission / Expense Tracking),
// Authorized by = chosen from the dropdown.
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, Send, Eye, PencilLine, FileSpreadsheet, Download, Loader2, Save } from "lucide-react";
import { importFormExcel, downloadFormTemplate } from "@/lib/formExcelImport";
import { FormAttachmentsEditor, type FormAttachment } from "@/components/FormAttachments";
import FilledFormPreview from "@/components/FilledFormPreview";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { toast } from "sonner";
import { PRODUCTION_EMAIL, headingOf, rowBills, rowHasData, ROW_BILLS, ROW_PROJECT_ID, approverFor, approverChoices, needsApproval, emptyFormData, schemaForTitle, columnTotal, money, type FormData, type FormField } from "@/lib/formSchemas";
import { useFormPeople } from "@/lib/useFormPeople";
import type { FormRequestRow } from "@/components/FormDocument";

export type RequestableForm = {
  id: string;
  title: string;
  ref_number_enabled: boolean;
  ref_prefix: string;
  ref_padding: number;
  current_number: number;
};

/** Is a bill needed for this row? (e.g. not for Cash payments in the expense form) */
function billRequired(t: { rowAttachments?: { required?: boolean; optionalWhen?: { column: string; values: string[] } } }, r: Record<string, string>) {
  const ra = t.rowAttachments;
  if (!ra?.required) return false;
  const ow = ra.optionalWhen;
  if (ow && ow.values.map((v) => v.toLowerCase()).includes(String(r[ow.column] ?? "").trim().toLowerCase())) return false;
  return true;
}

export default function FormRequestDialog({
  open, onClose, form, existing, onSubmitted, presetProjectId,
}: {
  presetProjectId?: string;           // opened from a project's forms timeline
  open: boolean;
  onClose: () => void;
  form: RequestableForm | null;
  existing?: FormRequestRow | null;   // set → edit & resubmit
  onSubmitted?: (id: string) => void;
}) {
  const { profile, user } = useAuth();
  const [preview, setPreview] = useState(false);
  const qc = useQueryClient();
  const { names, authorizers, byNames, managers } = useFormPeople();
  const title = existing?.form_title ?? form?.title ?? "";
  // managers skip the "Approved by" step — their forms go straight to authorization
  // production@ — every form is approved by Hari first (set by the database too)
  const isProduction = (profile?.email ?? "").toLowerCase() === PRODUCTION_EMAIL;
  const approvalStep = needsApproval(title) && (isProduction || profile?.role !== "manager");
  // "Approved by" dropdown: the usual approver(s) for this form first, then every manager
  const fixedApproverName = isProduction ? "Hari" : approverFor(title).name;
  const defaultApprovers = approvalStep && !isProduction ? byNames(approverChoices(title) ?? [fixedApproverName]) : [];
  const approverOptions = approvalStep && !isProduction
    ? [...(existing?.approver_id && names[existing.approver_id] ? [{ id: existing.approver_id, full_name: names[existing.approver_id] }] : []),
       ...defaultApprovers, ...managers].filter((p, i, all) => p.id !== user?.id && all.findIndex((q) => q.id === p.id) === i)
    : null;
  const defaultApproverId = approverOptions?.find((p) => defaultApprovers.some((d) => d.id === p.id))?.id ?? "";
  const schema = schemaForTitle(title);
  const [data, setData] = useState<FormData>(() => emptyFormData(schema));
  // "Import from Excel" — fills the table rows and the matching fields
  const excelRef = useRef<HTMLInputElement>(null);
  const [excelTable, setExcelTable] = useState<string | null>(null);
  const [excelBusy, setExcelBusy] = useState(false);
  const onExcelFile = async (file: File | undefined) => {
    const t = (schema.tables ?? []).find((x) => x.key === excelTable);
    if (!file || !t) return;
    setExcelBusy(true);
    try {
      const res = await importFormExcel(file, schema, t);
      if (!res.rows.length && !Object.keys(res.fields).length) { toast.error("Nothing to import was found in that file"); return; }
      setData((d) => {
        const kept = (d.tables[t.key] ?? []).filter(rowHasData);
        return { ...d, fields: { ...d.fields, ...res.fields }, tables: { ...d.tables, [t.key]: [...kept, ...res.rows] } };
      });
      const nf = Object.keys(res.fields).length;
      toast.success(`Imported ${res.rows.length} row${res.rows.length === 1 ? "" : "s"}${nf ? ` and ${nf} field${nf === 1 ? "" : "s"}` : ""} — please check before sending`);
    } catch (e: any) {
      toast.error("Could not read the file: " + (e?.message ?? ""));
    } finally {
      setExcelBusy(false);
      if (excelRef.current) excelRef.current.value = "";
    }
  };
  const [attachments, setAttachments] = useState<FormAttachment[]>([]);
  const [authorizer, setAuthorizer] = useState("");
  const [approver, setApprover] = useState("");   // chosen in the "Approved by" dropdown
  // which project this form belongs to (forms are grouped by project in My Forms & Approvals)
  const [projectId, setProjectId] = useState("");
  const hasProjectPicker = schema.fields.some((f) => f.type === "project");   // Material IN / OUT pick it in their own field
  const projectTextKey = schema.fields.find((f) => ["project", "project_name", "project_title"].includes(f.key) && f.type === "text")?.key;
  const { data: allProjects = [] } = useQuery({
    queryKey: ["form-projects"],
    enabled: open,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const rpc = await (supabase as any).rpc("pp_projects");
      if (!rpc.error) return ((rpc.data ?? []) as Array<{ id: string; name: string }>).map(({ id, name }) => ({ id, name }));
      const { data, error } = await supabase.from("projects").select("id, name").order("name");
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; name: string }>;
    },
  });

  useEffect(() => {
    if (!open) return;
    setPreview(false);
    const base = emptyFormData(schema);
    if (existing) {
      setData({ fields: { ...base.fields, ...(existing.data?.fields ?? {}) }, tables: { ...base.tables, ...(existing.data?.tables ?? {}) },
        ...((existing.data as any)?.headings ? { headings: (existing.data as any).headings } : {}) });
      setAuthorizer(existing.authorizer_id);
      setAttachments(((existing.data as any)?.attachments ?? []) as FormAttachment[]);
      setApprover(existing.approver_id ?? "");
      setProjectId((existing as any).project_id ?? (existing.data as any)?.project_id ?? "");
    } else {
      if ("name" in base.fields && !base.fields.name && profile?.full_name) base.fields.name = profile.full_name;
      setData(base);
      setAuthorizer("");
      setApprover("");
      setAttachments([]);
      setProjectId(presetProjectId ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, existing?.id, title]);
  useEffect(() => {
    if (!open || existing || !presetProjectId) return;
    const name = allProjects.find((p) => p.id === presetProjectId)?.name;
    if (!name) return;
    const key = schema.fields.find((f) => f.type === "project")?.key ?? projectTextKey;
    if (key) setData((d) => (String(d.fields[key] ?? "").trim() ? d : { ...d, fields: { ...d.fields, [key]: name } }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, presetProjectId, allProjects.length, title]);
  // ── Drafts: a new form can be saved and finished later (table form_drafts, one per person per form)
  const draftFormId = !existing ? form?.id ?? null : null;
  const [draftAt, setDraftAt] = useState<string | null>(null);      // when the draft was last saved
  const [draftReady, setDraftReady] = useState(false);              // draft checked → autosave may run
  const [draftSaving, setDraftSaving] = useState(false);
  const draftPayload = () => ({ data, attachments, projectId, approver, authorizer });
  useEffect(() => {
    setDraftAt(null); setDraftReady(false);
    if (!open || !draftFormId || !user) return;
    let cancelled = false;
    (async () => {
      const { data: d } = await (supabase as any).from("form_drafts").select("payload, updated_at")
        .eq("user_id", user.id).eq("form_id", draftFormId).maybeSingle();
      if (cancelled) return;
      const p = d?.payload;
      if (p?.data) {
        const base = emptyFormData(schema);
        setData({ ...p.data, fields: { ...base.fields, ...(p.data.fields ?? {}) }, tables: { ...base.tables, ...(p.data.tables ?? {}) } });
        setAttachments(p.attachments ?? []);
        if (p.projectId) setProjectId(p.projectId);
        if (p.approver) setApprover(p.approver);
        if (p.authorizer) setAuthorizer(p.authorizer);
        setDraftAt(d.updated_at);
        toast.success("Your saved draft is back — carry on where you left off");
      }
      setDraftReady(true);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, draftFormId, user?.id]);
  const saveDraft = async (silent = false) => {
    if (!draftFormId || !user) return;
    setDraftSaving(true);
    const { data: d, error } = await (supabase as any).from("form_drafts")
      .upsert({ user_id: user.id, form_id: draftFormId, form_title: title, payload: draftPayload(), updated_at: new Date().toISOString() }, { onConflict: "user_id,form_id" })
      .select("updated_at").maybeSingle();
    setDraftSaving(false);
    if (error) {
      if (!silent) toast.error(/does not exist|schema cache/i.test(error.message) ? "Drafts aren't set up yet — run TRILO_form_drafts.sql" : "Couldn't save the draft: " + error.message);
      return;
    }
    setDraftAt(d?.updated_at ?? new Date().toISOString());
    if (!silent) toast.success("Draft saved — open this form again any time to continue");
  };
  const discardDraft = async () => {
    if (!draftFormId || !user) return;
    if (!confirm("Discard this draft and start the form again?")) return;
    await (supabase as any).from("form_drafts").delete().eq("user_id", user.id).eq("form_id", draftFormId);
    const base = emptyFormData(schema);
    if ("name" in base.fields && profile?.full_name) base.fields.name = profile.full_name;
    setData(base); setAttachments([]); setProjectId(presetProjectId ?? ""); setDraftAt(null);
  };
  // autosave a few seconds after the last change (only once something has been typed)
  useEffect(() => {
    if (!open || !draftFormId || !draftReady) return;
    const typed = Object.values(data.fields).some((v) => String(v ?? "").trim() && v !== profile?.full_name)
      || Object.values(data.tables).some((rows) => rows.some(rowHasData)) || attachments.length > 0;
    if (!typed) return;
    const t = setTimeout(() => saveDraft(true), 4000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, attachments, projectId, approver, authorizer, open, draftFormId, draftReady]);

  // new form: pre-select the usual approver once the people list has loaded
  useEffect(() => {
    if (open && !existing && !approver && defaultApproverId) setApprover(defaultApproverId);
  }, [open, existing, approver, defaultApproverId]);

  // Running numbers already issued on any form (for reference-number fields)
  const needsMaterialOut = schema.fields.some((f) => f.lookup === "refs");
  const { data: outRefs = [] } = useQuery({
    queryKey: ["form-refs"],
    enabled: open && needsMaterialOut,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("form_refs");
      if (error) throw error;
      const rows = (data ?? []) as Array<{ reference_value: string; form_title: string; project: string | null; issued_at: string }>;
      // Material OUT numbers first (that's what a Material IN usually refers to), then the rest
      return [...rows.filter((r) => /material\s*out/i.test(r.form_title)), ...rows.filter((r) => !/material\s*out/i.test(r.form_title))];
    },
  });

  // Project dropdowns (Material IN / OUT): every project name
  const needsProjects = schema.fields.some((f) => f.type === "project");
  const { data: projectNames = [] } = useQuery({
    queryKey: ["form-project-names"],
    enabled: open && needsProjects,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const rpc = await (supabase as any).rpc("form_project_names");
      if (!rpc.error) return ((rpc.data ?? []) as Array<{ name: string }>).map((r) => r.name);
      const { data, error } = await supabase.from("projects").select("name").order("name");
      if (error) throw error;
      return (data ?? []).map((r: any) => r.name as string);
    },
  });
  const [projectMode, setProjectMode] = useState<Record<string, "consumables" | "internal" | "project" | "">>({});
  useEffect(() => { if (open) setProjectMode({}); }, [open, existing?.id, title]);

  const setField = (k: string, v: string) => setData((d) => ({ ...d, fields: { ...d.fields, [k]: v } }));
  const setCell = (t: string, i: number, k: string, v: string) =>
    setData((d) => ({ ...d, tables: { ...d.tables, [t]: d.tables[t].map((r, j) => (j === i ? { ...r, [k]: v } : r)) } }));
  const addRow = (t: string, cols: string[]) =>
    setData((d) => ({ ...d, tables: { ...d.tables, [t]: [...(d.tables[t] ?? []), Object.fromEntries(cols.map((c) => [c, ""]))] } }));
  const setHeading = (t: string, k: string, v: string) =>
    setData((d) => ({ ...d, headings: { ...(d.headings ?? {}), [t]: { ...(d.headings?.[t] ?? {}), [k]: v } } }));
  const removeRow = (t: string, i: number) =>
    setData((d) => ({ ...d, tables: { ...d.tables, [t]: d.tables[t].filter((_, j) => j !== i) } }));

  const submit = useMutation({
    mutationFn: async () => {
      const missing = [...schema.fields, ...(schema.footerFields ?? [])].find((f) => f.required && !String(data.fields[f.key] ?? "").trim());
      if (missing) throw new Error(`Please fill "${missing.label}"`);
      if (approverOptions && !approver) throw new Error("Choose who will approve this form");
      if (!authorizer && !schema.reviewer) throw new Error("Choose who will authorize this form");
      // drop completely empty table rows
      const cleanTables = Object.fromEntries(Object.entries(data.tables).map(([k, rows]) => [k, rows.filter(rowHasData)]));
      // every payment row needs its bill
      for (const t of schema.tables ?? []) {
        if (!t.rowAttachments?.required) continue;
        const i = (cleanTables[t.key] ?? []).findIndex((r) => !rowBills(r).length && billRequired(t, r));
        if (i >= 0) throw new Error(`Attach the bill for ${t.label.toLowerCase()} row ${i + 1}${cleanTables[t.key][i].description ? ` (${cleanTables[t.key][i].description})` : ""}`);
      }
      // bills attached to rows are also listed in data.attachments (viewer + file access), tagged with their row
      const rowFiles: FormAttachment[] = (schema.tables ?? []).filter((t) => t.rowAttachments)
        .flatMap((t) => (cleanTables[t.key] ?? []).flatMap((r, i) => rowBills(r).map((b) => ({ ...b, table: t.key, row: i + 1 }))));
      const allFiles = [...(schema.attachments ? attachments : []), ...rowFiles];
      const clean: FormData = {
        ...(allFiles.length || schema.attachments ? { attachments: allFiles } : {}),
        ...(data.headings ? { headings: data.headings } : {}),
        ...(projectId && !hasProjectPicker ? { project_id: projectId } : {}),
        fields: data.fields,
        tables: cleanTables,
      };
      if (existing) {
        const { error } = await (supabase as any).rpc("resubmit_form_request", { p_id: existing.id, p_data: clean, p_authorizer: authorizer || null, ...(approverOptions ? { p_approver: approver } : {}) });
        if (error) throw error;
        return existing.id;
      }
      const { data: id, error } = await (supabase as any).rpc("submit_form_request", { p_form_id: form!.id, p_data: clean, p_authorizer: authorizer || null, ...(approverOptions ? { p_approver: approver } : {}) });
      if (error) throw error;
      return id as string;
    },
    onSuccess: (id) => {
      if (draftFormId && user) (supabase as any).from("form_drafts").delete().eq("user_id", user.id).eq("form_id", draftFormId).then(() => {});
      setDraftReady(false);
      qc.invalidateQueries({ queryKey: ["form-requests"] });
      qc.invalidateQueries({ queryKey: ["production-forms"] });
      toast.success(approvalStep
        ? `${existing ? "Resubmitted" : "Sent"} to ${(approverOptions && names[approver]) || fixedApproverName} for approval`
        : schema.reviewer ? `${existing ? "Resubmitted" : "Sent"} to ${schema.reviewer.name} for approval`
        : `${existing ? "Resubmitted" : "Sent"} to ${authorizers.find((a) => a.id === authorizer)?.full_name ?? "the authorizer"} for authorization`);
      onSubmitted?.(id);
      onClose();
    },
    onError: (e: any) => toast.error(e?.message ?? "Couldn't submit the form"),
  });

  const nextRef = form?.ref_number_enabled
    ? `${form.ref_prefix}${String(form.current_number + 1).padStart(form.ref_padding, "0")}`
    : null;

  const renderField = (f: FormField) => {
    const v = data.fields[f.key] ?? "";
    const common = { id: `f-${f.key}`, value: v, placeholder: f.placeholder };
    return (
      <div key={f.key} className={f.wide || f.type === "textarea" ? "sm:col-span-2" : ""}>
        <label htmlFor={`f-${f.key}`} className="mb-1.5 block text-sm font-medium text-ink-primary">
          {f.label}{f.required && " *"}
        </label>
        {f.type === "textarea" ? (
          <Textarea {...common} rows={3} onChange={(e) => setField(f.key, e.target.value)} />
        ) : f.type === "lookup" ? (
          <>
            <Input {...common} list={`dl-${f.key}`} autoComplete="off"
              onChange={(e) => {
                const val = e.target.value;
                setField(f.key, val);
                const hit = outRefs.find((r) => r.reference_value === val);
                if (hit?.project && !String(data.fields.project ?? "").trim()) setField("project", hit.project);
              }} />
            <datalist id={`dl-${f.key}`}>
              {outRefs.map((r) => (
                <option key={r.reference_value} value={r.reference_value}>
                  {[r.form_title, r.project, r.issued_at ? new Date(r.issued_at).toLocaleDateString("en-IN") : ""].filter(Boolean).join(" · ")}
                </option>
              ))}
            </datalist>
            {needsMaterialOut && outRefs.length === 0 && (
              <p className="mt-1 text-[11px] text-ink-muted">No reference numbers issued yet — you can type one.</p>
            )}
          </>
        ) : f.type === "project" ? (() => {
          // fixed choices store their own name as the value; anything else is a project name
          const FIXED: Record<string, string> = { consumables: "Consumables", internal: "Internal" };
          const fixedKey = Object.keys(FIXED).find((k) => FIXED[k] === v);
          const mode = projectMode[f.key] ?? (fixedKey ?? (v ? "project" : ""));
          const names = v && !fixedKey && !projectNames.includes(v) ? [v, ...projectNames] : projectNames;
          return (
            <div className="grid gap-2 sm:grid-cols-2">
              <select id={`f-${f.key}`} value={mode}
                onChange={(e) => {
                  const m = e.target.value as "consumables" | "internal" | "project" | "";
                  setProjectMode((pm) => ({ ...pm, [f.key]: m }));
                  setField(f.key, FIXED[m] ?? "");
                }}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="">Select…</option>
                <option value="consumables">Consumables</option>
                <option value="internal">Internal</option>
                <option value="project">Project</option>
              </select>
              {mode === "project" && (
                <select aria-label="Choose project" value={fixedKey ? "" : v} onChange={(e) => setField(f.key, e.target.value)}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                  <option value="">Choose project…</option>
                  {names.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              )}
            </div>
          );
        })() : f.type === "checks" ? (
          <div className="flex flex-wrap gap-2">
            {(f.options ?? []).map((o) => {
              const picked = v.split(", ").filter(Boolean);
              const on = picked.includes(o);
              return (
                <label key={o} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm cursor-pointer ${on ? "border-primary bg-primary/10 text-primary" : "border-border text-ink-secondary"}`}>
                  <input type="checkbox" checked={on}
                    onChange={() => setField(f.key, (f.options ?? []).filter((x) => (x === o ? !on : picked.includes(x))).join(", "))} />
                  {o}
                </label>
              );
            })}
          </div>
        ) : f.type === "select" ? (
          <select {...common} onChange={(e) => setField(f.key, e.target.value)}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
            <option value="">Select…</option>
            {/* a value typed before this became a dropdown (e.g. "November") stays selectable */}
            {data.fields[f.key] && !(f.options ?? []).includes(data.fields[f.key]) && <option value={data.fields[f.key]}>{data.fields[f.key]}</option>}
            {(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        ) : (
          f.type === "text" ? (
            // long text wraps onto the next line inside the same box
            <AutoTextarea {...common} minHeight={40} onChange={(e) => setField(f.key, e.target.value)} />
          ) : (
            <Input {...common} type={f.type} onChange={(e) => setField(f.key, e.target.value)} />
          )
        )}
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{existing ? (existing.status === "rejected" ? "Edit & resubmit" : "Edit form") : "Fill & request approval"} — {title}</DialogTitle>
          <DialogDescription>
            {existing?.reference_value ? `Ref No ${existing.reference_value} · saving makes it Rev ${String((existing.revision ?? 0) + 1).padStart(2, "0")} and sends it for approval again` : existing ? `Saving makes it Rev ${String((existing.revision ?? 0) + 1).padStart(2, "0")} and sends it for approval again` : nextRef ? `Ref No will be ${nextRef} (assigned when you submit)` : "Fill the form and send it for approval."}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-end gap-2 -mt-2">
          {draftFormId && (
            <span className="mr-auto text-xs text-ink-muted">
              {draftSaving ? "Saving draft…" : draftAt ? <>Draft saved {new Date(draftAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })} · <button type="button" onClick={discardDraft} className="underline hover:text-destructive">Discard draft</button></> : "Saved automatically as a draft while you fill"}
            </span>
          )}
          <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setPreview((v) => !v)}>
            {preview ? <><PencilLine className="h-4 w-4" /> Back to editing</> : <><Eye className="h-4 w-4" /> Preview on the form</>}
          </Button>
        </div>

        {preview && (form?.id || existing?.form_id) && (
          <div className="overflow-auto max-h-[65dvh] rounded-lg border border-border bg-neutral-200 p-2">
            <FilledFormPreview
              formId={(existing?.form_id ?? form?.id)!}
              schema={schema}
              names={{ ...names, ...(user?.id && profile?.full_name ? { [user.id]: profile.full_name } : {}) }}
              request={{
                id: existing?.id ?? "draft", form_id: (existing?.form_id ?? form?.id)!, form_title: title,
                reference_value: existing?.reference_value ?? nextRef, data,
                requested_by: existing?.requested_by ?? user?.id ?? "", approver_id: approvalStep ? ((approverOptions ? approver : existing?.approver_id) ?? "") : (null as any),
                authorizer_id: authorizer, status: approvalStep ? "pending_approval" : "pending_authorization", approved_at: null, authorized_at: null,
                rejected_by: null, rejected_at: null, reject_reason: null,
                submitted_at: new Date().toISOString(), created_at: new Date().toISOString(),
              }}
            />
          </div>
        )}

        <form
          onSubmit={(e) => { e.preventDefault(); submit.mutate(); }}
          className={preview ? "hidden" : "space-y-5"}
        >
          {!hasProjectPicker && (
            <div>
              <label htmlFor="f-project-id" className="mb-1.5 block text-sm font-medium text-ink-primary">Project</label>
              <select id="f-project-id" value={projectId}
                onChange={(e) => {
                  const id = e.target.value;
                  setProjectId(id);
                  const name = allProjects.find((p) => p.id === id)?.name;
                  // fill the form's own project field when it's still empty
                  if (name && projectTextKey && !String(data.fields[projectTextKey] ?? "").trim()) setField(projectTextKey, name);
                }}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="">No project / general</option>
                {allProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">{schema.fields.map(renderField)}</div>

          <input ref={excelRef} type="file" className="hidden"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            onChange={(e) => onExcelFile(e.target.files?.[0])} />
          {(schema.tables ?? []).map((t) => {
            const rows = data.tables[t.key] ?? [];
            return (
              <div key={t.key}>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <p className="mr-auto text-sm font-semibold text-ink-primary">{t.label}</p>
                  {t.excelImport && (<>
                    <button type="button" disabled={excelBusy} onClick={() => { setExcelTable(t.key); excelRef.current?.click(); }}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-primary/40 bg-accent-light px-3 text-xs font-medium text-primary hover:bg-accent-light/70 disabled:opacity-50">
                      {excelBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />} Import from Excel
                    </button>
                    <button type="button" onClick={() => downloadFormTemplate(schema, t, data).catch((e) => toast.error(e?.message ?? "Could not create the template"))}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-3 text-xs font-medium text-ink-secondary hover:bg-muted">
                      <Download className="h-3.5 w-3.5" /> Template
                    </button>
                  </>)}
                </div>
                {t.columns.some((c) => c.type === "project") && (
                  <p className="-mt-1 mb-2 text-[11px] text-primary">Pick a project on each row (rows left on “No project” use the Project chosen at the top of the form) — once this claim is approved, every row with a project is added to Payments under that project, with its bill.</p>
                )}
                {t.excelImport && (
                  <p className="-mt-1 mb-2 text-[11px] text-ink-muted">Upload your expense sheet (.xlsx or .csv) — the rows and details like Name / Claim Month are filled in automatically. Use “Template” for a ready sheet.</p>
                )}
                {/* column headings can be renamed — they change on the Word form too */}
                <div className="mb-3 rounded-lg border border-dashed border-border bg-muted/30 p-3">
                  <p className="mb-2 text-[11px] font-medium text-ink-muted">Column headings (tap to rename)</p>
                  <div className="grid gap-2 grid-cols-2 sm:grid-cols-4">
                    {t.columns.map((c) => (
                      <Input key={c.key} value={data.headings?.[t.key]?.[c.key] ?? c.label} aria-label={`Heading for ${c.label}`}
                        onChange={(e) => setHeading(t.key, c.key, e.target.value)} className="h-8 text-xs font-medium" />
                    ))}
                  </div>
                </div>
                <div className="space-y-3">
                  {rows.map((r, i) => (
                    <div key={i} className="rounded-lg border border-border p-3">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-xs font-semibold text-ink-muted">{t.serial ? `#${i + 1}` : `Row ${i + 1}`}</span>
                        {rows.length > 1 && !t.fixedRows && (
                          <button type="button" onClick={() => removeRow(t.key, i)} className="text-ink-muted hover:text-destructive" title="Remove row">
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                      <div
                        className="grid gap-2 grid-cols-1 sm:[grid-template-columns:var(--cols)] items-start"
                        style={{ ["--cols" as any]: t.columns.length <= 4
                          ? ["1.6fr", ...Array(t.columns.length - 1).fill("1fr")].join(" ")
                          : "repeat(auto-fill, minmax(150px, 1fr))" }}
                      >
                        {t.columns.map((c) => (
                          <div key={c.key} className="min-w-0">
                            <label className="mb-1 block text-[11px] font-medium text-ink-muted truncate" title={headingOf(data, t.key, c)}>{headingOf(data, t.key, c)}</label>
                            {c.readOnly ? (
                              <div className="min-h-9 flex items-center rounded-md bg-muted px-3 py-1.5 text-sm text-ink-primary">{r[c.key] || "—"}</div>
                            ) : c.compute ? (
                              <div className="h-9 flex items-center rounded-md bg-muted px-3 text-sm text-ink-primary">{c.compute(r) || "—"}</div>
                            ) : c.type === "project" ? (
                              <select aria-label="Project" value={r[ROW_PROJECT_ID] || allProjects.find((p) => p.name === r[c.key])?.id || (r[c.key] ? "__missing" : "")}
                                onChange={(e) => {
                                  const id = e.target.value;
                                  if (id === "__missing") return;
                                  setCell(t.key, i, ROW_PROJECT_ID, id);
                                  setCell(t.key, i, c.key, allProjects.find((p) => p.id === id)?.name ?? "");
                                }}
                                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
                                <option value="">No project</option>
                                {r[c.key] && !r[ROW_PROJECT_ID] && !allProjects.some((p) => p.name === r[c.key]) && <option value="__missing">{r[c.key]} (not found — pick again)</option>}
                                {allProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                              </select>
                            ) : c.type === "select" ? (
                              <select value={r[c.key] ?? ""} onChange={(e) => setCell(t.key, i, c.key, e.target.value)}
                                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
                                <option value="">—</option>
                                {(c.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                              </select>
                            ) : (
                              (c.type ?? "text") === "text" ? (
                                <AutoTextarea value={r[c.key] ?? ""} onChange={(e) => setCell(t.key, i, c.key, e.target.value)} />
                              ) : (
                                <Input value={r[c.key] ?? ""} type={c.type} inputMode={c.type === "number" ? "decimal" : undefined}
                                  onChange={(e) => setCell(t.key, i, c.key, e.target.value)} className="h-9" />
                              )
                            )}
                          </div>
                        ))}
                      </div>
                      {t.rowAttachments && (
                        <div className="mt-2">
                          <FormAttachmentsEditor compact max={5} userId={user?.id ?? ""}
                            label={`${t.rowAttachments.label ?? "Bill"}${billRequired(t, r) ? " *" : t.rowAttachments.optionalWhen ? " (optional for cash)" : " (optional)"}`}
                            value={rowBills(r)} onChange={(v) => setCell(t.key, i, ROW_BILLS, JSON.stringify(v))} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                {t.totals?.length ? (
                  <p className="mt-2 text-sm text-ink-secondary">
                    {t.columns.filter((c) => t.totals!.includes(c.key)).map((c) => `${headingOf(data, t.key, c)}: ${money(columnTotal(rows, c))}`).join("  ·  ")}
                  </p>
                ) : null}
                {!t.fixedRows && (
                  <button type="button" onClick={() => addRow(t.key, t.columns.map((c) => c.key))}
                    className="mt-2 flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
                    <Plus className="h-4 w-4" /> Add row
                  </button>
                )}
              </div>
            );
          })}

          {(schema.footerFields ?? []).length > 0 && (
            <div className="grid gap-4 sm:grid-cols-2">{(schema.footerFields ?? []).map(renderField)}</div>
          )}

          {schema.summary && schema.summary(data).map((s) => (
            <div key={s.label} className="flex items-center justify-between rounded-lg bg-primary/10 px-4 py-3 text-sm font-semibold text-primary">
              <span>{s.label}</span><span>{s.value}</span>
            </div>
          ))}

          {schema.attachments && (
            <FormAttachmentsEditor value={attachments} onChange={setAttachments} max={schema.attachments.max}
              label={schema.attachments.label} userId={user?.id ?? ""} />
          )}

          {/* Sign-off */}
          <div className={`rounded-lg border border-border bg-muted/30 p-4 grid gap-3 ${approvalStep ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
            <div>
              <p className="text-xs text-ink-muted">Requested by</p>
              <p className="text-sm font-semibold text-ink-primary">{(existing && names[existing.requested_by]) || profile?.full_name || "You"}</p>
            </div>
            {approvalStep && (
              <div>
                {approverOptions ? (
                  <>
                    <label htmlFor="approver" className="text-xs text-ink-muted">Approved by *</label>
                    <select id="approver" value={approver} onChange={(e) => setApprover(e.target.value)}
                      className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
                      <option value="">Choose…</option>
                      {approverOptions.map((a) => <option key={a.id} value={a.id}>{a.full_name}</option>)}
                    </select>
                  </>
                ) : (
                  <>
                    <p className="text-xs text-ink-muted">Approved by</p>
                    <p className="text-sm font-semibold text-ink-primary">{fixedApproverName}</p>
                  </>
                )}
              </div>
            )}
            {schema.reviewer ? (
              <div>
                <p className="text-xs text-ink-muted">Approved by</p>
                <p className="text-sm font-semibold text-ink-primary">{schema.reviewer.name}</p>
              </div>
            ) : (
              <div>
                <label htmlFor="authorizer" className="text-xs text-ink-muted">Authorized by *</label>
                <select id="authorizer" value={authorizer} onChange={(e) => setAuthorizer(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
                  <option value="">Choose…</option>
                  {authorizers.map((a) => <option key={a.id} value={a.id}>{a.full_name}</option>)}
                </select>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>{draftAt ? "Close" : "Cancel"}</Button>
            {draftFormId && (
              <Button type="button" variant="outline" className="gap-1.5" disabled={draftSaving || submit.isPending}
                onClick={async () => { await saveDraft(false); onClose(); }}>
                {draftSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save draft
              </Button>
            )}
            <Button type="submit" disabled={submit.isPending} className="gap-1.5">
              <Send className="h-4 w-4" /> {submit.isPending ? "Sending…" : `${existing ? "Resubmit" : "Send"} for ${approvalStep || schema.reviewer ? "approval" : "authorization"}`}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
